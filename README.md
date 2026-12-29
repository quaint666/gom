# Gom

A small web chat for family and friends, joined by invite or by asking and being approved by the owner, with message history kept on the server so it is there on every device. On the web, as an Android app (`android/`) and as a Linux desktop app (`desktop/`). The UI is in Vietnamese, with English as each person's choice; code and docs are in English.

Status: in use by the family, in production and on a staging host; the Android app is on Google Play's internal testing for the family and friends, and the Linux app (deb and rpm, with an apt, dnf and pacman source) has come with each release since 3.4.0 (`docs/desktop.md`). What each release brought is in `docs/releases.md`; what is not built yet and what comes next is in `docs/next-session.md`.

## What it does

One-to-one and group chats with message history kept on the server, so a new phone or computer has everything; pictures, videos, files, voice messages and stickers; replies, reactions, mentions, read and delivered marks; threads and audio rooms in groups; voice and video calls with screen sharing; end-to-end encryption, where the operator switches it on; notifications on every device; an owner who invites people or approves requests; and Vietnamese or English, each person's choice. The decisions behind it are in `docs/decisions.md`.

## Install

**The web** works in any recent browser (Chrome, Edge, Firefox, Safari) and can be added to a phone's or computer's home screen. Open your Gom's address and sign in with the invite you were sent.

**Android** comes from Google Play's internal testing (ask the owner to add you to the tester list), or is built from source (`docs/android.md`). Opening an invite link in the app needs the server's two `AppLinks` settings (`docs/configuration.md`).

**Linux** (Debian, Ubuntu, Fedora, Arch), with updates through the system's own. One line finds your system, adds Gom's source and installs:

    curl -fsSL https://quaint666.github.io/gom/install.sh | sh

Or the same by hand:

    # Debian and Ubuntu
    sudo install -d -m 0755 /etc/apt/keyrings
    sudo curl -fsSL https://quaint666.github.io/gom/gom.asc -o /etc/apt/keyrings/gom.asc
    sudo curl -fsSL https://quaint666.github.io/gom/gom.sources -o /etc/apt/sources.list.d/gom.sources
    sudo apt update && sudo apt install gom-desktop

    # Fedora
    sudo curl -fsSL https://quaint666.github.io/gom/gom.repo -o /etc/yum.repos.d/gom.repo
    sudo dnf install gom-desktop

    # Arch
    curl -fsSL https://quaint666.github.io/gom/gom.asc -o /tmp/gom.asc
    sudo pacman-key --add /tmp/gom.asc
    sudo pacman-key --lsign-key <the fingerprint on the install page>
    printf '\n[gom]\nSigLevel = Required\nServer = https://quaint666.github.io/gom/arch/$arch\n' | sudo tee -a /etc/pacman.conf
    sudo pacman -Syu gom-desktop-bin

The first start asks for your Gom's address (or paste an invite link). To update, run `sudo apt update && sudo apt full-upgrade`, `sudo dnf upgrade --refresh` or `sudo pacman -Syu`; Settings in the app says when a newer version is out. Older versions still in the apt and dnf sources (the newest three; Arch has only the newest) install with `sudo apt install gom-desktop=VERSION` or `sudo dnf install gom-desktop-VERSION` (for `VERSION`, one of the numbers the source still holds). The install page, <https://quaint666.github.io/gom/>, has the same steps and the key's fingerprint.

