# Gom

A small web chat for family and friends, joined by invite or by asking and being approved by the owner, with message history kept on the server so it is there on every device. On the web, and as an Android app (`android/`). The UI is in Vietnamese, with English as each person's choice; code and docs are in English.

Status: in use by the family, in production and on a staging host; the Android app is on Google Play's internal testing for the family and friends. What each release brought is in `docs/releases.md`; what is not built yet and what comes next is in `docs/next-session.md`.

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
| How it fits together (diagrams), and why | `docs/architecture.md` |
| Every setting, by area | `docs/configuration.md` |
| Running it on a server (proxies, limits, backups) | `docs/operations.md` |
| Building the Android app | `docs/android.md` |
| How voice calls work, and why | `docs/voice-calls.md` |
| The version number, how a release is made, what each brought | `docs/releases.md` |
| What was decided, and why | `docs/decisions.md` |
| What building Gom taught, for the next project | `docs/lessons.md` |
| Where things stand and what comes next | `docs/next-session.md` |
| How testers join | `docs/testers.md` |
| The prompt for a whole-repository review | `docs/repo-review.md` |
| The 3.0.0 look (what it is and why) | `docs/redesign.md` |
| The design rules, and the mockups of the look before 3.0.0 | `design/` |
| How to contribute, and how to report a security hole | `CONTRIBUTING.md`, `SECURITY.md` |

## Licence

Gom is under the GNU Affero General Public License, version 3 or (at your option) any later version (`LICENSE`). A modified copy that other people use over a network must offer them its source (section 13 of the licence). The font (Be Vietnam Pro, in `wwwroot/fonts/`) is under the SIL Open Font License 1.1, and the stickers (still images from Google's Noto Emoji, its `2D/svg` folder, in `wwwroot/stickers/`) under the Apache License 2.0, except the flags, which are in the public domain; the licence text sits beside each.
