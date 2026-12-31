# Working on Gom

How to run it on your own computer, what it is built with, and the parts that are other people's.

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

The Android app is built as `docs/android.md` says, the Linux app as `docs/desktop.md` says.

## What it is built with

| Part | What it is built with |
|---|---|
| Server | ASP.NET Core 10 (Kestrel) with raw WebSockets (no SignalR), EF Core 10 and Npgsql on PostgreSQL 19, SkiaSharp for pictures, QRCoder, OpenTelemetry metrics; one Docker image with a separate migration bundle |
| Web | TypeScript with Preact, bundled by esbuild, several pages, one bundle and a few loaded only when needed; a service worker for the "no connection" page, kept files and notifications; mediabunny converts a picked video in the browser; tests with vitest and jsdom, and in Chromium, Firefox and WebKit for what needs a real layout (`npm run test:browser`) |
| Android | Kotlin 2.5 and Jetpack Compose (without Material), end-to-end encryption through OpenMLS in Rust, Firebase Cloud Messaging, Android's call system (Telecom), WebRTC and OkHttp for calls, R8-shrunk release builds, minSdk 31; built by Gradle (AGP 9.5) on a build machine |
| Linux | Electron 45 around the same pages, with a tray, notifications and a screen picker; packaged by electron-builder as a deb and an rpm, with an apt, dnf and pacman repository on GitHub Pages and an AUR package definition |
| Calls and notifications | WebRTC with Cloudflare Realtime TURN, REST for the call steps; Web Push and Firebase Cloud Messaging for notifications (never retried, best effort) |
| Build and checks | GitHub Actions: `tests` (TypeScript check, page tests, `dotnet test` against PostgreSQL 19), `core`, `mls`, `shared` (the app's core, its encryption library and the Kotlin written from the web's sources), `safari`, `images` (an upgrade check against the version in production, and an image scan), `android`, `desktop` (packages installed in clean Debian, Ubuntu, Fedora and Arch containers), `repo` (the apt, dnf and pacman repository), `codeql`; Dependabot weekly |
| Where it runs | A container behind one or more reverse proxies, PostgreSQL 19 and a volume for uploads; everything environment-specific is configuration, and the repository holds none of it |

## Other people's parts

The font (Be Vietnam Pro, in `wwwroot/fonts/`) is under the SIL Open Font License 1.1, and the stickers (still images from Google's Noto Emoji, its `2D/svg` folder, in `wwwroot/stickers/`) under the Apache License 2.0, except the flags, which are in the public domain; the licence text sits beside each. The HEIC decoder (`heic-worker.js`, built from [libheif-js](https://github.com/catdad-experiments/libheif-js): libheif and libde265) is under the GNU Lesser General Public License, version 3; a running Gom serves its licence and where its source is at `/licenses/libheif.txt`. The list of refused passwords (`src/Gom.Web/Auth/common-passwords.txt`) is built from [SecLists](https://github.com/danielmiessler/SecLists), under the MIT License.
