#!/usr/bin/env bash
# The version production runs must keep working on this build's database (docs/requirements.md, OPS-10): a failed deploy
# puts that image back, and migrations are not undone. In order: its schema and some data; this build's migrations, and this
# build writing and deleting; its migration bundle again, as a rollback runs it; then it reads, writes and deletes. Each of
# the three does the same round of things (exercise), so what one wrote the next one has to live with.
#
# What it wants from its surroundings: upgrade-lib.sh.
set -euo pipefail
. "$(dirname "$0")/upgrade-lib.sh"

# The one exception (OPS-10, H 2026-12-25). account_notices.kind became names; the build below writes numbers, so put back on
# this database it cannot write an account notice, and the one step of the rollback that makes it write one (the owner signing
# in again) is skipped. Only while production is exactly this build: once PROD_TAG moves on, the step runs again by itself.
NO_SIGN_IN_AFTER_ROLLBACK_TO=f34314071a8a

database=upgrade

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
# It writes readable messages into a group, so encryption stays off; upgrade-encryption-test.sh covers it on.
server=(-v "$uploads:/tmp/uploads" -e Encryption__Enabled=false -e "Push__PublicKey=$PUSH_PUBLIC" -e "Push__PrivateKey=$PUSH_PRIVATE" -e Push__Subject="$SITE")

echo "== the production version: its schema and some data"
migrate "$old" "$database" | tail -3
start_web "$old" "$database" "${server[@]}"
owner_two_step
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
