#!/bin/sh
# Copies a repository (what make.sh wrote) to OUT and breaks it one way, so a test can show that apt, dnf and pacman turn it down:
#   tamper    a package changed after the index was signed
#   unsigned  the signatures taken away
#   key       the person holds another key than the one that signed
# Usage: repo/spoil.sh SITE OUT KIND
set -eu
[ $# -eq 3 ] || { echo "usage: $0 SITE OUT tamper|unsigned|key" >&2; exit 2; }
site=$1; out=$2
rm -rf "$out"
cp -r "$site" "$out"
case $3 in
  tamper) for f in "$out"/deb/pool/main/*.deb "$out"/rpm/x86_64/*.rpm; do printf x >> "$f"; done
    # The same size, one byte changed: pacman turns a longer file down for its size alone, before it checks what is in it.
    for f in "$out"/arch/x86_64/*.pkg.tar.zst; do
      was=$(od -An -tu1 -j1000 -N1 "$f" | tr -d ' ')
      printf "\\$(printf %o $(( (was + 1) % 256 )))" | dd of="$f" bs=1 seek=1000 conv=notrunc status=none
    done ;;
  unsigned) rm -f "$out/deb/dists/stable/InRelease" "$out/deb/dists/stable/Release.gpg" "$out/rpm/x86_64/repodata/repomd.xml.asc" "$out"/arch/x86_64/*.sig ;;
  key)
    home=$(mktemp -d); chmod 700 "$home"
    GNUPGHOME=$home gpg --batch --quiet --passphrase "" --quick-generate-key "Other <other@invalid>" rsa4096 sign never 2>/dev/null
    GNUPGHOME=$home gpg --batch --armor --export > "$out/gom.asc"
    rm -rf "$home" ;;
  *) echo "unknown kind $3" >&2; exit 2 ;;
esac
