# Configuration

Every value that depends on the environment comes from configuration, never from code: environment variables (a nested name is written with two underscores, `Uploads__Path`) or `appsettings`. The defaults sit in the options classes (`UploadOptions`, `PushOptions`, `CallOptions`, `ChatOptions`, `TurnOptions`, `ServerLimits`); the limits a page needs reach it through `data-limits`, never as a copy. What the app needs from the server around it is in `operations.md`; the Android build's own settings are in `android.md`.

## First start

The first start needs an owner account: set `Owner__GomId` and `Owner__Password` (10 characters or more) once, on an empty database, then remove the password from the configuration. Apply the database migrations first (`dotnet dotnet-ef database update --project src/Gom.Web`); the app does not do it for you.

## Uploads

Uploads need a folder: set `Uploads__Path` to one (without it the upload endpoints answer 503 and the page shows no attach button). On Linux the picture library needs `fontconfig` installed (`apk add fontconfig` on Alpine, `libfontconfig1` on Debian and Ubuntu; Fedora has it).

A JPEG, PNG or WebP is made upright, scaled down (longer side at most 1600 px, plus a 400 px small version) and stored as WebP, so nothing of the original metadata (location, camera, time) is kept. A moving picture (a GIF, or a WebP with frames) is kept as it was sent, after every frame is checked once, with its still first frame as the small version; it plays in the chat with a pause button. An MP4 video (the page converts one before sending, where the device can: 720p, at a bitrate chosen from its length so it fits `MaxVideoBytes`, or 480p for a longer one) is written to disk as it arrives, kept as sent, and played in the chat with a still picture from the sender. Anything else is a file: stored as it is and only ever served as a download, with a warning on app files such as `.apk`. The limits are settings under `Uploads__` and can change without a new build: `MaxImageBytes` (10 MB), `MaxFileBytes` (25 MB), `MaxAnimatedBytes` (8 MB), `MaxVideoBytes` (45 MB), `MaxPosterBytes` (1 MB), `MaxFrames` (1,000), `MaxAnimatedPixels`, `MaxPerMessage` (10), `MaxPixels`, `DailyBytes` (500 MB a person in any 24 hours), the memory and decoding slots, and the pace of uploads per person. An upload that is not put in a message within `PendingHours` (1) is deleted.

## Sound files, voice messages, disappearing messages and sticker packs

Sound files play in the message when the server finds them to be sound from their first bytes (MP3, AAC, OGG, WAV, FLAC, or an MP4 with only sound); anything sent before 1.2.0 stays a download. Voice messages are recorded in the browser and sent as WAV (one channel, 16 kHz, about 1.9 MB a minute, at most 5 minutes), so `Uploads__MaxFileBytes` must stay above 10 MB for them. Disappearing messages are deleted by the server every 30 seconds once due, with what they carried. The owner's sticker packs need uploads on (`Uploads__Path`); a picture is at most 1 MB and a pack holds 100.

## Notifications

Notifications need a key pair: `dotnet run --project src/Gom.Web -- --vapid-keys` prints `Push__PublicKey` and `Push__PrivateKey` (in the image: `dotnet Gom.Web.dll --vapid-keys`); also set `Push__Subject` to a `mailto:` or `https:` address the push services may contact. Without both keys push is off and Settings shows no switch. The private key is a secret, and changing the pair ends every device's notifications (each turns them on again). A device may only register an address at a known push service (Google, including its staging service that Chromium builds use, Mozilla, Apple, Microsoft; `Push__Hosts`), since the server sends to that address. A notification says who wrote and where, and by default the first 100 characters of the message (a sticker, pictures, videos or files: what kind, "Đã gửi 2 ảnh"); each device can choose less in Settings. A message taken back replaces its notification on the devices that showed its words. A member named in a group message (`@name`) is told even if they muted the chat, in words that say so, unless they blocked the writer; `@all` is worded for everyone but never rings through a mute. A browser needs a push service of its own: Chrome, Edge, Firefox and Safari have one, but some Chromium-based browsers removed it (Helium and ungoogled-chromium have none), and there Settings says so instead of a switch that never finishes.

## The site, the privacy page and the contact form

Settings, the privacy page and the welcome page link to where the code and bug reports are: `Site__SourceUrl`, this repository by default; only an https address is shown, and an empty one hides the link. A copy you change and run for other people must offer them its source (the licence's section 13): keep `Site__SourceUrl` set to where your changed code is. The privacy policy (`/privacy`, which Google Play asks for) names who runs this Gom: set `Site__Operator` to that name. Without it the page says "the person who runs this site". Its contact form keeps each message `Contact__KeepDays` days (180 by default; the page says the number) and takes at most `Contact__DailyMax` messages a day from everyone together (50); the owner reads them in Settings and is told by a notification.

## Voice calls

Voice calls (`docs/voice-calls.md`) are off until `Calls__Enabled` is `true`; then `/api/calls` answers and `/api/me` says `calls: true`. A person can be called while one of their pages that takes calls is open (each browser can say it does not, in Settings › Thông báo; a phone's browser does not by default when its person has the app taking calls); `Calls__AppsTakeCalls` (`false`) also counts the Android app, and lets calls wake it, once the app takes calls. `Calls__RingSeconds` (45) is how long a call rings, `Calls__AliveSeconds` (30) how often a phone in a call says it is still there, `Calls__SilentSeconds` (90) how long a silent side is waited for, and `Calls__CallBurst` (3) and `Calls__SecondsBetweenCalls` (20) how fast one person may start calls.

A call's relay is Cloudflare Realtime TURN: set `Turn__KeyId` and `Turn__ApiToken` to a TURN key's ID and secret (both or neither; with only one the app refuses to start). Without them a phone gets a direct connection only, which fails between some networks. `Turn__LoginHours` (3) is how long a relay login lasts before a long call asks for a fresh one.

## Waking the Android app

The Android app is woken through Firebase Cloud Messaging: set `Fcm__ServiceAccount` to a Firebase service account's JSON key file, base64-encoded (`base64 -w0 key.json`); an unreadable value stops the app at start. Without it no app is woken, and nobody can be called (a call needs the person called to have the app signed in).

## Two-step sign-in

Two-step sign-in is each person's choice (Settings › Account). A member who loses the phone with their codes gets a password reset link from the owner, which turns it off. The owner who loses theirs runs the app once with `--two-step-off <gomId>` (in the container: `dotnet Gom.Web.dll --two-step-off <gomId>`, with the same configuration); it prints what it did and stops.
