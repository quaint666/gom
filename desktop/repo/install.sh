#!/bin/sh
# Adds Gom's package source to this computer and installs the desktop app, on Debian, Ubuntu, Fedora and Arch (and what is built on them).
# The same steps as on the page at @BASE@/ - read them there first if you like. After this, Gom updates with your system.
#   curl -fsSL @BASE@/install.sh | sh
# With -y it asks nothing (for scripts): curl -fsSL @BASE@/install.sh | sh -s -- -y
# Everything is in a function called on the last line, so a download cut short runs nothing.
set -eu

main() {
  base=@BASE@
  fpr=@FPR@
  yes=
  [ "${1:-}" != -y ] || yes=1

  [ "$(uname -m)" = x86_64 ] || stop "Gom's packages are for x86_64 only; this computer is $(uname -m)."
  if command -v apt-get >/dev/null 2>&1; then family=apt
  elif command -v dnf >/dev/null 2>&1; then family=dnf
  elif command -v pacman >/dev/null 2>&1; then family=pacman
  else stop "No apt, dnf or pacman here. Gom has no package for this system; the web version works in your browser."
  fi

  sudo=
  if [ "$(id -u)" != 0 ]; then
    command -v sudo >/dev/null 2>&1 || stop "Run this as root, or install sudo first."
    sudo=sudo
  fi
  # Piped from curl, this script is what stands on the input: the package manager's questions are answered at the terminal instead.
  input=/dev/null
  if [ -z "$yes" ]; then
    (: </dev/tty) 2>/dev/null || stop "There is no terminal to ask you on. To install without questions: curl -fsSL $base/install.sh | sh -s -- -y"
    input=/dev/tty
  fi

  "install_$family"
  echo "Gom is installed. It updates with your system's own updates."
}

stop() { echo "$1" >&2; exit 1; }

install_apt() {
  $sudo install -d -m 0755 /etc/apt/keyrings
  $sudo curl -fsSL "$base/gom.asc" -o /etc/apt/keyrings/gom.asc
  $sudo curl -fsSL "$base/gom.sources" -o /etc/apt/sources.list.d/gom.sources
  $sudo apt-get update
  $sudo apt-get install ${yes:+-y} gom-desktop <"$input"
}

install_dnf() {
  $sudo curl -fsSL "$base/gom.repo" -o /etc/yum.repos.d/gom.repo
  $sudo dnf install ${yes:+-y} gom-desktop <"$input"
}

install_pacman() {
  key=$(mktemp)
  curl -fsSL "$base/gom.asc" -o "$key"
  # pacman trusts only a key it is told to: this one, and only if it is the one this script was written for.
  got=$(gpg --batch --show-keys --with-colons "$key" | awk -F: '$1 == "fpr" { print $10; exit }')
  [ "$got" = "$fpr" ] || { rm -f "$key"; stop "The key at $base/gom.asc is not Gom's ($fpr). Nothing was changed."; }
  $sudo pacman-key --init
  $sudo pacman-key --add "$key"
  $sudo pacman-key --lsign-key "$fpr"
  rm -f "$key"
  if ! grep -q '^\[gom\]' /etc/pacman.conf; then
    printf '\n[gom]\nSigLevel = Required\nServer = %s/arch/$arch\n' "$base" | $sudo tee -a /etc/pacman.conf >/dev/null
  fi
  echo "Arch does not support updating only part of a system, so this also updates the rest (pacman asks first)."
  $sudo pacman -Syu ${yes:+--noconfirm} gom-desktop-bin <"$input"
}

main "$@"
