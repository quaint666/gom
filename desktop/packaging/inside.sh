#!/bin/sh
# Runs inside a distribution's container (see check.sh and aur/check.sh): installs the package from /pkg, checks what it left on the computer,
# and removes it. $1 is the release number the package must carry.
set -eu
want="$1"

if command -v apt-get >/dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive
  # A mirror in the middle of a sync lists packages it then answers 404 for: the index is fetched again, after a while. The last try's
  # failure is the script's.
  packages() { apt-get update -qq && apt-get install -y -qq desktop-file-utils xvfb xauth >/dev/null && apt-get install -y -qq /pkg/gom-desktop_*.deb >/dev/null; }
  packages || { sleep 30; packages; } || { sleep 120; packages; } || { echo "the package could not be installed"; exit 1; }
  have=$(dpkg-query -W -f='${Version}' gom-desktop)
  remove() { apt-get remove -y -qq gom-desktop >/dev/null; }
elif command -v pacman >/dev/null 2>&1; then
  # Arch: the package is the AUR one, built from the deb (aur/check.sh); its name is gom-desktop-bin.
  pacman -Syu --noconfirm --needed desktop-file-utils xorg-server-xvfb xorg-xauth >/dev/null 2>&1
  pacman -U --noconfirm /pkg/gom-desktop-bin-*.pkg.tar.zst >/dev/null 2>&1
  have=$(pacman -Q gom-desktop-bin | cut -d' ' -f2 | sed 's/-[0-9][0-9]*$//')
  remove() { pacman -R --noconfirm gom-desktop-bin >/dev/null; }
else
  dnf -q -y install desktop-file-utils xorg-x11-server-Xvfb xorg-x11-xauth
  dnf -q -y install /pkg/gom-desktop-*.rpm
  have=$(rpm -q --qf '%{VERSION}' gom-desktop)
  remove() { dnf -q -y remove gom-desktop; }
fi

fail() { echo "FAIL: $1" >&2; exit 1; }

[ "$have" = "$want" ] || fail "the package says $have, VERSION says $want"
[ -x /opt/Gom/gom-desktop ] || fail "no /opt/Gom/gom-desktop"
[ -x /usr/bin/gom-desktop ] || fail "no gom-desktop on the PATH"
missing=$(ldd /opt/Gom/gom-desktop | grep 'not found' || true)
[ -z "$missing" ] || fail "libraries the package did not bring: $missing"
# The installer makes the sandbox helper setuid only where the system has no user namespaces: either mode is right, nothing else.
mode=$(stat -c %a /opt/Gom/chrome-sandbox)
case "$mode" in 755|4755) ;; *) fail "chrome-sandbox has mode $mode" ;; esac
desktop-file-validate /usr/share/applications/gom-desktop.desktop || fail "the desktop entry is not valid"
grep -q '^StartupWMClass=gom-desktop$' /usr/share/applications/gom-desktop.desktop || fail "the desktop entry does not name the window class"
grep -q '^Categories=Network;InstantMessaging;Chat;$' /usr/share/applications/gom-desktop.desktop || fail "the desktop entry has the wrong categories"
[ -f /usr/share/icons/hicolor/256x256/apps/gom-desktop.png ] || fail "no icon"
# Start the real program on a virtual display and see that it stays up: it opens the server screen and waits (`timeout` ends it with 124).
# A container may not make the namespaces Chromium's sandbox needs, so the sandbox is left off here: this proves the program and all its
# libraries load, not the sandbox (that is tried on a real desktop, docs/desktop.md).
set +e
timeout 12 xvfb-run -a gom-desktop --no-sandbox --user-data-dir=/tmp/gomcheck >/tmp/gomcheck.log 2>&1
code=$?
set -e
[ "$code" = 124 ] || fail "the program did not stay running (exit $code): $(tail -5 /tmp/gomcheck.log)"

remove
[ ! -e /opt/Gom ] || fail "/opt/Gom is still there after removing the package"
[ ! -e /usr/bin/gom-desktop ] || fail "gom-desktop is still on the PATH after removing the package"
echo "OK: installed, started, checked and removed ($have)"
