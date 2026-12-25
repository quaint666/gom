#!/bin/sh
# Runs in check.sh's container: first the page's steps by hand, then its one line (install.sh). The sites were made for http://127.0.0.1:8099; a small web server in here serves one at a time.
# Requirement: PLT-14, PLT-23
set -eu
mode=$1
start=$(date +%s)
# Says how many seconds in each part took, so a slow run shows where (a distribution's mirror, not our scripts, is the usual cause).
step() { echo "[$(( $(date +%s) - start )) s] $*"; }
base=http://127.0.0.1:8099
if command -v apt-get >/dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive
  # A mirror in the middle of a sync serves an index that does not match, and `update` fails for a while: tried again, and said so if it
  # never works (`set -e` does not stop at the failed half of an `&&`, and the test went on without Python).
  tools() { apt-get update -qq && apt-get install -y -qq --no-install-recommends curl ca-certificates python3 >/dev/null; }
  tools || { sleep 30; tools; } || { sleep 60; tools; } || { echo "the tools could not be installed"; exit 1; }
elif command -v pacman >/dev/null 2>&1; then
  pacman -Syu --noconfirm --needed python curl >/tmp/tools.log 2>&1 || { cat /tmp/tools.log; exit 1; }
  pacman-key --init >/dev/null 2>&1   # the image ships without pacman's own signing key
else
  # Fedora's image has no Python, and the test server is one. Its mirrors fail for a while too: tried again as for apt, and said so.
  tools() { dnf install -y python3 curl >/tmp/tools.log 2>&1; }
  tools || { sleep 30; tools; } || { sleep 60; tools; } || { tail -20 /tmp/tools.log; echo "the tools could not be installed"; exit 1; }
fi
step "tools installed"
ln -sfn /site-old /www
python3 -m http.server 8099 --bind 127.0.0.1 --directory /www >/tmp/www.log 2>&1 &
i=0; until curl -fsS "$base/index.html" >/dev/null 2>&1; do i=$((i+1)); [ $i -lt 50 ] || { echo "the test server did not start"; exit 1; }; sleep 0.2; done

old=$(sed -n 's/^Version: //p' /site-old/deb/dists/stable/main/binary-amd64/Packages | sort -V | tail -1)
new=$(sed -n 's/^Version: //p' /site-new/deb/dists/stable/main/binary-amd64/Packages | sort -V | tail -1)
echo "old $old, new $new, mode $mode"

if command -v apt-get >/dev/null 2>&1; then
  # The page's own steps for Debian and Ubuntu.
  install -d -m 0755 /etc/apt/keyrings
  curl -fsSL "$base/gom.asc" -o /etc/apt/keyrings/gom.asc
  curl -fsSL "$base/gom.sources" -o /etc/apt/sources.list.d/gom.sources
  if [ "$mode" = refuse ]; then
    # apt refuses a source it cannot verify: the update says so and the package is not found. A package changed after signing is caught when
    # the file is fetched; `download` fetches that one file and checks it the same way, where `install` would first fetch all its libraries
    # (over 100 MB, and in CI the slowest part of the whole check) only to find the file wrong.
    apt-get update 2>&1 | tee /tmp/update.log || true
    if (cd /tmp && apt-get download gom-desktop >/tmp/install.log 2>&1); then echo "FAIL: apt fetched a package from a repository it should have refused"; exit 1; fi
    tail -3 /tmp/install.log
    ls /tmp/gom-desktop_*.deb >/dev/null 2>&1 && { echo "FAIL: a package file was kept"; exit 1; }
    dpkg -s gom-desktop >/dev/null 2>&1 && { echo "FAIL: the package is installed"; exit 1; }
    echo "ok: apt refused"; exit 0
  fi
  apt-get update -qq
  step "updated"
  apt-get install -y -qq "gom-desktop=$old" >/dev/null
  step "installed $old"
  [ "$(dpkg-query -W -f='${Version}' gom-desktop)" = "$old" ] || { echo "FAIL: not $old after the install"; exit 1; }
  ln -sfn /site-new /www
  apt-get update -qq
  step "updated to see $new"
  # What the system's update would do is asked first (-s only says), then only Gom and what it needs are fetched: the image's other pending
  # updates are not ours to test, and a mirror that cannot serve one of them would fail the check. full-upgrade, because the stand-in has
  # none of the real package's libraries and a plain upgrade never installs new ones (a release that adds one is held back for it).
  apt-get -s full-upgrade | grep -q '^Inst gom-desktop ' || { echo "FAIL: the system's update would not bring $new"; exit 1; }
  apt-get install -y -qq --only-upgrade gom-desktop >/dev/null
  step "upgraded"
  [ "$(dpkg-query -W -f='${Version}' gom-desktop)" = "$new" ] || { echo "FAIL: not $new after the upgrade"; exit 1; }
  apt-get remove -y -qq gom-desktop >/dev/null
  step "removed"
  echo "ok: apt installed $old, upgraded to $new, removed"
  rm /etc/apt/keyrings/gom.asc /etc/apt/sources.list.d/gom.sources
  curl -fsSL "$base/install.sh" | sh -s -- -y >/tmp/script.log 2>&1 || { cat /tmp/script.log; exit 1; }
  [ "$(dpkg-query -W -f='${Version}' gom-desktop)" = "$new" ] || { echo "FAIL: the one line did not install $new"; exit 1; }
  step "installed $new by the one line"
  echo "ok: install.sh installed $new"
