#!/usr/bin/env bash
# The upgrade with end-to-end encryption switched on (docs/requirements.md, OPS-8, OPS-10, E2E-43), on a database of its own:
# data from the version production runs; this build with encryption off, then on; keys and encrypted messages stored as the
# server stores them (the bytes are stand-ins: it reads none); this build's bundle and a restart; a rollback to the
# production version; this build again. What it wants from its surroundings: upgrade-lib.sh.
#
# The stored keys and messages are compared row by row, so a byte lost or changed anywhere fails.
set -euo pipefail
. "$(dirname "$0")/upgrade-lib.sh"

# The build from before encrypted messages (docs/releases.md, the build that cannot be put back): while production is this one, what the
# rollback breaks is checked as written there. Any later build must keep reading and refuse the switch turned off.
BEFORE_ENCRYPTED_MESSAGES=f34314071a8a
database=upgrade_e2e
uploads="$CI_NAME-uploads-e2e"
FRIEND=ci_friend
ON=(-e Encryption__Enabled=true)
OFF=(-e Encryption__Enabled=false)

# bytes N CHAR: N bytes of CHAR as base64, a stand-in for a key or sealed words. uuid: a new one.
bytes() { head -c "$1" /dev/zero | tr '\0' "$2" | base64 -w0; }
uuid() { cat /proc/sys/kernel/random/uuid; }
sql() { docker exec "$CI_NAME-pg" psql -U gom -d "$database" -v ON_ERROR_STOP=1 -At -c "$1"; }
friend() { COOKIE=$FRIEND_COOKIE "$@"; }
web() { start_web "$1" "$database" -v "$uploads:/tmp/uploads" "${@:2}"; }

