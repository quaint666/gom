# Configuration

Every value that depends on the environment comes from configuration, never from code: environment variables (a nested name is written with two underscores, `Uploads__Path`) or `appsettings`. The defaults sit in the `*Options` classes, `ServerLimits` and `appsettings.json`; the limits a page needs reach it through `data-limits`, never as a copy. What the app needs from the server around it is in `operations.md`; the Android build's own settings are in `android.md`.

## First start

Two settings are needed to run at all: `ConnectionStrings__Default` (PostgreSQL 19) and `TwoStep__EncryptionKey` (below). A third is needed for anyone to do anything: `Auth__AllowedOrigins__0` (then `__1` and so on), each address people open Gom at, exactly as the browser writes it (`https://gom.example`, no path). Every request that changes something, and the socket, must come from one of them; with none, or a wrong one, signing in answers 403 `bad_origin`. The session cookie is `Secure`, so serve Gom over HTTPS (on your own machine Chrome and Firefox also take it from `http://127.0.0.1`).

The first start needs an owner account: set `Owner__GomId` and `Owner__Password` (15 characters or more) once, on an empty database, then remove the password from the configuration. Apply the database migrations first (`dotnet dotnet-ef database update --project src/Gom.Web`); the app does not do it for you.

## Metrics

Off unless `Metrics__Port` names a port. Then the app also listens there and answers `GET /metrics` in Prometheus' text format; that port serves nothing else, and the site's own port never serves it. There is no password: publish it only where the collector is (the loopback of the machine it runs on). The `Host` a scrape sends must be one `AllowedHosts` names. Counted: requests by declared route, status and duration; connections; memory and the runtime; database connections and query times; and Gom's own `gom.*` numbers (open and server-closed sockets, notifications dropped or refused, password checks and pictures turned away as busy). No label holds a person, a conversation or a visitor's address. The Prometheus exporter is a beta package, pinned.

## Uploads

`Uploads__Path` is required: the folder where pictures and files are kept. The app does not start without it. On Linux the picture library needs `fontconfig` installed (`apk add fontconfig` on Alpine, `libfontconfig1` on Debian and Ubuntu; Fedora has it).

A JPEG, PNG or WebP is made upright, scaled down (longer side at most 1600 px, plus a 400 px small version) and stored as WebP, so nothing of the original metadata (location, camera, time) is kept. A moving picture (a GIF, or a WebP with frames) is kept as it was sent, after every frame is checked once, with its still first frame as the small version; it plays in the chat with a pause button. An MP4 video (the page converts one before sending, where the device can: 720p, at a bitrate chosen from its length so it fits `MaxVideoBytes`, or 480p for a longer one) is written to disk as it arrives, kept as sent, and played in the chat with a still picture from the sender. Anything else is a file: stored as it is and only ever served as a download, with a warning on app files such as `.apk`. The limits are settings under `Uploads__` and can change without a new build: `MaxImageBytes` (10 MB), `MaxFileBytes` (25 MB), `MaxAnimatedBytes` (8 MB), `MaxAnimatedAvatarBytes` (5 MB, a moving profile or group picture; a cover cannot move and takes `MaxImageBytes`), `MaxVideoBytes` (45 MB), `MaxPosterBytes` (1 MB), `MaxFrames` (1,000), `MaxAnimatedPixels`, `MaxPerMessage` (50), `MaxPixels`, `DailyBytes` (500 MB a person in any 24 hours), the memory for pictures and how many are made at once (`ImageSlots`, 1: a large progressive photo needs a couple of hundred megabytes by itself), and the pace of uploads per person. An upload that is not put in a message within `PendingHours` (24) is deleted. Sticker pictures count toward the pace and `DailyBytes`. Location is taken out of an MP4 video on the server.

A profile or group picture is cut to the square the person chose and kept as a 256 px WebP with a larger one beside it (at most 1080 px, never enlarged). A moving one is kept as sent, uncut, with a still square of its first frame; it may be `MaxAnimatedAvatarBytes`, and a still one `MaxImageBytes`. A cover is a still picture cut to 8:3 and kept at most 1600×600; a moving one is refused. A picture set on 1.8.1 or earlier has only the 256 px square until it is set again.

## Sessions and proxies

A session lasts `Auth__SessionDays` (30) after its last use (use is written at most hourly); `Auth__SessionMaxDays` (0, no limit) also ends it that long after sign-in. Ended sessions and used links are deleted `Auth__KeepEndedDays` (30) after they are over. Behind proxies, set `ForwardedHeaders__Hops` to their number (`docs/operations.md`): without it everyone shares the proxy's address for the sign-in limits.

## Sound files, voice messages, disappearing messages and sticker packs