elif command -v pacman >/dev/null 2>&1; then
  fpr=$(gpg --batch --show-keys --with-colons /site-new/gom.asc | awk -F: '$1 == "fpr" { print $10; exit }')
  have() { pacman -Q gom-desktop-bin 2>/dev/null | awk '{ print $2 }'; }
  if [ "$mode" = refuse ]; then
    # A key that is not the one the script was written for stops it before anything is changed.
    if [ "$(sed -n 's/^  fpr=//p' /www/install.sh)" != "$fpr" ]; then
      before=$(sha256sum /etc/pacman.conf)   # the bare image has no cmp
      if curl -fsSL "$base/install.sh" | sh -s -- -y >/tmp/script.log 2>&1; then echo "FAIL: install.sh took a key that is not Gom's"; cat /tmp/script.log; exit 1; fi
      grep -q "is not Gom's" /tmp/script.log || { echo "FAIL: install.sh stopped for another reason"; cat /tmp/script.log; exit 1; }
      [ "$(sha256sum /etc/pacman.conf)" = "$before" ] || { echo "FAIL: install.sh changed pacman.conf"; exit 1; }
      echo "ok: install.sh refused the key"
    fi
    # The page's steps by hand, so it is pacman that refuses, not the script. `-Sw` with `-dd` fetches and checks the one file, without the
    # libraries it needs (as `apt-get download` above).
    curl -fsSL "$base/gom.asc" -o /tmp/gom.asc
    pacman-key --add /tmp/gom.asc >/dev/null 2>&1
    pacman-key --lsign-key "$(gpg --batch --show-keys --with-colons /tmp/gom.asc | awk -F: '$1 == "fpr" { print $10; exit }')" >/dev/null 2>&1
    printf '\n[gom]\nSigLevel = Required\nServer = %s/arch/$arch\n' "$base" >> /etc/pacman.conf
    if pacman -Sywdd --noconfirm gom-desktop-bin >/tmp/install.log 2>&1; then echo "FAIL: pacman fetched a package from a repository it should have refused"; cat /tmp/install.log; exit 1; fi
    [ -z "$(have)" ] || { echo "FAIL: the package is installed"; exit 1; }
    tail -5 /tmp/install.log
    echo "ok: pacman refused"; exit 0
  fi
  # With nobody to ask and no -y, it stops and changes nothing.
  if curl -fsSL "$base/install.sh" | sh >/tmp/script.log 2>&1; then echo "FAIL: install.sh went on with no terminal and no -y"; exit 1; fi
  grep -q "no terminal" /tmp/script.log || { echo "FAIL: install.sh stopped for another reason"; cat /tmp/script.log; exit 1; }
  ! grep -q '^\[gom\]' /etc/pacman.conf || { echo "FAIL: install.sh added the source all the same"; exit 1; }
  echo "ok: install.sh asks or stops"
  # The one line first: pacman has one version only, so it installs the old site's and the system's update brings the new one.
  curl -fsSL "$base/install.sh" | sh -s -- -y >/tmp/script.log 2>&1 || { cat /tmp/script.log; exit 1; }
  step "installed $old by the one line"
  [ "$(have)" = "$old-1" ] || { echo "FAIL: not $old after the one line"; exit 1; }
  [ -u /opt/Gom/chrome-sandbox ] || { echo "FAIL: the sandbox helper is not setuid"; exit 1; }
  ln -sfn /site-new /www
  pacman -Syu --noconfirm >/tmp/upgrade.log 2>&1 || { cat /tmp/upgrade.log; exit 1; }
  step "upgraded"
  [ "$(have)" = "$new-1" ] || { echo "FAIL: not $new after the upgrade"; exit 1; }
  # Run again, it changes nothing and adds no second source.
  curl -fsSL "$base/install.sh" | sh -s -- -y >/tmp/again.log 2>&1 || { cat /tmp/again.log; exit 1; }
  [ "$(grep -c '^\[gom\]' /etc/pacman.conf)" = 1 ] || { echo "FAIL: the source was added twice"; exit 1; }
  pacman -R --noconfirm gom-desktop-bin >/dev/null
  step "removed"
  echo "ok: install.sh and pacman installed $old, upgraded to $new, removed"
else
  # The page's own steps for Fedora.
  curl -fsSL "$base/gom.repo" -o /etc/yum.repos.d/gom.repo
  if [ "$mode" = refuse ]; then
    if dnf install -y gom-desktop >/tmp/install.log 2>&1; then echo "FAIL: dnf installed from a repository it should have refused"; cat /tmp/install.log; exit 1; fi
    rpm -q gom-desktop >/dev/null 2>&1 && { echo "FAIL: the package is installed"; exit 1; }
    tail -3 /tmp/install.log
    echo "ok: dnf refused"; exit 0
  fi
  dnf install -y "gom-desktop-$old" >/tmp/install.log 2>&1 || { cat /tmp/install.log; exit 1; }
  step "installed $old"
  [ "$(rpm -q --queryformat '%{VERSION}' gom-desktop)" = "$old" ] || { echo "FAIL: not $old after the install"; exit 1; }
  ln -sfn /site-new /www
  dnf upgrade --refresh -y >/tmp/upgrade.log 2>&1 || { cat /tmp/upgrade.log; exit 1; }
  step "upgraded"
  [ "$(rpm -q --queryformat '%{VERSION}' gom-desktop)" = "$new" ] || { echo "FAIL: not $new after the upgrade"; exit 1; }
  dnf remove -y gom-desktop >/dev/null 2>&1
  step "removed"
  echo "ok: dnf installed $old, upgraded to $new, removed"
  rm /etc/yum.repos.d/gom.repo
  curl -fsSL "$base/install.sh" | sh -s -- -y >/tmp/script.log 2>&1 || { cat /tmp/script.log; exit 1; }
  [ "$(rpm -q --queryformat '%{VERSION}' gom-desktop)" = "$new" ] || { echo "FAIL: the one line did not install $new"; exit 1; }
  step "installed $new by the one line"
  echo "ok: install.sh installed $new"
fi
