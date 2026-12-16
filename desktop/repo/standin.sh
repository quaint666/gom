#!/bin/sh
# Writes a tiny "gom-desktop 0.0.1" deb and rpm into OUTDIR: an older version to install first, so a test can show an upgrade to the real
# package through the repository (it holds no program, only the files aur/PKGBUILD handles). Runs in a clean Debian container.
# Usage: repo/standin.sh OUTDIR
set -eu
[ $# -eq 1 ] || { echo "usage: $0 OUTDIR" >&2; exit 2; }
mkdir -p "$1"
out=$(cd "$1" && pwd)
docker run --rm -v "$out:/out" debian:13 sh -c '
  set -eu
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq && apt-get install -y -qq --no-install-recommends rpm >/dev/null
  mkdir -p /tmp/d/DEBIAN
  printf "Package: gom-desktop\nVersion: 0.0.1\nArchitecture: amd64\nMaintainer: test <test@invalid>\nDescription: stand-in for an upgrade test\n" > /tmp/d/DEBIAN/control
  mkdir -p /tmp/d/opt/Gom/resources
  for f in gom-desktop chrome-sandbox LICENSE.electron.txt LICENSES.chromium.html resources/apparmor-profile; do echo stand-in > "/tmp/d/opt/Gom/$f"; done
  dpkg-deb --build /tmp/d /out/gom-desktop_0.0.1_amd64.deb >/dev/null
  printf "Name: gom-desktop\nVersion: 0.0.1\nRelease: 1\nSummary: stand-in for an upgrade test\nLicense: AGPL-3.0-or-later\nBuildArch: x86_64\n%%description\nstand-in\n%%files\n" > /tmp/s.spec
  rpmbuild -bb --define "_topdir /tmp/rb" /tmp/s.spec >/dev/null 2>&1
  cp /tmp/rb/RPMS/x86_64/*.rpm /out/gom-desktop-0.0.1.x86_64.rpm
  chown "$(stat -c %u:%g /out)" /out/*
'
