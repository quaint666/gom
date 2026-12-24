# The images CI runs but never builds from, one line each, here so that Dependabot proposes their updates (dependabot.yml).
# Workflows and scripts read a line by its name (.github/pin.sh). Nothing builds this file. Node is not repeated here: its
# version is the root Dockerfile's.
#
# Trivy had a compromised release (March 2026): read its security advisories before merging a new one.
FROM aquasec/trivy:0.77.0@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36 AS trivy
# Tests and CI's throwaway databases. A new major is a change of its own, with production's.
FROM postgres:19@sha256:a3b48114862b375a73475637947e96ac529f8833eb805f85e9b3c7257e5f03e8 AS postgres
# The containers that build the Linux package repository, two of which get its signing key (desktop/repo/make.sh).
FROM debian:13@sha256:db311a288aef4e4e0a3c2c1de9a948150774c7a16ac449fc117c899faff8902c AS debian
FROM archlinux:base-20261220.0.641360@sha256:ff915a70e9b20e35d4bd0b596df4d5955ad252c3df03b9fcc8f71890ea5ae334 AS archlinux
