# The Linux desktop app

`desktop/` is Gom for a Linux desktop: Gom's pages in an Electron window of their own, with a tray icon and desktop notifications. It is
not a second client: the pages are the web's own, but the app **carries them itself** ("The app's own pages" below), so a new version of
the web reaches it with the next update of the app, not at once.

## Getting it

- **From the package source (Debian, Ubuntu, Fedora, Arch; with updates).** The install page, `https://<owner>.github.io/<repository>/` (for this project <https://quaint666.github.io/gom/>), gives one line that does it (`install.sh`) and the few commands it stands for: the key into `/etc/apt/keyrings/` and `gom.sources` into `/etc/apt/sources.list.d/`, or `gom.repo` into `/etc/yum.repos.d/`, then `apt install gom-desktop` or `dnf install gom-desktop`; on Arch the key into `pacman-key` and a `[gom]` section into `/etc/pacman.conf`, then `pacman -Syu gom-desktop-bin`. Updates then come with the system's: `apt update && apt full-upgrade`, `dnf upgrade --refresh`, `pacman -Syu`. How it is made and checked: "Updates through the system (apt, dnf, pacman)". An older version still in the apt or dnf source (the newest three; Arch has only the newest) installs with `sudo apt install gom-desktop=VERSION` or `sudo dnf install gom-desktop-VERSION`.
- **From a release (Debian, Ubuntu, Fedora; no updates).** Each release on GitHub carries the deb, the rpm and `SHA256SUMS` (the release job attaches them
  once the packages have installed in clean systems). Download the file and install it: `sudo apt install ./gom-desktop_*.deb`, or
  `sudo dnf install ./gom-desktop-*.rpm`. Nothing updates a file installed this way: a newer release is downloaded and installed over the old one the same way, or the package source above is added once. Settings tells the person when the server's release is newer than the app (see "A newer app").
  Gom's setup guide has these steps, with a button to the install page, first on a Linux computer, and the welcome page offers the same link
  there; both build the address from `Site:SourceUrl` (`Scripts/pkgsite.ts`; a source that is not on GitHub gets its `/releases/latest` page instead).
- **Build it yourself.** `git clone` the repository, then in `desktop/`: `npm ci --prefix ../src/Gom.Web`, `npm ci` and `npm run package` write the deb and the rpm into
  `release/` (the rpm tools are needed: `rpm` on Debian and Ubuntu); install them as above. the same two `npm ci`, then `npm run build && npx electron .`, runs it
  from the source without installing. On Arch, `aur/` holds the package definition: `makepkg -si` there builds it from a release's deb.

## Running it

    npm ci --prefix src/Gom.Web && cd desktop && npm ci && npm run build && npx electron .

The first run shows a screen for the server's address (https; http only for this computer), and keeps it in `config.json` in the
user's config folder (`~/.config/Gom/`). Nothing is built in. For a run that must not touch the file: `GOM_SERVER`
wins over it and is never written. A sign-in or challenge page in front of the server (the Android app's `alsoAllow`) is **not
supported**: the app never loads a page from the network, so such a gate cannot show.
`GOM_LANGUAGE` (`vi` or `en`) overrides the computer's language, and `GOM_DEVTOOLS=1` puts the developer tools in the View menu.
"Change server" is in the tray menu and the window's menu. Someone who installs the app after being sent an invite can paste the invite's link there: only the server is kept, and the first load goes to that invite's page (`/join/` and a 43-character token, nothing else of a pasted path), after which a reload goes to the server's start page again.

## The app's own pages

So that a server (or a proxy in front of it) that has been taken over cannot change the code that holds a person's keys, the app
answers the server origin's pages, scripts, styles, fonts and pictures from its own copy (built into the package by `web.mjs`). The
address stays the server's `https` origin, so cookies, the `Origin` header, the socket and stored keys are as before.

```mermaid
flowchart TB
    req["A request from the window<br/>to the server's origin"] --> api{"Path under /api/?"}
    api -->|"yes, as a script or style"| no["Blocked"]
    api -->|"yes"| net["Sent to the server; the answer is made inert:<br/>no redirect, never a page"]
    api -->|"no"| get{"GET or HEAD?"}
    get -->|"no"| no
    get -->|"yes"| file{"A file in the bundle?"}
    file -->|"yes"| own["Answered from the app, with the app's policy"]
    file -->|"no"| doc{"A page address the app knows?"}
    doc -->|"yes"| shell["The bundled shell, filled from /api/client"]
    doc -->|"no"| nf["404, the server is not asked"]
```

The second lock is separate: any page, script or style from that origin which does not carry the mark the app puts on its own answers
is cancelled.

- **What reaches the server:** `/api/` and the socket, nothing else. Another address is answered "not found" by the app without asking.
  An `/api` answer can never be shown as a page or follow a redirect, whatever it says about itself.
  So the server answers this app a moving profile picture at once, where it sends a browser on to the large one.
- **How** (`src/intercept.ts`, rules in `src/bundle.ts`): every request of the window is paused through the DevTools protocol's `Fetch`
  domain and answered or let through; apart from that, no page, script or style from the origin is accepted unless the app made it,
  so if the first ever stops, a load fails instead of running the server's. `protocol.handle('https')` was tried and loses `Origin`,
  cookies and upload progress. A page whose process died is loaded again in a new window.
- **The server's facts.** Each page's shell is filled from `GET /api/client` (limits, operator, source address, release). Encryption is
  on in the app whatever the server says, so a server with encryption off cannot be used by it; the terms' version is that of the words
  bundled. The answer is kept (`server-facts.json`, for that server only), and the first page of a start is drawn from it without
  waiting; the server is asked alongside, and one that does not answer brings up the "cannot connect" page once that page has loaded.
  So a setting changed on the server reaches the first page one start late.
- **An install from before** had the server's service worker: the app removes it and its cached files at start and keeps cookies, stored
  data and keys.
- **Old apps.** An app keeps working until the server raises its lowest Linux release (`AppReleases.LowestLinuxServed`); it then shows
  "update Gom". It names its release in `Gom-Linux-Version`. Updates come only through the system's packages: the app never updates
  itself. A change of the terms' words also asks an older app to be updated by whoever has not yet accepted them.
- **Run the hostile test again with every Electron release** (`tests/hostile.test.ts`): the behaviour is Chromium's, not a promise.

## What it does

- **Window.** Closing it (the button, Alt+F4) hides it to the tray or quits, as the person chose. The first time it asks, and says what
  each answer means (GNOME shows tray icons only with the AppIndicator extension); Escape quits that once and asks again. The choice is
  in Gom's Settings, the tray menu and the window's menu. Minimising is only minimising.
- **Notifications.** There is no push service in a desktop window, so the page, which holds the live connection, tells the app to show
  a notification (`Scripts/desktop.ts`, the `gomDesktop` object). The page decides which: a new message from someone else, not being
  read, in a conversation that is not muted, or naming the person through the mute. It also announces what a browser gets by push: a
  new sign-in, a change to the account and a new friend request, while the window is not in front; for the owner, also a
  request to join and a contact message, without their words. A disappearing message's notification is not taken down when its time runs out. What it says (words, name, nothing), and whether there are any, is the person's choice on
  that computer. One notification per conversation; the unread count is in the tray's tooltip and the window's title. Once the app is
  quit there is nothing to announce; what came while the connection was down is announced when it returns.
- **A call that rings, and Mute and Hang up.** The page tells the app how the call stands (`{t:'call', s, name, video, muted}`, each time
  it changes: ringing for you, on, over). While one rings and the window is not in front, the app shows a notification that stays until
  the call is answered, declined or over (critical, never timing out, silent because the page rings by itself) with Answer and Decline;
  the buttons ask the page to do what its own do (`{t:'call', do}`), Answer brings the window forward, and so does a click on the alert.
  It follows the notifications choice and the level (at "nothing" it says "Incoming call" with no name; a locked screen cannot be told on Linux, so at the other levels the name is shown), and there is none when the
  window is already in front. While a call is on, the tray menu has Mute (a checkbox that follows the page) and Hang up. A key bound to `gom-desktop --toggle-mute` (set in the desktop's own keyboard settings; the app has no global shortcut of its own, since Wayland has no portable way to grab one) mutes or unmutes the call: the running app takes the second start's word, presses the page's Mute, shows no window, and the second start ends. With no call on, or no Gom running, it does nothing (`src/command.ts`). Seen working on
  GNOME 46 (Wayland): the alert stays on screen, its buttons deliver, a click brings a hidden or hidden-behind window forward, and the
  ring plays from a window closed to the tray. A desktop whose notification area does not advertise `actions` shows the alert without
  buttons (a click still raises the window), and Wayland may only flash an icon instead of raising (`src/callalert.ts`).
- **Calls and sharing.** Calls are the page's own, over WebRTC in the window. Electron has no picker for sharing the screen, so the app
  has its own. On X11 a small window lists the screens and windows with a picture of each, and the one clicked is shared; Cancel, Escape
  or closing it shares nothing, which the page takes as "not sharing". On Wayland there is no list to show: the system's own dialog
  chooses, and the one source it returns is used (`src/screen.ts`). Only the server's own page is answered, for video only and one
  request at a time. Sound is shared from one app, chosen after the screen
  (`src/sharesound.ts`, `src/soundrig.ts`): Electron's own answer (`loopback`) gives a silent track on Linux and Chromium hides monitor
  inputs **[verified]**, so the app makes a PipeWire null sink and a microphone from its monitor, links the chosen app's output to the
  sink with `pw-link` (beside its link to the speakers, so the person still hears it), and tells the page the microphone's label; the page
  opens it and adds its track to the share (`Scripts/desktopsound.ts`). The friend hears that app and nothing else, so not their own voice
  from the call. Gom itself is left out of the list, a new stream of the chosen app is linked within a second, and everything made is
  removed when the share ends, the page reloads or the app quits. It needs `pactl`, `pw-dump` and `pw-link` (PipeWire's tools); without
  them, or when no app is playing, or for a page that speaks protocol 1, nothing is asked and the share has no sound, as before. The
  packages do not depend on those tools.

## Starting at sign-in, and the log

- **A newer app.** Settings (the row under "Reload Gom") tells the person when the server's release is newer than the app's (`hello`'s `app`, compared as plain `MAJOR.MINOR.PATCH`; anything else says nothing) and links to the install page (`Scripts/pkgsite.ts`), which says how to update. The app updates itself nowhere and shows no tray item or dialog for it; there is no "not now" (the row is a quiet line the person can ignore). The server's release stands for the newest one, which holds while a release is deployed with its tag.
- **Start at login** is a choice (off by default) in Gom's Settings, the tray menu and the Gom menu. On: the app writes the standard
  autostart entry (`~/.config/autostart/gom-desktop.desktop`, or under `XDG_CONFIG_HOME`; GNOME, KDE, Xfce and the like read it) that
  starts the installed program, and with `--hidden` when closing the window goes to the tray, so it opens to the tray with no window;
  when closing quits, the window opens as usual (a hidden window with no tray icon would be lost). Off: the entry is removed. A file
  with the same name that Gom did not write (it has no `X-Gom-Autostart` line) is never replaced or removed. The entry follows the
  program if it is moved or updated, each time the app starts. A run from source (`npm start`) does nothing here, since it would
  start Electron bare. (`src/autostart.ts`; an older app does not report the choice, and Settings then does not show it.)
- **The log.** The app writes `gom.log` (its version, Electron's, the session type, a page process that ended and why, a page that
  did not load and its error code, a settings file that could not be saved) in the app's logs folder (`~/.config/Gom/logs`). No message
  words, names, conversation ids or addresses go in; the file is moved aside at 1 MB, keeping one old copy (`src/log.ts`). Chromium's own
  log is not written, since its lines carry the server's address and conversation ids; a `chromium.log` left by an older version is
  removed at start. **Report a problem…** (tray and Gom menu) says what the log holds, and offers the log folder and the project's issue
  page; the app sends nothing by itself.

- **Screen awake in a call.** The page asks for a wake lock while a call has something to look at (`calls/awake.ts`). The app used to
  refuse it, so the screen could sleep in a call; `screen-wake-lock` is now one of the few permissions given to the server's own page
  (`src/guard.ts`), and GNOME's session manager lists an inhibitor ("Blink Wake Lock") from Gom while it is held **[verified]**.

## When something fails

Tried on the Wayland test VMs (Ubuntu 24.04 and 26.04) by killing, starving and breaking parts on purpose (2026-12-16) **[verified]**; the fixes are
in `src/recovery.ts`, `src/offline.ts`, `src/store.ts` and `src/soundrig.ts`.

- **The page's process dies** (the system's memory killer, a crash): the window used to stay blank for good, and a page that holds the
  live connection while hidden in the tray would have stopped announcing messages without a sign. The window now loads the page again
  after 1 s, then 5, 15 and 60 s if it keeps dying; a page that stays up for a minute starts the waits over.
- **The server cannot be reached** (down when the app starts, a wrong address, a TLS error): the window used to stay blank and never
  came back. It now shows the app's own page (`src/offline.ts`), the same as the web page's (`wwwroot/offline.html`): two cases, "No
  connection" when the computer says it is offline (`navigator.onLine` in the page, so it follows the network coming and going) and "Gom is
  taking a short rest" otherwise; the server's address; a "Try again" button; the wait counting down; and "Change server…". It asks again
  after 1 s, then 5, 15 and every 60 s, and at once when the network returns or the button is pressed. It follows the system's light or dark
  and speaks the computer's language (the app has no language setting of its own, so there is no button for the other one). It does not
  tell a down server from a wrong address.
- **The server answers, but says it is away** (Cloudflare's 530 with its tunnel down, 502 with the app down, 503, 504): the page loads
  fine, so nothing failed. `did-frame-navigate` gives the status (`did-fail-load` does not fire), and `recovery.answered` treats those four
  as a failure: the proxy's page is replaced by the app's, and it does not count as loaded (so the waits keep growing). The page's script runs
  under a policy that names it by its hash, and its two buttons reach the app through `gomOffline`, which the shell answers only from
  that page's own address in the main frame.
- **A window closed to the tray keeps its timers** (answered on Ubuntu 24.04 and 26.04, GNOME, by really closing the window): the window is
  created with `backgroundThrottling: false`, so the page reports itself visible (`document.hidden` is false) and its timers are not
  slowed; with the setting on, the same page reported hidden and its 200 ms timer slipped to 1 s. A 7-minute hidden run had no gap
  over 201 ms, and after a frozen, dead-link resume the page's watchdog saw the silence on its first tick, 0.03 s after the thaw, so a
  reconnect after the computer wakes is not delayed by the window being hidden.
- **The settings file cannot be written** (a full or read-only disk): the person used to get a raw stack trace ("A JavaScript error
  occurred in the main process"). The choice now holds until the app is closed and is not saved.
- **The app is killed while sharing sound:** the two PipeWire devices it made used to stay, visible in the system's sound settings, until
  the next share with sound. They are removed when the app starts. A hung `pactl` or `pw-dump` holds a share up for 3 s at most (it was 10).
- **Survived without a change:** a damaged settings file (the defaults are used), a second copy started (it shows the first), no session
  bus, a flood of 3,000 notifications from the page (the app stays up at about 250 MB; the desktop shows what it is given), and the GPU,
  network and audio helper processes being killed one by one.
- **Not fixed:** a page stuck in a loop stays stuck (View, Reload works). On Ubuntu a SIGTERM to every process of the app at once,
  which is what ending a session does, can leave a crash report: Chromium's main process stops with "GPU process isn't usable. Goodbye."
  when its helpers die before it can quit. It is Chromium's own, not Ubuntu's (it was reproduced on Fedora too, and other Electron apps
  report it), and Quit from the tray is clean. A SIGTERM handler in the app did not help (the abort came in 5 of 6 runs with it, 6 of 6 without), nor does the sandbox matter (`--no-sandbox` crashed as often). `--disable-gpu-process-crash-limit` and `--in-process-gpu` each stopped it in 6 of 6 runs,
  and each costs something (see `docs/decisions.md`), so neither is used.

## How it is kept safe

The window is sandboxed, has no Node, and shows only the server's origin, with the app's own pages ("The app's own pages"); other web
and mail links go
to the system's browser, as does a link that asks for a new window (a link to Gom in a message too; the app opens none), and anything else is refused (`src/guard.ts`, compared as parsed, never by how an address starts). The camera,
microphone, notifications, copying and full screen are answered yes only to the server's own pages. Only a page of the server's origin may use
the bridge. What the page sends is read only if complete and of the right kind
(`src/protocol.ts`). A notification's body is escaped and cut (`src/notifytext.ts`): Electron on Linux hands the text to the notification
service as it is, and a service shows bold text and links from it, so a message written as a link would be one.

## Packages

`npm run package` (in `desktop/`) builds the shell and packs a deb and an rpm into `release/` with electron-builder
(`electron-builder.yml`; pinned in `package.json`, as Electron is). Both carry the release number from the repository's `VERSION` file
(`package.mjs` refuses anything but one number), install the program in `/opt/Gom`, put `gom-desktop` on the PATH, and add a launcher
(category Network, InstantMessaging, Chat) and an icon. The installer chooses the sandbox for the system: a setuid `chrome-sandbox`
only where the kernel has no user namespaces, and on Ubuntu 24 and later an AppArmor profile that allows them. The deb is about 97 MB
(288 MB installed, the web pages and their stickers included), the rpm about the same: the deb is compressed at xz level 9 as the rpm is, and only the English and Vietnamese locales of Chromium are kept (`electron-builder.yml`); the program itself, 235 MB before compressing, is Electron's and does not shrink further. The package names the libraries it needs (electron-builder's lists, with the sound library added: a clean install test showed the deb could not start without it).

`.github/workflows/desktop.yml` type-checks and tests the app under a virtual display, builds both packages, and installs each in a clean
Debian 13, Ubuntu 24.04, Ubuntu 26.04, Fedora 44 and Fedora 45 container (`packaging/check.sh`, which runs `packaging/inside.sh`: the version is
`VERSION`'s, no library is missing, the launcher is valid, the real program stays running for 12 seconds on a virtual display, and removing the package leaves nothing; the sandbox is left off there, as a container cannot make its namespaces, so it is tried on a real desktop). A pull request
keeps the packages as run files for a week and publishes nothing. When a release is published (its tag must be `v` plus `VERSION`), the
same packages are built, checked, and attached to it with `SHA256SUMS`: that job alone may write to the repository. `repo.yml` also builds the apt, dnf and pacman repository from the newest three releases' packages ("Updates through the system (apt, dnf, pacman)").

## Updates through the system (apt, dnf, pacman)

`repo/` makes a signed apt, dnf and pacman repository from release packages, served by GitHub Pages at `https://<owner>.github.io/<repository>/`
(`<owner>` and `<repository>` are this repository's; no address is written in the files). A person adds it with the steps on its front page:
for Debian and Ubuntu, save `gom.asc` in `/etc/apt/keyrings/` and `gom.sources` in `/etc/apt/sources.list.d/`, then `apt install gom-desktop`; for
Fedora, save `gom.repo` in `/etc/yum.repos.d/`, then `dnf install gom-desktop`. After that `apt upgrade` and `dnf upgrade` bring each release
(`apt full-upgrade` when a release adds a library; `dnf upgrade --refresh` to look at once, as dnf checks every 6 hours). For Arch, add the key
with `pacman-key`, add a `[gom]` section to `/etc/pacman.conf`, then `pacman -Syu gom-desktop-bin`; `pacman -Syu` brings each release.

- **One line** (`repo/install.sh`, served as `install.sh`): finds `apt`, `dnf` or `pacman` and does those same steps. It asks at the terminal
  before installing (`-y` asks nothing), stops on a system with none of the three, and on Arch updates the whole system too, as Arch does not
  support updating part of one.
- **Arch's package** is not on a release: `repo/arch.sh` builds it from the newest release's deb with `aur/PKGBUILD` (given that release's
  number and checksum) where there is no key, and `repo/arch-sign.sh` signs it and the database. Arch has the newest version only. The
  database files are real files, not the links `repo-add` leaves, which Pages does not serve.

- **What is made** (`repo/make.sh`, in a clean Debian container, the same one locally and in CI): `deb/` with the pool, `dists/stable/main/binary-amd64/Packages`
  and a `Release` signed as `InRelease` and `Release.gpg`; `rpm/x86_64/` with the rpms signed one by one and `repodata/` with `repomd.xml.asc`;
  `gom.asc` (the public key), `gom.sources`, `gom.repo` and `index.html`, with the address filled in. The site holds the newest three releases, which
  is also how long a person can pin an older version (`apt install gom-desktop=VERSION`, `dnf install gom-desktop-VERSION`).
- **The key** is made for this alone (RSA 4096, no passphrase, no expiry set yet) and lives as the secret `GOM_REPO_SIGNING_KEY` of the
  `repo-publish` environment, which asks the owner before `repo.yml` runs; the owner keeps a backup, as GitHub never shows a secret again. The public
  key is on the site. Losing the key means everyone adds a new one; rotating it: `docs/runbook.md`.
- **When:** `repo.yml` runs after the `desktop` workflow has attached a published release's packages, from the newest three releases that carry them,
  each checked against its `SHA256SUMS` (the repository keeps no state; the releases are the store), and by hand (Actions > repo > Run workflow).
- **Tried on every change to `desktop/`** (`desktop.yml`, job `repo`) with a key made for the run: add the repository the way the page says in a clean
  Debian 13, Ubuntu 24.04 and 26.04, Fedora 44 and 45, install a stand-in 0.0.1, upgrade to the built package with the system's update, remove it, and
  check that a tampered, an unsigned and a wrongly keyed copy (`repo/spoil.sh`) are each turned down.
- **What it does not give:** the packages in it are unsigned by the vendor except through the repository's key; no arm64; no old versions beyond the
  newest three; the package does not add the repository by itself, so a person who installed from a downloaded file adds it once.

## The AUR package

`aur/` holds `gom-desktop-bin` for Arch (`PKGBUILD`, `.SRCINFO`): it downloads the release's deb, unpacks it into `/opt/Gom`, puts
`gom-desktop` on the PATH, makes the sandbox helper setuid (as the deb's installer does) and moves Electron's and Chromium's licences to
where Arch keeps them. Its `pkgver` and the deb's checksum are set after a release is published, by `aur/update.sh` (the checksum is read
from the release's `SHA256SUMS`; `aur/srcinfo.sh` writes `.SRCINFO` with Arch's own makepkg, in a container). `aur/check.sh` builds the
package from a deb in a clean Arch container, runs `namcap` (its one complaint, that a program lives in `/opt`, is expected), and installs,
starts and removes it like the other distributions; CI runs it on every change. `.SRCINFO` must match `PKGBUILD`, and the check fails when
it does not. Gom is **not published on the AUR** (H, 2026-12-30): Arch is served by Gom's pacman repository, and `makepkg -si` in `aur/` builds the package from a release. Its `pkgver` is the release the files were last set to, and stays that until `update.sh` is run.

## What it does not do yet

**Sharing the screen on Cinnamon under Wayland (Linux Mint 27) does not work, and nothing in the app can fix it.** On Wayland the app asks the system's `org.freedesktop.portal.ScreenCast` for the screen, and Cinnamon's portal backend (`xdg-desktop-portal-xapp` 1.2.4) does not offer it. Chromium logs `No such interface "org.freedesktop.portal.ScreenCast"`, no dialog comes up, the app answers "nothing", and the page says "No screen was shared" **[verified: Linux Mint 27, Cinnamon, Wayland, 2026-12-22; `busctl --user get-property org.freedesktop.portal.Desktop /org/freedesktop/portal/desktop org.freedesktop.portal.ScreenCast version` fails with the same words]**. Mint has not shipped one: the pull request that adds it to `xdg-desktop-portal-xapp` (#31) was closed unmerged on 2026-10-11, and `linuxmint/wayland` issue #84 is open **[verified: read through `gh api`, 2026-12-22]**. Under an X11 session on the same machine the app's own picker works **[stated: H]**. GNOME and KDE ship a portal backend that has it (GNOME 46 seen working, above). The page's line does not tell the cases apart (a cancelled dialog gives the same answer), so the app says nothing more. Third-party workarounds that point the portal at the GNOME backend are unofficial and untested here.

Sound in a screen share is from one chosen app and needs PipeWire's tools; a stream that starts and stops many times is followed once a second, so its first moments can be missed. No arm64 or AppImage, and the AUR package is written and checked in CI and not published there. No notification while the app is quit. What came while the connection was down is announced when it returns, the newest message of each chat. The app has no language setting of its own: its tray, dialogs and "cannot connect" page follow the computer's language (Vietnamese for a Vietnamese one, else English), while the pages follow Gom's own choice.

Seen on a real desktop (Ubuntu 24.04, GNOME 46, Wayland, in a virtual machine): the sandbox with the installed deb, native Wayland, the portal's screen share and the sound picker, the tray through AppIndicator, a notification with Vietnamese words and a click that reaches the page, the first-close question, the call alert and the tray's Mute and Hang up. Not tried: Plasma, Ubuntu 26.04's desktop, Fedora and Arch as real desktops (CI installs their packages in containers), typing Vietnamese, the keyring.

## Files

`repo/` and `.github/workflows/repo.yml` make the apt, dnf and pacman repository ("Updates through the system").
`src/bundle.ts` and `src/intercept.ts` answer the server's origin from the app's copy of the pages, which `web.mjs` builds;
`src/shell.ts` ties it together (config, window, tray, close, bridge, server screen, recovery); `window.ts`, `permissions.ts`, `tray.ts`,
`menu.ts`, `notify.ts`, `setup.ts`, `picker.ts` and `sources.ts` are Electron's parts; `sharesound.ts`, `soundrig.ts` and `sound.ts` offer one app's sound with a shared screen (`soundrig.ts` runs `pactl`, `pw-dump` and `pw-link`); `package.mjs`, `electron-builder.yml`, `packaging/` and `aur/` make and check the packages; `address.ts`, `autostart.ts`, `command.ts`, `config.ts`, `guard.ts`, `log.ts`, `offline.ts`, `protocol.ts`, `bridge.ts`,
`callalert.ts`, `notes.ts`, `notifytext.ts`, `recovery.ts`, `report.ts`, `screen.ts`, `store.ts` and `strings.ts` need no window and are tested alone (`npm test`). `tests/launch.test.ts` and `tests/hostile.test.ts` start the
real app under a virtual display (`xvfb-run`) against a stand-in server, with a stand-in `xdg-open`, and needs a network the first time (Electron
fetches its program then). The launch test also clicks the real picker, through Chromium's debugging port. `build.mjs` bundles the main process and the three preloads.
