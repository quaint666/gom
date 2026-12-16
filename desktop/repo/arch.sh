#!/bin/sh
# Runs in make.sh's Arch container, which has no key: the pacman package of the newest deb in /in, built from aur/PKGBUILD (given that
# release's number and checksum) into /out.
set -eu
owner=$1
trap 'chown -R "$owner" /out' EXIT
pacman -Syu --noconfirm --needed base-devel >/tmp/pacman.log 2>&1 || { cat /tmp/pacman.log; exit 1; }
deb=$(ls /in/gom-desktop_*_amd64.deb | sort -V | tail -1)
version=$(basename "$deb" | sed -n 's/^gom-desktop_\(.*\)_amd64\.deb$/\1/p')
useradd -m builder
cp /PKGBUILD "$deb" /home/builder/
sum=$(sha256sum "$deb" | cut -d' ' -f1)
sed -i -e "s/^pkgver=.*/pkgver=$version/" -e "s/^sha256sums=.*/sha256sums=('$sum')/" /home/builder/PKGBUILD
chown -R builder /home/builder
su builder -c 'cd /home/builder && makepkg -f --nodeps --noconfirm' >/tmp/makepkg.log 2>&1 || { cat /tmp/makepkg.log; exit 1; }
cp /home/builder/gom-desktop-bin-*.pkg.tar.zst /out/