# refused STATUS METHOD PATH [JSON]: the request is answered with exactly this status.
refused() {
  local data=() got
  [ $# -lt 4 ] || data=(-H 'Content-Type: application/json' -d "$4")
  got=$(req -o "$RUNNER_TEMP/answer" -w '%{http_code}' -X "$2" -H "Origin: $SITE" -H "Cookie: __Host-gom=$COOKIE" "${data[@]}" "http://$IP:8080$3")
  [ "$got" = "$1" ] || { echo "$2 $3: $got, not $1: $(cat "$RUNNER_TEMP/answer")" >&2; return 1; }
}

# E2E-43: with encryption off, this image must stop at start and say why.
refuses_off() {
  local code=0 out
  docker rm -f "$CI_NAME-web" >/dev/null
  web_settings "$database"
  out=$(timeout 60 docker run --rm --name "$CI_NAME-off" "${WEB[@]}" "${OFF[@]}" -v "$uploads:/tmp/uploads" "$1" 2>&1) || code=$?
  docker rm -f "$CI_NAME-off" >/dev/null 2>&1 || true
  [ "$code" -ne 0 ] && [ "$code" -ne 124 ] && grep -q 'turning encryption on is one-way' <<<"$out" \
    || { echo "with encryption off the site did not refuse to start (exit $code)" >&2; return 1; }
}

# The plain data from before the switch, read by the running version: both chats' words and the file byte for byte.
plain() {
  CHANNEL=$(announcements); reads 'announced before'
  CHANNEL=$DIRECT; reads 'plain before the switch'
  CHANNEL=$GROUP; reads 'in the group before'
  [ "$(api GET "/api/attachments/$FILE")" = 'a file from before' ]
}

# snapshot: every stored key and every encrypted message, one row a line.
KEY_TABLES='account_keys retired_account_keys devices key_backups chat_keys key_steps content_keys key_handovers kept_pins'
snapshot() {
  local table
  for table in $KEY_TABLES; do sql "SELECT '$table ' || to_jsonb(t)::text FROM $table t ORDER BY 1"; done
  sql "SELECT 'messages ' || to_jsonb(t)::text FROM messages t WHERE key_number IS NOT NULL ORDER BY 1"
}
unchanged() { diff <(echo "$1") <(snapshot) || { echo "stored keys or encrypted messages changed: $2" >&2; return 1; }; }

# seal WHOSE_COOKIE KEY_NUMBER FILL: sends stand-in sealed words to the one-to-one chat; prints the message's id.
seal() {
  COOKIE=$1 api POST "/api/conversations/$DIRECT/messages" \
    "{\"clientId\":\"$(uuid)\",\"sealed\":{\"keyNumber\":$2,\"ciphertext\":\"$(bytes 48 "$3")\",\"signature\":\"$(bytes 64 "$3")\"}}" | jq -er .id
}
# as_sent ID KEY_NUMBER FILL: the running version gives that message back with the bytes that were sent.
as_sent() {
  api GET "/api/conversations/$DIRECT/messages" | jq -e --arg id "$1" --argjson number "$2" --arg c "$(bytes 48 "$3")" --arg s "$(bytes 64 "$3")" \
    'any(.messages[]; .id == $id and .body == "" and .sealed.keyNumber == $number and .sealed.ciphertext == $c and .sealed.signature == $s)' >/dev/null \
    || { echo "encrypted message $1 is not given back as sent" >&2; return 1; }
}
all_as_sent() { as_sent "$FIRST" 1 m; as_sent "$REPLY" 1 n; as_sent "$LATER" 2 o; }

# device FILL ID: a device as a setup sends it. setup FILL ID: a person's first keys.
device() { echo "{\"id\":\"$2\",\"publicKey\":\"$(bytes 32 "$1")\",\"certificate\":\"$(bytes 64 "$1")\"}"; }
backup() { echo "\"accountKey\":\"$(bytes 32 "$1")\",\"wrappedKey\":\"$(bytes 60 "$1")\",\"data\":\"$(bytes 64 "$1")\""; }
setup() { api PUT /api/keys "{$(backup "$1"),\"device\":$(device "$1" "$2")}"; }
package() { api PUT /api/keys/package "{\"keyPackage\":\"$(bytes 80 "$1")\"}"; }
publish() { api PUT /api/keys/encryption "{\"accountKey\":\"$(bytes 32 "$1")\",\"publicKey\":\"$(bytes 32 e)\",\"certificate\":\"$(bytes 64 e)\"}"; }
content() { api POST /api/keys/content "{\"accountKey\":\"$(bytes 32 "$1")\",\"keys\":[{\"conversation\":\"$DIRECT\",\"number\":$2,\"sealed\":\"$(bytes 60 "$1")\"}]}"; }

docker volume rm -f "$uploads" >/dev/null
docker run --rm --user 0 -v "$uploads:/tmp/uploads" --entrypoint chmod "$new" 777 /tmp/uploads
docker exec "$CI_NAME-pg" createdb -U gom "$database"

echo "== the production version: plain data"
migrate "$old" "$database" | tail -3
web "$old" "${OFF[@]}"
owner_two_step
CHANNEL=$(announcements)
send 'announced before'
join "$FRIEND"
FRIEND_COOKIE=$JOINED
DIRECT=$(api POST /api/conversations/direct "{\"gomId\":\"$FRIEND\"}" | jq -er .id)
CHANNEL=$DIRECT; send 'plain before the switch'
GROUP=$(api POST /api/conversations/group "{\"title\":\"ci\",\"members\":[\"$FRIEND\"]}" | jq -er .id)
printf 'a file from before' >"$RUNNER_TEMP/file"
FILE=$(req --fail-with-body -X POST -H "Origin: $SITE" -H "Cookie: __Host-gom=$COOKIE" -H 'Content-Type: application/octet-stream' \
  --data-binary "@$RUNNER_TEMP/file" "http://$IP:8080/api/conversations/$GROUP/attachments?name=ci.txt" | jq -er .id)
api POST "/api/conversations/$GROUP/messages" "{\"clientId\":\"$(uuid)\",\"body\":\"in the group before\",\"attachments\":[\"$FILE\"]}" >/dev/null

echo "== this build, encryption off"
migrate "$new" "$database" | tail -3
web "$new" "${OFF[@]}"
plain
refused 404 GET /api/keys   # E2E-12

echo "== this build, encryption switched on"
web "$new" "${ON[@]}"
plain
CHANNEL=$DIRECT
refused 409 POST "/api/conversations/$DIRECT/messages" "{\"clientId\":\"$(uuid)\",\"body\":\"readable\"}"   # E2E-38
MINE=$(uuid)
THEIRS=$(uuid)
THEIRS_AGAIN=$(uuid)
setup a "$MINE"; package a; publish a
friend setup b "$THEIRS"; friend package b; friend publish b
api PUT "/api/keys/chats/$DIRECT/steps/1" "{\"suite\":1,\"groupInfo\":\"$(bytes 90 g)\",\"devices\":[\"$MINE\",\"$THEIRS\"],\"added\":[\"$THEIRS\"],\"welcome\":\"$(bytes 90 w)\"}"
FIRST=$(seal "$COOKIE" 1 m)
REPLY=$(seal "$FRIEND_COOKIE" 1 n)
content a 1
friend content b 1
api PUT "/api/keys/pins/$(sql "SELECT id FROM users WHERE gom_id = '$FRIEND'")" "{\"accountKey\":\"$(bytes 32 a)\",\"sealed\":\"$(bytes 40 p)\"}"
# The friend starts over, so there is a retired account key and device to keep; the next step takes the old device out.
friend api POST /api/keys/reset "{\"password\":\"$OWNER_PASSWORD\",\"replaces\":\"$(bytes 32 b)\",$(backup c),\"device\":$(device c "$THEIRS_AGAIN")}"
friend package c; friend publish c
api PUT "/api/keys/chats/$DIRECT/steps/2" "{\"suite\":1,\"commit\":\"$(bytes 90 k)\",\"groupInfo\":\"$(bytes 90 h)\",\"devices\":[\"$MINE\",\"$THEIRS_AGAIN\"]}"
api POST "/api/keys/handover/$DIRECT" "{\"to\":\"$(sql "SELECT id FROM users WHERE gom_id = '$FRIEND'")\",\"accountKey\":\"$(bytes 32 c)\",\"keys\":[{\"number\":1,\"sealed\":\"$(bytes 80 s)\",\"signature\":\"$(bytes 64 s)\"}]}"
LATER=$(seal "$COOKIE" 2 o)
all_as_sent
for table in $KEY_TABLES; do [ "$(sql "SELECT count(*) FROM $table")" -gt 0 ] || { echo "nothing seeded in $table" >&2; exit 1; }; done
[ "$(sql 'SELECT count(*) FROM messages WHERE ciphertext IS NOT NULL')" = 3 ]
stored=$(snapshot)

echo "== the bundle again and a restart: nothing lost, and the switch cannot be turned off"
migrate "$new" "$database" | tail -3
web "$new" "${ON[@]}"
plain
all_as_sent
unchanged "$stored" "over a restart"
refuses_off "$new"
unchanged "$stored" "by a start that was refused"

echo "== rolled back to the production version, the setting left on"
migrate "$old" "$database" | tail -3
web "$old" "${ON[@]}"
plain
[ "$(websocket "$SITE")" = 101 ]
unchanged "$stored" "by starting the production version"

if [ "$PROD_TAG" = "$BEFORE_ENCRYPTED_MESSAGES" ]; then
  echo "::warning::upgrade test: $PROD_TAG is from before encrypted messages; checking what docs/releases.md says it breaks, not that it reads them."
  # An encrypted message is shown as empty, and editing one fails.
  api GET "/api/conversations/$DIRECT/messages" | jq -e --arg id "$FIRST" 'any(.messages[]; .id == $id and .body == "" and .sealed == null)' >/dev/null
  refused 500 PATCH "/api/conversations/$DIRECT/messages/$FIRST" '{"body":"edited"}'
  unchanged "$stored" "by reading and by an edit that failed"
  # It takes readable words into an encrypted chat.
  CHANNEL=$DIRECT; send 'readable after the rollback'
  # Recalling one leaves its sealed bytes stored.
  api DELETE "/api/conversations/$DIRECT/messages/$LATER"
  [ "$(sql "SELECT deleted_at IS NOT NULL AND ciphertext IS NOT NULL FROM messages WHERE id = '$LATER'")" = t ]
  # A start-over there deletes the person's keys and devices, the retired ones too.
  friend api POST /api/keys/reset "{\"password\":\"$OWNER_PASSWORD\",\"replaces\":\"$(bytes 32 c)\",$(backup d),\"device\":$(device d "$(uuid)")}"
  [ "$(sql "SELECT count(*) FROM devices WHERE id IN ('$THEIRS', '$THEIRS_AGAIN')")" = 0 ]
  # It starts with the setting off, with no check.
  web "$old" "${OFF[@]}"
  plain

  echo "== this build again"
  migrate "$new" "$database" | tail -3
  web "$new" "${ON[@]}"
  plain
  as_sent "$FIRST" 1 m; as_sent "$REPLY" 1 n
  CHANNEL=$DIRECT; reads 'readable after the rollback'
  # Lost: only what was done on the old version. Everything else is as it was stored.
  kept() { grep -v -e '^devices .*"user_id": *"'"$FRIEND_ID" -e '^account_keys .*"user_id": *"'"$FRIEND_ID" -e '^key_backups .*"user_id": *"'"$FRIEND_ID" -e '^messages .*"id": *"'"$LATER"; }
  FRIEND_ID=$(sql "SELECT id FROM users WHERE gom_id = '$FRIEND'")
  diff <(kept <<<"$stored") <(snapshot | kept) || { echo "more was lost over the rollback than docs/releases.md says" >&2; exit 1; }
  # The keys started over there took the first keys' number again: the chat key sealed under the replaced ones is given as
  # theirs, a new one under that number is not stored, and the next start-over is not found.
  old_key() { friend api GET /api/keys/content | jq -e --arg sealed "$(bytes 60 b)" '[.keys[].sealed] == [$sealed]' >/dev/null; }
  old_key
  friend content d 1
  old_key
  COOKIE=$FRIEND_COOKIE refused 404 POST /api/keys/reset "{\"password\":\"$OWNER_PASSWORD\",\"replaces\":\"$(bytes 32 d)\",$(backup f),\"device\":$(device f "$(uuid)")}"
  refuses_off "$new"
else
  all_as_sent
  refuses_off "$old"
  web "$old" "${ON[@]}"
  AGAIN=$(seal "$COOKIE" 2 q)
  as_sent "$AGAIN" 2 q

  echo "== this build again"
  migrate "$new" "$database" | tail -3
  web "$new" "${ON[@]}"
  plain
  all_as_sent
  as_sent "$AGAIN" 2 q
  diff <(echo "$stored") <(snapshot | grep -v "\"id\": *\"$AGAIN\"") || { echo "stored keys or encrypted messages changed over the rollback" >&2; exit 1; }
  refuses_off "$new"
fi

docker rm -f "$CI_NAME-web" >/dev/null
docker volume rm "$uploads" >/dev/null
echo "upgrade with encryption tested: $TAG from: $PROD_TAG"
