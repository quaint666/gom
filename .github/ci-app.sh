# What images.yml and the upgrade tests share for running the image in CI. Sourced, not run. Wants CI_NAME, PG_PASSWORD and
# RUNNER_TEMP. The settings are the ones staging uses, with made-up names and passwords.

SITE=https://gom-staging.example
OWNER_ID=ci_owner
OWNER_PASSWORD=ci-only-password-not-a-secret

connection() { echo "Host=$CI_NAME-pg;Username=gom;Password=$PG_PASSWORD;Database=$1"; }

# start_postgres: a throwaway server on a private network, both named after CI_NAME.
start_postgres() {
  docker rm -f "$CI_NAME-web" "$CI_NAME-pg" 2>/dev/null || true
  docker network rm "$CI_NAME" 2>/dev/null || true
  docker network create "$CI_NAME"
  docker run -d --name "$CI_NAME-pg" --network "$CI_NAME" \
    --memory=512m --memory-swap=512m \
    -e POSTGRES_USER=gom -e POSTGRES_PASSWORD="$PG_PASSWORD" -e POSTGRES_DB=gom \
    "$("$(dirname "${BASH_SOURCE[0]}")/pin.sh" postgres)"
  for i in $(seq 1 60); do
    docker exec "$CI_NAME-pg" pg_isready -h 127.0.0.1 -U gom -d gom && break
    sleep 1
  done
  docker exec "$CI_NAME-pg" pg_isready -h 127.0.0.1 -U gom -d gom
}

# migrate IMAGE DATABASE: the image's own migration bundle, the way staging runs it.
migrate() {
  docker run --rm --network "$CI_NAME" --entrypoint /app/efbundle -e ConnectionStrings__Default="$(connection "$2")" "$1"
}

# web_settings DATABASE: sets WEB, the docker run options the site needs there.
web_settings() {
  WEB=(--network "$CI_NAME"
    --memory=256m --memory-swap=256m
    -e ConnectionStrings__Default="$(connection "$1")"
    -e ForwardedHeaders__Hops=2 -e "AllowedHosts=${SITE#https://};localhost"
    -e Auth__AllowedOrigins__0="$SITE"
    -e Owner__GomId="$OWNER_ID" -e Owner__Password="$OWNER_PASSWORD"
    -e TwoStep__EncryptionKey=AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=
    -e Uploads__Path=/tmp/uploads)
}

# start_web IMAGE DATABASE [docker run options]: the site in $CI_NAME-web, returning once it is healthy. Sets IP.
start_web() {
  local image=$1 database=$2
  shift 2
  docker rm -f "$CI_NAME-web" >/dev/null 2>&1 || true
  web_settings "$database"
  docker run -d --name "$CI_NAME-web" "${WEB[@]}" "$@" "$image"
  for i in $(seq 1 30); do
    docker exec "$CI_NAME-web" wget -qO- http://localhost:8080/healthz >/dev/null 2>&1 && break
    sleep 1
  done
  [ "$(docker exec "$CI_NAME-web" wget -qO- http://localhost:8080/healthz)" = '{"status":"ok"}' ]
  IP=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$CI_NAME-web")
}

# What a plain wget cannot do (the image has no curl, the runner does), against the published build.
req() { curl -s -H "Host: ${SITE#https://}" "$@"; }

# sign_in: the owner signs in, with the two-step code in CODE when there is one; sets COOKIE.
sign_in() {
  req -D "$RUNNER_TEMP/s" -o /dev/null -X POST "http://$IP:8080/api/session" \
    -H "Origin: $SITE" -H 'Content-Type: application/json' \
    -d "{\"gomId\":\"$OWNER_ID\",\"password\":\"$OWNER_PASSWORD\"${CODE:+,\"code\":\"$CODE\"}}"
  head -1 "$RUNNER_TEMP/s" | grep -q ' 200'
  COOKIE=$(cookie_of "$RUNNER_TEMP/s")
  [ -n "$COOKIE" ]
}

# cookie_of HEADERS: the session cookie that answer set.
cookie_of() { grep -i '^set-cookie: __Host-gom=' "$1" | sed 's/^[^=]*=\([^;]*\);.*/\1/' | tr -d '\r'; }

# websocket ORIGIN: the status the upgrade of /ws answers with.
websocket() {
  req -o /dev/null -w '%{http_code}' --max-time 3 -H 'Connection: Upgrade' -H 'Upgrade: websocket' \
    -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' \
    -H "Origin: $1" -H "Cookie: __Host-gom=$COOKIE" "http://$IP:8080/ws" || true
}
