# CI and release pipeline reference

What runs, when, and what each part protects. Read from `.github/` and `tools/`. How to make a release is in
[`../releases.md`](../releases.md); what a server needs is in [`../operations.md`](../operations.md).

## What runs when

```mermaid
flowchart LR
    pr(["Pull request"])
    main(["Push to main"])
    rel(["GitHub release published"])
    time(["Schedule"])

    subgraph always ["Every pull request and push"]
        tests["tests<br/>(required check)"]
        codeql["codeql"]
    end
    subgraph paths ["Only when their files change"]
        images["images"]
        android["android, core, mls, shared"]
        desktop["desktop"]
        safari["safari"]
    end
    repo["repo<br/>(owner approves)"]
    scan["scan, common-passwords"]

    pr --> always
    main --> always
    pr --> paths
    main --> images
    main --> android
    main --> desktop
    rel --> desktop
    desktop -->|"succeeded, from a release"| repo
    time --> scan
    time --> codeql
```

| Workflow | Runs on | What it does |
|---|---|---|
| `test.yml` | every pull request and push to `main` | The required check: the steps below |
| `codeql.yml` | pull request, `main`, Mondays | Static analysis of the C# and the TypeScript (mockup sources left out) |
| `images.yml` | pull request and `main`, unless only docs or `android/` changed; by hand with a tag | Builds, proves and (from `main`) publishes the image |
| `safari.yml` | pull request touching the server or the pages; by hand | Real Safari on macOS and an iPhone simulator |
| `android.yml` | the app, `VERSION`, and the page sources its tests read | Lint, unit tests, debug APKs of both flavours, `check-apk.sh`, an R8 release build |
| `core.yml` | `android/core`, `calls`, `mls`, `net`, `notices`, `shares`, `shared` | Lint, unit tests, release build, then the screen and storage tests on an emulator |
| `mls.yml` | `android/mls` and the group-key vectors | `cargo fmt`, `clippy`, `test`; builds every ABI, runs on an emulator with 16 KB pages, checks alignment |
| `shared.yml` | `android/shared` and the page sources it is generated from | Generates the shared Kotlin, then lints, tests and compiles it |
| `desktop.yml` | `desktop/`, the pages, `VERSION`; a published release | Tests the app, packages it, installs it in clean systems, attaches packages to a release |
| `repo.yml` | after `desktop` on a release; by hand | Publishes the signed apt, dnf and pacman repository |
| `scan.yml` | Mondays; by hand; when the scan changes | Scans `main`'s image and the one production runs |
| `common-passwords.yml` | the 1st of each month; by hand | Rebuilds the refused-password list and opens a pull request if it changed |

Two consequences of the path filters: a documentation-only change runs `tests` and `codeql` only, and the Safari check never runs on
`main` itself.

## The required check

`tests` / `test`, in this order, on a PostgreSQL started from the pinned image:

1. `npm run check` (TypeScript), `npm test` (script tests, including the Kotlin generator's).
2. `npm run test:browser` in Chromium, Firefox and WebKit, for what needs a real layout.
3. `node tools/check-requirements.mjs`: every test names a requirement or says why not.
4. `node tools/check-docs.mjs`: what the documents point at exists, and nothing private is in the tree.
5. `npm run build`, then `dotnet test --stop-on-fail on`.

## The image

```mermaid
flowchart TB
    build["docker build<br/>(assets, publish, migration bundle)"] --> mig["Run the bundle twice<br/>(the second changes nothing)"]
    mig --> fail["Refuses to start without:<br/>connection string, two-step key, uploads folder"]
    fail --> smoke["Smoke test: not root, health, metrics on their own port,<br/>host filter, 405, sign-in, WebSocket and Origin check"]
    smoke --> scan["Trivy: no HIGH or CRITICAL with a fix"]
    scan --> up["Upgrade test against the image production runs"]
    up --> enc["Same with encryption switched on"]
    enc --> q{"On main?"}
    q -->|"yes"| push["Push to GHCR, tag = first 12 characters of the commit;<br/>write tag and digest to the run summary"]
    q -->|"no"| done(["Stop"])
```

There is no `latest` tag. CI never deploys: deployment pins a tag and a digest.

**The upgrade tests** (`.github/upgrade-test.sh`, `upgrade-encryption-test.sh`, shared code in `upgrade-lib.sh`) are the guard for
migrations, because a failed deploy puts the previous image back and migrations are not undone:

```mermaid
sequenceDiagram
    participant P as Production's image
    participant N as This build
    participant D as One throwaway database
    P->>D: its migrations, then writes data
    N->>D: migrates, reads it, writes and deletes
    P->>D: its bundle again (changes nothing), reads, writes, deletes
    Note over P,N: With encryption: keys and sealed messages are stored in between<br/>and compared row by row after every step
```

They need two repository variables, `PROD_TAG` and `PROD_APP_DIGEST`, and fail without them. A release is not finished until both
name what production runs. When production has moved since a build was published, start `images` by hand with that build's tag to
test the pair again. The exceptions written into the scripts (one old build that cannot be put back) are explained in
[`../releases.md`](../releases.md).

## A release

```mermaid
flowchart TB
    pr["Release pull request:<br/>VERSION, notes, What's new, app release notes, contract folder"] --> merge["Merged to main"]
    merge --> img["images publishes the build"]
    img --> stage["Staging takes it (outside this repository)"]
    stage --> prod["The owner deploys that tag and digest to production"]
    prod --> vars["Set PROD_TAG and PROD_APP_DIGEST"]
    vars --> tag["The owner tags vX.Y.Z and publishes the release"]
    tag --> desk["desktop builds from the tag, checks installs,<br/>attaches deb, rpm, SHA256SUMS"]
    desk --> repo["repo: the owner approves; signed repository on Pages"]
    tag --> play["The build machine publishes the app to Google Play (outside CI)"]
```

## The Linux packages

`desktop.yml` jobs: `app` (type-check, tests under a virtual display, deb and rpm), then `install` (Debian 13, Ubuntu 24.04 and 26.04,
Fedora 44 and 45: install, start, remove), `aur` (the Arch package built from the deb) and `repo` (a throwaway signing key; add the
repository, upgrade a stand-in 0.0.1 with the system's own update, and refuse a tampered, an unsigned and a wrongly keyed copy). On a
release all four must pass before anything is attached. `repo.yml` rebuilds the real site from the newest three releases, checking each
package against its `SHA256SUMS`; the signing key exists only in an environment that waits for the owner. Details:
[`../desktop.md`](../desktop.md).

## Pins and updates

- Actions are pinned by commit, base images by tag and digest (`Dockerfile`, `.github/pins/Dockerfile`; `.github/pin.sh NAME` reads one).
  The Node version is the root Dockerfile's.
- Dependabot opens grouped weekly pull requests for Actions, NuGet, npm (pages and Linux app), Docker images, Gradle and Cargo. Major
  versions of .NET, EF Core, Node, PostgreSQL, Debian and Trivy are left for a change of their own.

## Secrets

The pipeline holds one of its own: `GOM_REPO_SIGNING_KEY`, in the `repo-publish` environment. Pushing the image uses the run's
`GITHUB_TOKEN`. The Android builds use placeholder addresses, no Firebase values and a signing key made in the run, so nothing CI
builds for Android is installable as Gom.
