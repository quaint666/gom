#!/bin/sh
# Sets the AUR package to a published release: pkgver, pkgrel and the deb's checksum (from the SHA256SUMS the release carries), then
# writes .SRCINFO. Then the two files are copied to the AUR's git repository of gom-desktop-bin and pushed (docs/releases.md).
# Usage: aur/update.sh [VERSION]   (default: the repository's VERSION); needs curl and Docker.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
version=${1:-$(cat "$here/../../VERSION")}
case "$version" in *[!0-9.]*|"") echo "not a release number: $version" >&2; exit 1 ;; esac
deb="gom-desktop_${version}_amd64.deb"
sums=$(curl -fsSL "https://github.com/quaint666/gom/releases/download/v${version}/SHA256SUMS")
sum=$(printf '%s\n' "$sums" | awk -v f="$deb" '$2 == f { print $1 }')
case "$sum" in [0-9a-f]*) [ "${#sum}" = 64 ] || { echo "no checksum for $deb in the release's SHA256SUMS" >&2; exit 1; } ;; *) echo "no checksum for $deb in the release's SHA256SUMS" >&2; exit 1 ;; esac
sed -i -e "s/^pkgver=.*/pkgver=${version}/" -e "s/^pkgrel=.*/pkgrel=1/" -e "s/^sha256sums=.*/sha256sums=('${sum}')/" "$here/PKGBUILD"
"$here/srcinfo.sh"
echo "PKGBUILD and .SRCINFO are now for ${version} (${sum})"
