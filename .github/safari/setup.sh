#!/usr/bin/env bash
# What check.mjs needs on a macOS runner (safari.yml): PostgreSQL of the pinned major, https certificates Safari trusts, and
# the site built, published and migrated. Everything is made for this run, under RUNNER_TEMP. Writes the settings to GITHUB_ENV.
set -euo pipefail
work=$RUNNER_TEMP/safari
mkdir -p "$work/uploads"

# macOS runners have no Docker: Homebrew's build of the same major as the image in .github/pins. Homebrew has none for Intel,
# so there its first release is built from PostgreSQL's source.
major=$(.github/pin.sh postgres | sed -n 's/^postgres:\([0-9]*\)@.*/\1/p')
if [ "$(uname -m)" = arm64 ]; then
  brew install --quiet "postgresql@$major"
  bin=$(brew --prefix "postgresql@$major")/bin
else
  source=postgresql-$major.0.tar.bz2
  url=https://ftp.postgresql.org/pub/source/v$major.0/$source
  (cd "$work" && curl -fsSLO "$url" && curl -fsSLO "$url.sha256" && shasum -a 256 -c "$source.sha256" && tar -xjf "$source")
  (cd "$work/postgresql-$major.0" && ./configure --prefix="$work/pgsql" --without-icu --without-readline >/dev/null \
    && make -s -j"$(sysctl -n hw.ncpu)" >/dev/null && make -s install >/dev/null \
    && make -s -C contrib/pg_trgm install >/dev/null && make -s -C contrib/unaccent install >/dev/null)   # the migrations ask for both
  bin=$work/pgsql/bin
fi
"$bin/initdb" -D "$work/pg" -U postgres --auth=trust --encoding=UTF8 --locale=C >/dev/null
"$bin/pg_ctl" -D "$work/pg" -l "$work/pg.log" -o "-p 5432 -c listen_addresses=localhost -k $work" -w start
connection="Host=localhost;Port=5432;Username=postgres;Database=postgres"

# Safari keeps no Secure cookie over plain http, so the site is served over https by a certificate authority of this run's own.
# The extensions come from a file of its own: with -addext, the openssl of some runner images (LibreSSL) writes basicConstraints a
# second time beside its default one, and Node then trusts nothing the authority signed.
printf '[req]\ndistinguished_name=name\nx509_extensions=ca\nprompt=no\n[name]\nCN=Gom Safari check CA\n[ca]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign\nsubjectKeyIdentifier=hash\n' > "$work/ca.cnf"
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -config "$work/ca.cnf" -keyout "$work/ca.key" -out "$work/ca.pem" 2>/dev/null
openssl req -newkey rsa:2048 -nodes -subj "/CN=localhost" -keyout "$work/site.key" -out "$work/site.csr" 2>/dev/null
printf 'subjectAltName=DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n' > "$work/site.ext"
openssl x509 -req -in "$work/site.csr" -CA "$work/ca.pem" -CAkey "$work/ca.key" -CAcreateserial -days 2 \
  -extfile "$work/site.ext" -out "$work/site.pem" 2>/dev/null
sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain "$work/ca.pem"

(cd src/Gom.Web && npm ci --ignore-scripts && npm run build)
dotnet publish src/Gom.Web -c Release -o "$work/site" -v quiet
dotnet tool restore
ConnectionStrings__Default="$connection" TwoStep__EncryptionKey="$(openssl rand -base64 32)" Uploads__Path="$work/uploads" \
  dotnet dotnet-ef database update --project src/Gom.Web

{
  echo "SAFARI_WORK=$work"
  echo "ConnectionStrings__Default=$connection"
  echo "NODE_EXTRA_CA_CERTS=$work/ca.pem"
} >> "$GITHUB_ENV"
