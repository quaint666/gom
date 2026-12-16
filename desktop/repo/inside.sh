#!/bin/sh
# Runs in make.sh's Debian container: the signed apt and dnf repositories, and the files a person needs to use them (for pacman too, whose
# repository arch.sh and arch-sign.sh add), from /in into /out.
set -eu
base=$1
owner=$2
trap 'chown -R "$owner" /out' EXIT
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends apt-utils createrepo-c rpm gnupg xz-utils ca-certificates >/dev/null

export GNUPGHOME=$(mktemp -d)
chmod 700 "$GNUPGHOME"
gpg --batch --quiet --import /key.asc
fpr=$(gpg --batch --list-secret-keys --with-colons | awk -F: '$1 == "fpr" { print $10; exit }')
[ -n "$fpr" ] || { echo "no secret key in the key file" >&2; exit 1; }

# The packages: the debs for apt, the rpms (signed here, so dnf can check each file as well as the index) for dnf.
mkdir -p /out/deb/pool/main /out/rpm/x86_64
cp /in/*.deb /out/deb/pool/main/
cp /in/*.rpm /out/rpm/x86_64/
cat > "$HOME/.rpmmacros" <<MACROS
%_signature gpg
%_gpg_name $fpr
%_gpg_path $GNUPGHOME
%__gpg /usr/bin/gpg
%__gpg_sign_cmd %{__gpg} gpg --batch --no-verbose --no-armor --pinentry-mode loopback --passphrase "" --no-secmem-warning -u "%{_gpg_name}" -sbo %{__signature_filename} %{__plaintext_filename}
MACROS
rpmsign --addsign /out/rpm/x86_64/*.rpm >/dev/null

# apt: Packages for each architecture, then a Release that lists them, signed twice (InRelease inline, Release.gpg apart).
cd /out/deb
index=dists/stable/main/binary-amd64
mkdir -p "$index"
apt-ftparchive packages pool > "$index/Packages"
gzip -9 -k "$index/Packages"
xz -9 -k "$index/Packages"
apt-ftparchive \
  -o APT::FTPArchive::Release::Origin=Gom -o APT::FTPArchive::Release::Label=Gom \
  -o APT::FTPArchive::Release::Suite=stable -o APT::FTPArchive::Release::Codename=stable \
  -o APT::FTPArchive::Release::Architectures=amd64 -o APT::FTPArchive::Release::Components=main \
  release dists/stable > /tmp/Release
mv /tmp/Release dists/stable/Release
gpg --batch --yes --local-user "$fpr" --pinentry-mode loopback --passphrase "" --clearsign -o dists/stable/InRelease dists/stable/Release
gpg --batch --yes --local-user "$fpr" --pinentry-mode loopback --passphrase "" --armor --detach-sign -o dists/stable/Release.gpg dists/stable/Release

# dnf: the metadata, signed (the index is what `repo_gpgcheck` checks).
cd /out/rpm/x86_64
createrepo_c --quiet --general-compress-type xz .
gpg --batch --yes --local-user "$fpr" --pinentry-mode loopback --passphrase "" --armor --detach-sign -o repodata/repomd.xml.asc repodata/repomd.xml

# What a person copies: the public key and the two source files, with this repository's address in them, and a page that says how.
cd /out
gpg --batch --armor --export "$fpr" > gom.asc
cat > gom.sources <<SOURCES
Types: deb
URIs: $base/deb
Suites: stable
Components: main
Architectures: amd64
Signed-By: /etc/apt/keyrings/gom.asc
SOURCES
cat > gom.repo <<REPO
[gom]
name=Gom
baseurl=$base/rpm/x86_64
enabled=1
gpgcheck=1
repo_gpgcheck=1
metadata_expire=6h
gpgkey=$base/gom.asc
REPO
sed -e "s|@BASE@|$base|g" -e "s|@FPR@|$fpr|g" /index.html > index.html
sed -e "s|@BASE@|$base|g" -e "s|@FPR@|$fpr|g" /install.sh > install.sh
