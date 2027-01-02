# Running Gom on a server

The image built from the `Dockerfile` holds the site and the migration bundle (`/app/efbundle`, run before each start). What its surroundings need:

- **The proxy should send HSTS**, for example `Strict-Transport-Security: max-age=31536000; includeSubDomains`, so a browser that has been once never asks over plain HTTP. Gom does not send it itself: the proxy is what ends TLS.
- **The database is reached without TLS**, which is right only on a network nothing else is on: the same host or container network, with PostgreSQL publishing no port. Across a network, require TLS in the connection string (`SSL Mode=VerifyFull`).
- **Say how many proxies stand in front.** `ForwardedHeaders__Hops` is the number of proxies (for example 2 for two proxies in a row); the visitor's address, which the sign-in limits key on, is picked out of `X-Forwarded-For` by that count. It is 0 by default, so a header a visitor sends is never believed, and with it set the app must be reachable only through those proxies.
- **A reverse proxy must let a file through.** A file is one request with the file as its body, up to `Uploads__MaxVideoBytes` for a video (45 MB by default) and `Uploads__MaxFileBytes` for anything else (25 MB). A proxy in front has its own limit on a request body, and it answers 413 before the app sees the request when that is smaller. nginx's default is 1 MB (`client_max_body_size`); set it to at least the larger of the two for the upload address (`/api/conversations/{id}/attachments`; a video's still picture, at most `MaxPosterBytes`, goes to `/api/attachments/{id}/poster`). Profile pictures, covers and group pictures go to other addresses, `/api/me/avatar`, `/api/me/cover` and `/api/conversations/{id}/avatar`, each sent as chosen, up to `Uploads__MaxImageBytes` (10 MB): a limit raised for the attachment address alone does not reach them. A sticker goes to `/api/sticker-packs/{id}/stickers`, up to 5 MB, and needs the room too. And remember that a limit set in a `server` or `location` block overrides one set in `http`.
- **Notifications go out to the push services** (`fcm.googleapis.com`, `jmt17.google.com` (Chromium builds and pre-release Chrome), `*.push.services.mozilla.com`, `*.push.apple.com`, `*.notify.windows.com`) over HTTPS: the server must be able to reach them on port 443.
- **A deploy can be rolled back by starting the previous image again.** Migrations are not undone: the previous image runs its own bundle (which changes nothing) and then the site, on the newer database. CI checks this before an image is published, against the version the repository variables `PROD_TAG` (the image tag, 12 characters of the commit) and `PROD_APP_DIGEST` (`sha256:…`) name, so set both after every deploy and after every rollback (`gh variable set PROD_TAG --body …`); left stale, the check passes against a version that no longer runs. It runs a second time with encryption switched on (`.github/upgrade-encryption-test.sh`). One build is excepted: `docs/releases.md`, "cannot be put back".
- **A deploy reaches open pages by itself.** Each page learns the new version when its socket reconnects (or within ten minutes) and reloads when that loses nothing. A change that pages loaded before it cannot work with (an API changed under them) raises `Pages.PageVersion`; older pages are then refused with "update_required" and must reload.
- **The Linux app needs a server with encryption on.** Since 4.0.0 it carries its own pages and has encryption on whatever the server says; a server with encryption off has no key addresses, so nobody gets past its recovery-key step.
- **Gom keeps at most 30 database connections** unless the connection string names its own (`Maximum Pool Size=…`); PostgreSQL's default allows 100. PostgreSQL needs about 260 MB under heavy use: in a test with 10 million messages it was killed for memory at 256 MB and ran clean at 512 MB. A migration that builds or rebuilds an index over every message takes seconds at a family's size, but a database of millions of messages needs `Command Timeout=600` on the migration bundle's connection string for that run.
- **Raise the open-files limit with the socket limit.** Every open connection is a file the process holds, and a container's default limit can be as low as 1,024: past it the app fails to accept connections. The app takes at most `Server__MaxSockets` WebSockets (2,000 by default; a new one past it is answered 503 and the page tries again later) and `Server__MaxConnections` connections in all (4,000), and logs a warning at start when the open-files limit (`ulimit -n`, or `--ulimit nofile=` / `ulimits:` for a container) is below their sum plus 256. Set the limit above that sum; 65,536 covers the defaults many times over (measured: 2,000 open sockets held about 2,300 files). The author's own servers set 65,536 for the app.
- **Back up the database and the uploads folder together.** A message row names its files by id, so a file without its row and a row without its file are both useless. Restoring one without the other leaves broken pictures or files nobody can reach.
- **Restore the database and the uploads folder before starting the app.** It deletes stored files over a day old that no row of the database names, at start and daily. It deletes nothing when they are more than 20 and more than half of all, and logs a warning, but an older database beside newer files would lose the newer ones.
- **Copy the uploads folder as a mirror, so deletions reach the backup.** Gom deletes files when a message is taken back or disappears, a group ends, an account is deleted, a profile picture or cover changes, an upload is never sent, and when the owner trims. The owner's stickers are in the same folder, so a backup needs them too. A copy that only ever adds files keeps all of these for good, and the owner's promise that a trim is gone for good would not hold. Guard the mirror so a missing or empty source folder is never copied over the backup. A trimmed picture or file keeps its row with `removed_at` set and has no file on purpose: a restore check must skip those rows. Database dumps and whole-machine snapshots keep deleted data until they age out; say how long to the people who use Gom.
- **Stopping and being away show as the proxy's statuses.** On a stop the app closes its sockets at once (close code 1012) and then lets requests finish (up to 30 seconds, Kestrel's default); open pages show their "Reconnecting" bar within a second, and the web, the Linux app and the Android app each show their own "no connection" screen when the proxy answers a page with 502, 503, 504 or 530 (a Cloudflare tunnel with the app down says 530, a proxy with no app behind it 502). Keep it so: a proxy that answers an outage with 200 and a page of its own, or a status outside those four, tells the clients nothing, and they show the proxy's page. A first visit with nothing cached always does.

