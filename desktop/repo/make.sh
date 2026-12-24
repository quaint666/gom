#!/bin/sh
# Builds the apt, dnf and pacman repository (docs/desktop.md, "Updates through the system") from the packages in PACKAGES into SITE, signed
# with the private key in KEYFILE (armored, no passphrase), in clean containers so the result does not depend on this machine.
# apt and dnf offer every version in PACKAGES; pacman offers the newest, built here from its deb (aur/PKGBUILD).
# Usage: repo/make.sh PACKAGES SITE KEYFILE BASEURL   (BASEURL is where SITE is served, with no slash at the end)
set -eu
here=$(cd "$(dirname "$0")" && pwd)
[ $# -eq 4 ] || { echo "usage: $0 PACKAGES SITE KEYFILE BASEURL" >&2; exit 2; }
packages=$(cd "$1" && pwd)
mkdir -p "$2"
site=$(cd "$2" && pwd)
key=$(cd "$(dirname "$3")" && pwd)/$(basename "$3")
# Pinned by digest (.github/pins): two of these containers are given the signing key.
debian=$("$here/../../.github/pin.sh" debian)
arch=$("$here/../../.github/pin.sh" archlinux)
docker run --rm -v "$packages:/in:ro" -v "$site:/out" -v "$key:/key.asc:ro" -v "$here/inside.sh:/inside.sh:ro" -v "$here/index.html:/index.html:ro" \
  -v "$here/install.sh:/install.sh:ro" "$debian" sh /inside.sh "$4" "$(id -u):$(id -g)"
# The pacman one: built where there is no key, then signed where nothing is built.
mkdir -p "$site/arch/x86_64"
docker run --rm -v "$packages:/in:ro" -v "$site/arch/x86_64:/out" -v "$here/../aur/PKGBUILD:/PKGBUILD:ro" -v "$here/arch.sh:/arch.sh:ro" \
  "$arch" sh /arch.sh "$(id -u):$(id -g)"
docker run --rm --network none -v "$site/arch/x86_64:/out" -v "$key:/key.asc:ro" -v "$here/arch-sign.sh:/arch-sign.sh:ro" \
  "$arch" sh /arch-sign.sh "$(id -u):$(id -g)"
