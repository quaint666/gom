#!/bin/sh
# Builds the apt and dnf repository (docs/desktop.md, "Updates through apt and dnf") from the packages in PACKAGES into SITE, signed with the
# private key in KEYFILE (armored, no passphrase), in a clean Debian container so the result does not depend on this machine.
# Usage: repo/make.sh PACKAGES SITE KEYFILE BASEURL   (BASEURL is where SITE is served, with no slash at the end)
set -eu
here=$(cd "$(dirname "$0")" && pwd)
[ $# -eq 4 ] || { echo "usage: $0 PACKAGES SITE KEYFILE BASEURL" >&2; exit 2; }
packages=$(cd "$1" && pwd)
mkdir -p "$2"
site=$(cd "$2" && pwd)
key=$(cd "$(dirname "$3")" && pwd)/$(basename "$3")
docker run --rm -v "$packages:/in:ro" -v "$site:/out" -v "$key:/key.asc:ro" -v "$here/inside.sh:/inside.sh:ro" -v "$here/index.html:/index.html:ro" \
  debian:13 sh /inside.sh "$4" "$(id -u):$(id -g)"
