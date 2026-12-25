#!/usr/bin/env bash
# The version production runs must keep working on this build's database (docs/requirements.md, OPS-10): a failed deploy
# puts that image back, and migrations are not undone. In order: its schema and some data; this build's migrations, and this
# build writing and deleting; its migration bundle again, as a rollback runs it; then it reads, writes and deletes. Each of
# the three does the same round of things (exercise), so what one wrote the next one has to live with.
#
# Wants APP_IMAGE and TAG (this build, present locally), PROD_TAG and PROD_APP_DIGEST (what production runs), and what
# ci-app.sh wants, with its Postgres already started. It never prints an image reference with a digest: the deploy helper
# reads this log for exactly one, this build's.
set -euo pipefail
. "$(dirname "$0")/ci-app.sh"

: "${PROD_TAG:?the repository variable PROD_TAG is not set}"
: "${PROD_APP_DIGEST:?the repository variable PROD_APP_DIGEST is not set}"

# The one exception (OPS-10, H 2026-12-25). account_notices.kind became names; the build below writes numbers, so put back on
# this database it cannot write an account notice, and the one step of the rollback that makes it write one (the owner signing
# in again) is skipped. Only while production is exactly this build: once PROD_TAG moves on, the step runs again by itself.
NO_SIGN_IN_AFTER_ROLLBACK_TO=f34314071a8a

new="$APP_IMAGE:$TAG"
old="$APP_IMAGE:$PROD_TAG"
database=upgrade

trap 'code=$?; if [ "$code" -ne 0 ]; then echo "upgrade test failed"; docker logs "$CI_NAME-web" 2>&1 | tail -60; fi' EXIT

docker pull --quiet "$old" >/dev/null
docker image inspect -f '{{range .RepoDigests}}{{println .}}{{end}}' "$old" | sed 's/^.*@//' | grep -qxF "$PROD_APP_DIGEST" \
  || { echo "the image tagged $PROD_TAG is not the one PROD_APP_DIGEST names"; exit 1; }

