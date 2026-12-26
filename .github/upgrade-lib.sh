# shellcheck shell=bash
# What the upgrade tests share (upgrade-test.sh, upgrade-encryption-test.sh). Sourced, not run.
#
# Wants APP_IMAGE and TAG (this build, present locally), PROD_TAG and PROD_APP_DIGEST (what production runs), and what
# ci-app.sh wants, with its Postgres already started. Never prints an image reference with a digest: the deploy helper
# reads this log for exactly one, this build's.
. "$(dirname "${BASH_SOURCE[0]}")/ci-app.sh"

: "${PROD_TAG:?the repository variable PROD_TAG is not set}"
: "${PROD_APP_DIGEST:?the repository variable PROD_APP_DIGEST is not set}"

new="$APP_IMAGE:$TAG"
old="$APP_IMAGE:$PROD_TAG"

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

# owner_two_step: on a new database, the owner signs in and turns two-step sign-in on; COOKIE is then good for the owner's actions.
owner_two_step() {
  CODE=''
  sign_in
  next_code
  api PUT /api/me/two-step "{\"key\":\"$TWO_STEP_KEY\",\"code\":\"$CODE\",\"password\":\"$OWNER_PASSWORD\"}" >/dev/null
  sign_in_with_code   # turning it on may have replaced the cookie
}

# join NAME: the owner makes an invite and somebody new joins by it, which makes the two friends. Prints nothing; the
# owner stays signed in, and JOINED is the new person's cookie. A build from before the secret moved out of the path takes it there.
join() {
  local token body
  token=$(api POST /api/invites '{"days":1,"uses":1}' | jq -er .token)
  body="{\"gomId\":\"$1\",\"password\":\"$OWNER_PASSWORD\",\"displayName\":\"$1\",\"acceptTerms\":true,\"acceptTransfer\":true,\"termsVersion\":\"$(terms)\"}"
  if [ "$(req -o /dev/null -w '%{http_code}' -H "Gom-Link: $token" "http://$IP:8080/api/join")" = 200 ]; then
    req --fail-with-body -D "$RUNNER_TEMP/j" -o /dev/null -X POST -H "Origin: $SITE" -H "Gom-Link: $token" -H 'Content-Type: application/json' -d "$body" "http://$IP:8080/api/join"
  else
    req --fail-with-body -D "$RUNNER_TEMP/j" -o /dev/null -X POST -H "Origin: $SITE" -H 'Content-Type: application/json' -d "$body" "http://$IP:8080/api/join/$token"
  fi
  JOINED=$(cookie_of "$RUNNER_TEMP/j")
}
