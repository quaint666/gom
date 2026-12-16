#!/bin/sh
# Runs in check.sh's container. The sites were made for http://127.0.0.1:8099; a small web server in here serves one at a time.
set -eu
mode=$1
start=$(date +%s)
# Says how many seconds in each part took, so a slow run shows where (a distribution's mirror, not our scripts, is the usual cause).
step() { echo "[$(( $(date +%s) - start )) s] $*"; }
base=http://127.0.0.1:8099
if command -v apt-get >/dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq && apt-get install -y -qq --no-install-recommends curl ca-certificates python3 >/dev/null
else
  dnf install -y python3 curl >/dev/null 2>&1   # Fedora's image has no Python, and the test server is one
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
  # full-upgrade: the stand-in has none of the real package's libraries, and a plain upgrade never installs new ones (a release that adds one is held back for it)
  apt-get full-upgrade -y -qq >/dev/null
  step "upgraded"
  [ "$(dpkg-query -W -f='${Version}' gom-desktop)" = "$new" ] || { echo "FAIL: not $new after the upgrade"; exit 1; }
  apt-get remove -y -qq gom-desktop >/dev/null
  step "removed"
  echo "ok: apt installed $old, upgraded to $new, removed"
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
fi
