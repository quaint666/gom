#!/usr/bin/env bash
# Scans a local image for known vulnerabilities that have a fix, HIGH or CRITICAL, and fails on any that .trivyignore.yaml
# does not let through. images.yml runs it before an image is published, scan.yml every week.
#
# Usage: scan.sh IMAGE. The scanner reads the image from a file and never gets the Docker socket.
set -euo pipefail

# The scanner, pinned by version and digest and bumped by hand, after reading its security advisories.
TRIVY_IMAGE=aquasec/trivy:0.77.0@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36

docker save "$1" -o "$RUNNER_TEMP/image.tar"
docker run --rm -v "$RUNNER_TEMP/image.tar:/image.tar:ro" -v "$PWD/.trivyignore.yaml:/trivyignore.yaml:ro" \
  "$TRIVY_IMAGE" image --input /image.tar --ignorefile /trivyignore.yaml \
  --scanners vuln --severity HIGH,CRITICAL --ignore-unfixed --no-progress --exit-code 1
