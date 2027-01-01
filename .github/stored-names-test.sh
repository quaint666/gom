#!/usr/bin/env bash
# The version production runs must be able to read every name this build lets the database store (docs/requirements.md,
# OPS-10). upgrade-test.sh only sees what it writes; this compares what the database ALLOWS: the quoted values in its CHECK
# constraints, after production's migrations and again after this build's. A value added to a column that already had a
# list fails.
#
# What it wants from its surroundings: upgrade-lib.sh.
set -euo pipefail
. "$(dirname "$0")/upgrade-lib.sh"

# Accepted on purpose: lines of "table columns value", only while production is exactly ACCEPTED_OVER.
ACCEPTED_OVER=
ACCEPTED=

database=names

# allowed: one line per value a CHECK constraint names, "table column[+column] value", sorted.
allowed() {
  docker exec "$CI_NAME-pg" psql -U gom -d "$database" -v ON_ERROR_STOP=1 -At -F ' ' -c "
    SELECT c.conrelid::regclass,
           (SELECT string_agg(a.attname, '+' ORDER BY a.attname) FROM pg_attribute a
             WHERE a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)),
           m[1]
      FROM pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([^'']*)''', 'g') m
     WHERE c.contype = 'c' AND c.connamespace = 'public'::regnamespace" | LC_ALL=C sort -u
}

docker exec "$CI_NAME-pg" createdb -U gom "$database"
migrate "$old" "$database" | tail -1
allowed >"$RUNNER_TEMP/names-old"
[ -s "$RUNNER_TEMP/names-old" ] || { echo "found no CHECK lists: the check itself is broken"; exit 1; }
migrate "$new" "$database" | tail -1
allowed >"$RUNNER_TEMP/names-new"

# New values, on columns production already had a list for (a new table or column is nothing it reads).
added=$(LC_ALL=C comm -13 "$RUNNER_TEMP/names-old" "$RUNNER_TEMP/names-new" |
  awk 'NR == FNR { had[$1 " " $2] = 1; next } had[$1 " " $2]' "$RUNNER_TEMP/names-old" -)
if [ "$PROD_TAG" = "$ACCEPTED_OVER" ] && [ -n "$added" ]; then
  added=$(grep -vxF "$ACCEPTED" <<<"$added" || true)
  echo "::warning::stored names: accepted over $PROD_TAG: $ACCEPTED"
fi
if [ -n "$added" ]; then
  echo "::error::$PROD_TAG may not be able to read these, so a rollback to it is not safe (OPS-10):"
  echo "$added"
  exit 1
fi
echo "stored names: nothing new that $PROD_TAG would have to read ($(wc -l <"$RUNNER_TEMP/names-old") values compared)"