Sound files play in the message when the server finds them to be sound from their first bytes (MP3, AAC, OGG, WAV, FLAC, or an MP4 with only sound); anything sent before 1.2.0 stays a download. Voice messages are recorded in the browser and sent as WAV (one channel, 16 kHz, about 1.9 MB a minute, at most 5 minutes), so `Uploads__MaxFileBytes` must stay above 10 MB for them. Disappearing messages are deleted by the server every 30 seconds once due, with what they carried. In a sticker pack, which anyone can make, a picture is at most 5 MB and a pack holds 100.

## Notifications

Notifications need a key pair: `dotnet run --project src/Gom.Web -- --vapid-keys` prints `Push__PublicKey` and `Push__PrivateKey` (in the image: `dotnet Gom.Web.dll --vapid-keys`); also set `Push__Subject` to a `mailto:` or `https:` address the push services may contact. Without both keys push is off and Settings shows no switch. The private key is a secret, and changing the pair ends every device's notifications (each turns them on again). A device may only register an address at a known push service (Google, including its staging service that Chromium builds use, Mozilla, Apple, Microsoft; `Push__Hosts`), since the server sends to that address. A notification says who wrote and where, and by default the first 100 characters of the message (a sticker, pictures, videos or files: what kind, "Đã gửi 2 ảnh"); each device can choose less in Settings. A message taken back replaces its notification on the devices that showed its words. A member named in a group message (`@name`) is told even if they muted the chat, in words that say so, unless they blocked the writer; `@all` is worded for everyone but never rings through a mute. A browser needs a push service of its own: Chrome, Edge, Firefox and Safari have one, but some Chromium-based browsers removed it (Helium and ungoogled-chromium have none), and there Settings says so instead of a switch that never finishes. `Push__HoldSeconds` (5) is how long a message notification waits for someone who has Gom open somewhere; 0 sends at once.

## The site, the privacy page and the contact form

