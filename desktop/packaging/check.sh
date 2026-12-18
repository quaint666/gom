#!/bin/sh
# Installs the built package in a clean container of one distribution and checks it (inside.sh).
# Usage: packaging/check.sh IMAGE   (for example debian:13, ubuntu:24.04, fedora:45); needs Docker and the files in release/.
# Requirement: PLT-23
set -eu
here=$(cd "$(dirname "$0")" && pwd)
docker run --rm -v "$here/../release:/pkg:ro" -v "$here/inside.sh:/inside.sh:ro" "$1" sh /inside.sh "$(cat "$here/../../VERSION")"