Without the package source: download the `.deb` or `.rpm` from the [latest release](https://github.com/quaint666/gom/releases/latest) and run `sudo apt install ./gom-desktop_*.deb` or `sudo dnf install ./gom-desktop-*.rpm` (a downloaded file does not update by itself). On another system, build it: `git clone` this repository, then `npm ci --prefix src/Gom.Web`, and `cd desktop && npm ci && npm run package` writes both packages into `desktop/release/` (the `rpm` tools are needed), or `npm run build && npx electron .` runs it from the source. An AUR package (`desktop/aur/`) is written and waits for the AUR to take new accounts. Details: `docs/desktop.md`.

**Running your own Gom** (a server, a database and a proxy in front): `docs/operations.md` and `docs/configuration.md`.

## Technology

| Part | What it is built with |
|---|---|
| Server | ASP.NET Core 10 (Kestrel) with raw WebSockets (no SignalR), EF Core 10 and Npgsql on PostgreSQL 19, SkiaSharp for pictures, QRCoder, OpenTelemetry metrics; one Docker image with a separate migration bundle |
| Web | TypeScript with Preact, bundled by esbuild, several pages and one bundle; a service worker for the "no connection" page, kept files and notifications; mediabunny converts a picked video in the browser; tests with vitest and jsdom, and in Chromium, Firefox and WebKit for what needs a real layout (`npm run test:browser`) |
| Android | Kotlin 2.5 and Jetpack Compose (without Material), end-to-end encryption through OpenMLS in Rust, Firebase Cloud Messaging, Android's call system (Telecom), WebRTC and OkHttp for calls, R8-shrunk release builds, minSdk 31; built by Gradle (AGP 9.5) on a build machine |
| Linux | Electron 45 around the same pages, with a tray, notifications and a screen picker; packaged by electron-builder as a deb and an rpm, with an apt, dnf and pacman repository on GitHub Pages and an AUR package definition |
| Calls and notifications | WebRTC with Cloudflare Realtime TURN, REST for the call steps; Web Push and Firebase Cloud Messaging for notifications (never retried, best effort) |
| Build and checks | GitHub Actions: `tests` (TypeScript check, page tests, `dotnet test` against PostgreSQL 19), `images` (an upgrade check against the version in production, and an image scan), `android`, `desktop` (packages installed in clean Debian, Ubuntu, Fedora and Arch containers), `repo` (the apt, dnf and pacman repository), `codeql`; Dependabot weekly |
| Where it runs | A container behind one or more reverse proxies, PostgreSQL 19 and a volume for uploads; everything environment-specific is configuration, and the repository holds none of it |

## Run it locally

Needs the .NET 10 SDK, Node 22 or newer, and Docker.

    docker run -d --name gom-local-pg -p 127.0.0.1:5435:5432 -e POSTGRES_PASSWORD=dev postgres:19
    export ConnectionStrings__Default="Host=127.0.0.1;Port=5435;Username=postgres;Password=dev;Database=postgres"
    export TwoStep__EncryptionKey=$(openssl rand -base64 32)   # for `dotnet run`; the tests bring their own
    export Uploads__Path="$HOME/gom-uploads"   # where pictures and files are kept; for `dotnet run`, the tests bring their own
    (cd src/Gom.Web && npm install && npm run build)   # bundles the TypeScript to wwwroot/js/main.js and joins Styles/*.css into wwwroot/css/gom.css
    dotnet test
    export ASPNETCORE_ENVIRONMENT=Development   # lets pages at http://127.0.0.1:5080 sign in (appsettings.Development.json)
    export Owner__GomId=owner Owner__Password='a-password-of-your-own'   # the first account, made on an empty database
    dotnet tool restore && dotnet dotnet-ef database update --project src/Gom.Web   # the app does not migrate itself
    dotnet run --project src/Gom.Web --urls http://127.0.0.1:5080

Then open http://127.0.0.1:5080 and sign in. Uploads, notifications, calls and every other setting are in `docs/configuration.md`.

## Where things are

| To learn | Read |
|---|---|
| How it fits together (diagrams), and why | [`docs/architecture.md`](docs/architecture.md) |
| What Gom must and must not do, one line each with an ID | [`docs/requirements.md`](docs/requirements.md) |
| Every setting, by area | [`docs/configuration.md`](docs/configuration.md) |
| Running it on a server (proxies, limits, backups) | [`docs/operations.md`](docs/operations.md) |
| Building the Android app | [`docs/android.md`](docs/android.md) |
| Getting, building and understanding the Linux app | [`docs/desktop.md`](docs/desktop.md) |
| How end-to-end encryption works, and how much of it is built (off unless `Encryption__Enabled`) | [`docs/encryption.md`](docs/encryption.md) |
| What a tester should try on the current release | [`docs/testing.md`](docs/testing.md) |
| How voice calls work, and why | [`docs/voice-calls.md`](docs/voice-calls.md) |
| The version number, how a release is made, what each brought | [`docs/releases.md`](docs/releases.md) |
| What was decided, and why | [`docs/decisions.md`](docs/decisions.md) |
| What building Gom taught, for the next project | [`docs/lessons.md`](docs/lessons.md) |
| Where things stand and what comes next | [`docs/next-session.md`](docs/next-session.md) |
| How testers join | [`docs/testers.md`](docs/testers.md) |
| The prompt for a whole-repository review | [`docs/repo-review.md`](docs/repo-review.md) |
| The 3.0.0 look (what it is and why) | [`docs/redesign.md`](docs/redesign.md) |
| The design rules, and the mockups of the look before 3.0.0 | [`design/`](design/) |
| How to contribute, and how to report a security hole | [`CONTRIBUTING.md`](CONTRIBUTING.md), [`SECURITY.md`](SECURITY.md) |

## Licence

Gom is under the GNU Affero General Public License, version 3 or (at your option) any later version (`LICENSE`). A modified copy that other people use over a network must offer them its source (section 13 of the licence). The font (Be Vietnam Pro, in `wwwroot/fonts/`) is under the SIL Open Font License 1.1, and the stickers (still images from Google's Noto Emoji, its `2D/svg` folder, in `wwwroot/stickers/`) under the Apache License 2.0, except the flags, which are in the public domain; the licence text sits beside each. The HEIC decoder (`heic-worker.js`, built from [libheif-js](https://github.com/catdad-experiments/libheif-js): libheif and libde265) is under the GNU Lesser General Public License, version 3; a running Gom serves its licence and where its source is at `/licenses/libheif.txt`. The list of refused passwords (`src/Gom.Web/Auth/common-passwords.txt`) is built from [SecLists](https://github.com/danielmiessler/SecLists), under the MIT License.