Settings, the privacy page and the welcome page link to where the code and bug reports are: `Site__SourceUrl`, this repository by default; only an https address is shown, and an empty one hides the link. A copy you change and run for other people must offer them its source (the licence's section 13): keep `Site__SourceUrl` set to where your changed code is. The privacy policy (`/privacy`, which Google Play asks for) names who runs this Gom: set `Site__Operator` to that name. Without it the page says "the person who runs this site"; the terms page (`/terms`) names the same. If a service in front of your server can read the traffic (a proxy or CDN that ends the TLS), name it in `Site__Proxy`, and set `Site__BackupKeepDays` to the most days deleted data stays in your backups; the policy says each only when set. Its contact form keeps each message `Contact__KeepDays` days (180 by default; the page says the number) and takes at most `Contact__DailyMax` messages a day from everyone together (50); the owner reads them in Settings and is told by a notification. A report to the owner is deleted when closed, or after `Reports__KeepDays` days (180), as is the record of removals; one person may send `Reports__PerDay` (10) in 24 hours. The owner is not notified of a report: the count is under Settings.

## Encryption

`Encryption__Enabled` (`false`) turns end-to-end encryption on (`docs/encryption.md`). It is one-way once an encrypted message is stored; read `docs/operations.md`, "Switching end-to-end encryption on", first. Off, the key addresses answer 404 and pages show nothing of it.

## Voice calls

A person can be called (`docs/voice-calls.md`) while one of their pages that takes calls is open (each browser can say it does not, in Settings › Thông báo; a phone's browser does not by default when its person has the app taking calls), or while they have the Android app signed in and woken (below). `Calls__RingSeconds` (45) is how long a call rings, `Calls__AliveSeconds` (30) how often a phone in a call says it is still there, `Calls__SilentSeconds` (90) how long a silent side is waited for, and `Calls__CallBurst` (3) and `Calls__SecondsBetweenCalls` (20) how fast one person may start calls.

A call's relay is Cloudflare Realtime TURN: set `Turn__KeyId` and `Turn__ApiToken` to a TURN key's ID and secret (both or neither; with only one the app refuses to start). Without them a phone gets a direct connection only, which fails between some networks; it is still given a STUN server's address to learn its own, Cloudflare's unless `Turn__Stun` names another (that address is also used when Cloudflare gives no login). `Turn__LoginHours` (3) is how long a relay login lasts before a long call asks for a fresh one.

## Opening invite links in the Android app

Set `AppLinks__AndroidPackage` to the application id of the Android build that goes with this server (`io.github.quaint666.gom`, with `.staging` for the staging build) and `AppLinks__AndroidFingerprints__0` (and `__1`, …) to the SHA-256 fingerprint(s) of the key that signs it, as Play Console shows them: for installs from Google Play, the *app signing key* (Protected with Play, Play app signing); add the upload key's fingerprint for a build installed from outside Play, and the debug key's for a test build. Each is 32 pairs of hex digits with colons; an unusable value stops the app at start, and the server then answers `/.well-known/assetlinks.json` (public, plain JSON, no redirect). Without them that address is a 404 and an invite link opens in the browser. The update screen an old web-view app shows links to the Google Play page of `AppLinks__AndroidPackage`; with none set it has no such button. The fingerprints are public, but they are settings like every other per-server value, never in the repository.

## Waking the Android app

The Android app is woken through Firebase Cloud Messaging: set `Fcm__ServiceAccount` to a Firebase service account's JSON key file, base64-encoded (`base64 -w0 key.json`); an unreadable value stops the app at start. Without it no app is woken, and nobody can be called (a call needs the person called to have the app signed in).

## Too many wrong passwords

After 30 wrong tries in a row from devices that never signed in to an account, the password is refused from new devices. The person opens it again in Settings, with their password, on a device that is signed in, or with a reset link from the owner. An owner with neither runs the app once with `--sign-in-reopen <gomId>` (in the container: `dotnet Gom.Web.dll --sign-in-reopen <gomId>`, with the same configuration); it prints what it did, signs that account out everywhere and stops.

## The owner forgot the password

Run the app once with `--owner-reset-link` (in the container: `dotnet Gom.Web.dll --owner-reset-link`, with the same configuration). It prints a path like `/reset/#…` to open after your Gom's address, and stops. The link works once, for `Auth__OwnerResetMinutes` (30), and is for the owner's account only; older reset links of the owner stop working. Two-step sign-in stays on, so it also takes a code (lost too: `--two-step-off`, below). It is printed, not logged: clear your terminal or job log if others can read it. The owner's signed-in devices show a notice that a link was made.

## Two-step sign-in

Two-step sign-in is each person's choice (Settings › Account). Each person's key is kept sealed (AES-256-GCM) under `TwoStep__EncryptionKey`, which is required in every environment: 32 random bytes, base64 (`openssl rand -base64 32`). The app does not start without it, or with a key that does not open the keys already stored (that would lock out everyone who has two-step on). It is a secret, kept where the other secrets are; to change it, see below. A database copy alone shows no codes; someone with the database and this key both can. Keys stored raw by 1.7 are sealed at the first start of 1.8. Each person also has one backup code, shown when they turn two-step on and replaced each time it is used. Without the phone and that code, a member gets a password reset link from the owner with "also turn off two-step" ticked. The owner's own actions are refused until the owner has two-step on. The owner who loses theirs runs the app once with `--two-step-off <gomId>` (in the container: `dotnet Gom.Web.dll --two-step-off <gomId>`, with the same configuration); it prints what it did and stops.

**Changing `TwoStep__EncryptionKey`.** Set the new one there and the one in use as `TwoStep__PreviousEncryptionKey`, then start the app: each stored key is sealed again under the new one (the log says how many). Once it has started, take `TwoStep__PreviousEncryptionKey` out. Nobody signs in again or adds Gom to their phone again. A version from before this setting, started afterwards, needs the new key as `TwoStep__EncryptionKey`. Losing both means each person with two-step on is reset and turns it on again.

## Keys and secrets

Every secret Gom uses, and what replacing one does. None is in the repository.

| Secret | Where it is | Replacing it |
|---|---|---|
| Two-step key, `TwoStep__EncryptionKey` | server settings | As above. |
| Database password, in `ConnectionStrings__Default` | server settings | Change it in PostgreSQL and in the setting, then restart. |
| `Owner__Password` | server settings, first start only | Take it out after the first start; the owner changes the password in Settings. |
| Push key pair, `Push__PrivateKey` (with `Push__PublicKey`) | server settings | Make a new pair and restart. Every browser's notifications end until turned on again. |
| Firebase service account, `Fcm__ServiceAccount` | server settings | Make a new key for the account in Google Cloud, set it, restart, then delete the old one. |
| Relay token, `Turn__ApiToken` (with `Turn__KeyId`) | server settings | Make a new TURN key in Cloudflare, set both, restart, then delete the old one. |
| Android upload key and the Play publisher's key | the machine that builds the app (`android.md`) | The upload key is reset through Play Console; the publisher's key is remade in Google Cloud. |
| Linux repository signing key, `GOM_REPO_SIGNING_KEY` | a GitHub environment secret (`desktop.md`) | A new one means everyone adds the new public key. |

Sign-in tokens, link secrets and backup codes are not here: they are random per person, and only their hashes are kept. A proxy's TLS certificate and whatever guards the backups belong to the server around Gom.