## End-to-end encryption

It is on unless `Encryption__Enabled` is `false` (`docs/encryption.md`). A server that never set it has it on from the first
start of this build, with everything below; set `false` before upgrading if that is not wanted yet. On, it
covers one-to-one chats, and groups with their threads: words, stickers, pictures, videos, voice messages, files and reactions.
The announcement channel and the names of groups, threads and rooms stay readable to the server.

**Before:** deploy a build that has encrypted messages to production, and set `PROD_TAG` and `PROD_APP_DIGEST` to it, so
the version a rollback puts back can read them. Back up the database and the uploads.

**What changes, at once, for everybody:**

- Every one-to-one chat and group takes only what is encrypted, one that has no keys yet too; a group's keys are made by the
  first message sent there from a device with its person's keys. Readable words, stickers, files and reactions are refused there, forwarded ones too, and so
  is every readable edit, of an older message as well.
- Each person is shown the recovery-key screen on opening Chats and cannot get past it until it is done.
- A notification of an encrypted message carries no words from the server: the client opens them itself. The native Android
  app offers Reply on it in a one-to-one chat only, and the web-view app not at all.
- Messages sent before stay as they were, readable by the server.

**It is one-way.** Once an encrypted message is stored, the app does not start with the setting off (the log says "turning
encryption on is one-way"). It looks only at start: if the database cannot be read then, the next start checks. It looks
only at messages: before the first one, or after every encrypted one has been deleted (disappearing messages, the owner's
trim), the app starts with the setting off; the stored keys stay, and one-to-one chats take readable words again.

**The server cannot recover anything.** An encrypted message is opened only by a person's devices and recovery key, never
from the database or a backup of it. Restoring an older database loses the keys and messages stored since.

**Rolling back** keeps the stored keys and messages when the older build has encrypted messages. One from before them:
`docs/releases.md`, "cannot be put back".
