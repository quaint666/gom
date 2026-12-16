#!/bin/sh
# Runs in make.sh's second Arch container: signs the package from arch.sh and writes the signed pacman database beside it, in /out.
set -eu
owner=$1
trap 'chown -R "$owner" /out' EXIT
export GNUPGHOME=$(mktemp -d)
chmod 700 "$GNUPGHOME"
gpg --batch --quiet --import /key.asc
fpr=$(gpg --batch --list-secret-keys --with-colons | awk -F: '$1 == "fpr" { print $10; exit }')
[ -n "$fpr" ] || { echo "no secret key in the key file" >&2; exit 1; }
cd /out
# pacman wants the signatures binary, not armored.
for f in *.pkg.tar.zst; do
  gpg --batch --yes --local-user "$fpr" --pinentry-mode loopback --passphrase "" --detach-sign -o "$f.sig" "$f"
done
repo-add --sign --key "$fpr" gom.db.tar.gz ./*.pkg.tar.zst >/tmp/repo-add.log 2>&1 || { cat /tmp/repo-add.log; exit 1; }
# repo-add leaves gom.db and gom.files as links to the archives. The site is served by GitHub Pages, which takes no links: real files.
for f in gom.db gom.db.sig gom.files gom.files.sig; do
  cp --remove-destination "$(readlink -f "$f")" "$f"
done
rm -f gom.db.tar.gz* gom.files.tar.gz*