# api METHOD PATH [JSON]: as the signed-in owner; prints the answer and fails on any status but a success.
api() {
  local data=()
  [ $# -lt 3 ] || data=(-H 'Content-Type: application/json' -d "$3")
  req --fail-with-body -X "$1" -H "Origin: $SITE" -H "Cookie: __Host-gom=$COOKIE" "${data[@]}" "http://$IP:8080$2" \
    || { echo "$1 $2 failed" >&2; return 1; }
}
announcements() { api GET /api/conversations | jq -er '[.. | objects | select(.kind? == "announce") | .id][0]'; }
send() { api POST "/api/conversations/$CHANNEL/messages" "{\"clientId\":\"$(cat /proc/sys/kernel/random/uuid)\",\"body\":\"$1\"}" >/dev/null; }
reads() { api GET "/api/conversations/$CHANNEL/messages" | jq -e --arg body "$1" 'any(.messages[]; .body == $body)' >/dev/null; }
# An acceptance names the version of the terms that was shown (TRM-5), read as a page reads it. A build from before ignores it;
# one with no terms yet gives none.
terms() { req "http://$IP:8080/sign-in" | sed -n 's/.*&quot;termsVersion&quot;:&quot;\([0-9-]*\)&quot;.*/\1/p'; }
# A visitor asks to join: what the newer build writes about that account is what a rollback has to live with.
ask() {
  req --fail-with-body -o /dev/null -X POST -H "Origin: $SITE" -H 'Content-Type: application/json' \
    -d "{\"gomId\":\"$1\",\"password\":\"$OWNER_PASSWORD\",\"note\":\"ci\",\"acceptTerms\":true,\"acceptTransfer\":true,\"termsVersion\":\"$(terms)\"}" "http://$IP:8080/api/sign-up"
}

# The owner's actions need two-step sign-in (OWN-11): the check's owner turns it on with this made-up key (RFC 6238's own).
TWO_STEP_KEY=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ
LAST_STEP=0
# next_code: sets CODE to a code not used before. A step is good once, and at most one ahead of the clock, so it may wait.
next_code() {
  local now=$(($(date +%s) / 30))
  local step=$((LAST_STEP + 1 > now ? LAST_STEP + 1 : now))
  while [ "$step" -gt $(($(date +%s) / 30 + 1)) ]; do sleep 1; done
  LAST_STEP=$step
  CODE=$(python3 -I -c 'import base64, hashlib, hmac, struct, sys
digest = hmac.new(base64.b32decode(sys.argv[1]), struct.pack(">Q", int(sys.argv[2])), hashlib.sha1).digest()
at = digest[-1] & 15
print("%06d" % ((struct.unpack(">I", digest[at:at + 4])[0] & 0x7fffffff) % 1000000))' "$TWO_STEP_KEY" "$step")
}
sign_in_with_code() { next_code; sign_in; }

# join NAME: the owner makes an invite and somebody new joins by it, which makes the two friends. Prints nothing; the
# owner stays signed in. A build from before the secret moved out of the path takes it there.
join() {
  local token body
  token=$(api POST /api/invites '{"days":1,"uses":1}' | jq -er .token)
  body="{\"gomId\":\"$1\",\"password\":\"$OWNER_PASSWORD\",\"displayName\":\"$1\",\"acceptTerms\":true,\"acceptTransfer\":true,\"termsVersion\":\"$(terms)\"}"
  if [ "$(req -o /dev/null -w '%{http_code}' -H "Gom-Link: $token" "http://$IP:8080/api/join")" = 200 ]; then
    req --fail-with-body -o /dev/null -X POST -H "Origin: $SITE" -H "Gom-Link: $token" -H 'Content-Type: application/json' -d "$body" "http://$IP:8080/api/join"
  else
    req --fail-with-body -o /dev/null -X POST -H "Origin: $SITE" -H 'Content-Type: application/json' -d "$body" "http://$IP:8080/api/join/$token"
  fi
}

# exercise NAME: the tables a release most often changes, written through the running version: an invite used (a new account and
# a friendship), a group, a file uploaded, sent and fetched, a reaction, and a notification subscription made and dropped.
exercise() {
  local group file message endpoint="https://fcm.googleapis.com/fcm/send/ci-$1"
  join "ci_m_$1"
  group=$(api POST /api/conversations/group "{\"title\":\"ci $1\",\"members\":[\"ci_m_$1\"]}" | jq -er .id)
  printf 'a file from %s' "$1" >"$RUNNER_TEMP/file"
  file=$(req --fail-with-body -X POST -H "Origin: $SITE" -H "Cookie: __Host-gom=$COOKIE" -H 'Content-Type: application/octet-stream' \
    --data-binary "@$RUNNER_TEMP/file" "http://$IP:8080/api/conversations/$group/attachments?name=ci.txt" | jq -er .id)
  message=$(api POST "/api/conversations/$group/messages" \
    "{\"clientId\":\"$(cat /proc/sys/kernel/random/uuid)\",\"body\":\"in the group from $1\",\"attachments\":[\"$file\"]}" | jq -er .id)
  api PUT "/api/conversations/$group/messages/$message/reaction" '{"emoji":"❤️"}' >/dev/null
  # Dropped again at once, so no message is ever pushed to the made-up address. The made-up key pair's public half is a real point.
  api PUT /api/push "{\"endpoint\":\"$endpoint\",\"keys\":{\"p256dh\":\"$PUSH_PUBLIC\",\"auth\":\"AAAAAAAAAAAAAAAAAAAAAA\"}}" >/dev/null
  api DELETE /api/push "{\"endpoint\":\"$endpoint\"}" >/dev/null
}

# shared NAME: what exercise NAME wrote is still read by the running version, the file byte for byte.
shared() {
  local group found
  group=$(api GET /api/conversations | jq -er --arg title "ci $1" '[.. | objects | select(.title? == $title) | .id][0]')
  found=$(api GET "/api/conversations/$group/messages" | jq -er --arg body "in the group from $1" '.messages[] | select(.body == $body) | .attachments[0].id')
  [ "$(api GET "/api/attachments/$found")" = "a file from $1" ]
}

docker exec "$CI_NAME-pg" createdb -U gom "$database"
# Notifications switched on, so the version under test takes a subscription; the key pair is made for this run.
docker run --rm "$new" --vapid-keys >"$RUNNER_TEMP/vapid"
PUSH_PUBLIC=$(sed -n 's/.*Push__PublicKey[=: ]*//p' "$RUNNER_TEMP/vapid")
PUSH_PRIVATE=$(sed -n 's/.*Push__PrivateKey[=: ]*//p' "$RUNNER_TEMP/vapid")
[ -n "$PUSH_PUBLIC" ] && [ -n "$PUSH_PRIVATE" ]
# The uploads outlive each version's container, as on a server: what one stored the next has to read.
uploads="$CI_NAME-uploads"
docker volume rm -f "$uploads" >/dev/null
docker run --rm --user 0 -v "$uploads:/tmp/uploads" --entrypoint chmod "$new" 777 /tmp/uploads
server=(-v "$uploads:/tmp/uploads" -e "Push__PublicKey=$PUSH_PUBLIC" -e "Push__PrivateKey=$PUSH_PRIVATE" -e Push__Subject="$SITE")

echo "== the production version: its schema and some data"
migrate "$old" "$database" | tail -3
start_web "$old" "$database" "${server[@]}"
CODE=''
sign_in
next_code
api PUT /api/me/two-step "{\"key\":\"$TWO_STEP_KEY\",\"code\":\"$CODE\",\"password\":\"$OWNER_PASSWORD\"}" >/dev/null
sign_in_with_code   # turning it on may have replaced the cookie
api PUT /api/sign-up-open '{"open":true}'
CHANNEL=$(announcements)
send 'from before the upgrade'
ask ci_asked_before
exercise before

echo "== this build: its migrations, then reading, writing and deleting"
migrate "$new" "$database" | tail -3
start_web "$new" "$database" "${server[@]}"
sign_in_with_code
reads 'from before the upgrade'
send 'from the new version'
ask ci_asked_after
ask ci_deleted_after
api DELETE /api/join-requests/ci_deleted_after
shared before
exercise upgraded
new_cookie=$COOKIE

echo "== rolled back: the production bundle again, then the production version"
migrate "$old" "$database" | tail -3
start_web "$old" "$database" "${server[@]}"
[ "$(req -o /dev/null -w '%{http_code}' "http://$IP:8080/sign-in")" = 200 ]
COOKIE=$new_cookie
reads 'from the new version'   # someone signed in on the newer build stays signed in
if [ "$PROD_TAG" = "$NO_SIGN_IN_AFTER_ROLLBACK_TO" ]; then
  echo "::warning::upgrade test: SKIPPED signing in again after the rollback. $PROD_TAG cannot write account notices on this build's database (their kinds are names now; it writes numbers). OPS-10 exception, H 2026-12-25; docs/releases.md."
else
  sign_in_with_code
fi
[ "$(websocket "$SITE")" = 101 ]
send 'from after the rollback'
reads 'from after the rollback'
shared before
shared upgraded
exercise rolled_back
shared rolled_back
api DELETE /api/join-requests/ci_asked_after
api DELETE /api/join-requests/ci_asked_before

docker rm -f "$CI_NAME-web" >/dev/null
docker volume rm "$uploads" >/dev/null
echo "upgrade tested: $TAG from: $PROD_TAG"
