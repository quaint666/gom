#!/bin/sh
# Tries the repository the way a person would, in a clean container of one distribution (inside-check.sh): adds it by the page's own steps,
# installs the old version, serves the new site, and upgrades with the system's own update. With `refuse` as the last word it expects the
# system to turn the repository down (a tampered or wrongly signed one) and installs nothing.
# Usage: repo/check.sh IMAGE OLDSITE NEWSITE [refuse]   (the sites are what make.sh wrote; the old one holds the older packages)
# Requirement: PLT-14, PLT-23
set -eu
here=$(cd "$(dirname "$0")" && pwd)
old=$(cd "$2" && pwd)
new=$(cd "$3" && pwd)
# GitHub Pages takes no links, and the test server here would follow one without a word.
links=$(find "$old/" "$new/" -type l)
[ -z "$links" ] || { echo "FAIL: the site has links, which Pages does not serve:"; echo "$links"; exit 1; }
docker run --rm -v "$old:/site-old:ro" -v "$new:/site-new:ro" -v "$here/inside-check.sh:/inside-check.sh:ro" "$1" sh /inside-check.sh "${4:-accept}"
