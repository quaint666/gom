#!/usr/bin/env bash
# Prints a pinned value, so each is written in one place. `pin.sh node` is the Node version the root Dockerfile builds with;
# any other name is that line's image in .github/pins/Dockerfile. Fails when there is none.
set -euo pipefail
here=$(dirname "${BASH_SOURCE[0]}")
if [ "$1" = node ]; then
  value=$(sed -n 's/^FROM node:\([0-9][0-9.]*\)-.*/\1/p' "$here/../Dockerfile")
else
  value=$(awk -v name="$1" '$1 == "FROM" && $NF == name { print $2 }' "$here/pins/Dockerfile")
fi
[ -n "$value" ] || { echo "pin.sh: nothing pinned as $1" >&2; exit 1; }
echo "$value"
