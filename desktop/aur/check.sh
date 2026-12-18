#!/bin/sh
# Builds the AUR package from a built deb in a clean Arch container, as makepkg and namcap would for a user, and then installs, starts and
# removes it in another clean one (packaging/inside.sh). Also checks that .SRCINFO is what makepkg says PKGBUILD is.
# Usage: aur/check.sh path/to/gom-desktop_VERSION_amd64.deb   (needs Docker). Not a release: the checksum and version used here are the deb's.
# no requirements in this file: the Arch package, which PLT-23 does not list
set -eu
here=$(cd "$(dirname "$0")" && pwd)
deb=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
version=$(basename "$deb" | sed -n 's/^gom-desktop_\(.*\)_amd64\.deb$/\1/p')
[ -n "$version" ] || { echo "not a gom-desktop deb: $1" >&2; exit 1; }
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/build" "$work/pkg"
cp "$here/PKGBUILD" "$here/.SRCINFO" "$work/build/"
cp "$deb" "$work/build/"
chmod -R a+rwX "$work"

# 1. .SRCINFO is PKGBUILD's, then PKGBUILD is made to point at the local deb (its version and checksum) and built and linted.
# The program lives in /opt/Gom, as in the deb and the rpm, so the one complaint namcap has about programs outside /usr is expected.
# (No apostrophe may appear inside the quoted script below: it would end the quote.)
docker run --rm -v "$work:/work" archlinux:latest sh -c '
  set -eu
  pacman -Syu --noconfirm --needed base-devel namcap >/dev/null 2>&1
  useradd -m builder
  cp /work/build/PKGBUILD /work/build/.SRCINFO /work/build/gom-desktop_'"$version"'_amd64.deb /home/builder/
  chown -R builder /home/builder
  su builder -c "cd /home/builder && makepkg --printsrcinfo" | diff - /home/builder/.SRCINFO || { echo "FAIL: .SRCINFO is not what makepkg says PKGBUILD is (run aur/srcinfo.sh)" >&2; exit 1; }
  sum=$(sha256sum /home/builder/gom-desktop_'"$version"'_amd64.deb | cut -d" " -f1)
  sed -i -e "s/^pkgver=.*/pkgver='"$version"'/" -e "s/^sha256sums=.*/sha256sums=(\"$sum\")/" /home/builder/PKGBUILD
  su builder -c "cd /home/builder && makepkg -f --nodeps --noconfirm" >/dev/null 2>&1 || { su builder -c "cd /home/builder && makepkg -f --nodeps --noconfirm"; exit 1; }
  echo "--- namcap PKGBUILD"; namcap /home/builder/PKGBUILD || true
  echo "--- namcap package"; namcap /home/builder/gom-desktop-bin-*.pkg.tar.zst | tee /work/namcap.txt || true
  if grep " E: " /work/namcap.txt | grep -v "ELF files outside of a valid path"; then echo "FAIL: namcap found errors" >&2; exit 1; fi
  cp /home/builder/gom-desktop-bin-*.pkg.tar.zst /work/pkg/
'

# 2. The built package is installed, started and removed in a clean Arch.
docker run --rm -v "$work/pkg:/pkg:ro" -v "$here/../packaging/inside.sh:/inside.sh:ro" archlinux:latest sh /inside.sh "$version"
