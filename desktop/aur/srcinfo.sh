#!/bin/sh
# Writes .SRCINFO from PKGBUILD, as the AUR wants it, with the same makepkg that Arch runs (in a container; makepkg refuses root).
set -eu
here=$(cd "$(dirname "$0")" && pwd)
docker run --rm -v "$here:/aur:ro" archlinux:latest sh -c \
  'useradd -m builder && cp /aur/PKGBUILD /home/builder/ && chown builder /home/builder/PKGBUILD && su builder -c "cd /home/builder && makepkg --printsrcinfo"' > "$here/.SRCINFO.new"
mv "$here/.SRCINFO.new" "$here/.SRCINFO"
