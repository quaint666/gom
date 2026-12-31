# What to try by hand

Things the tests cannot show. Write down what fails, with the time, the device and the browser; each bug goes into the next patch release.
The Android parts need the app updated from Google Play first, and the invite link needs the production server's two `AppLinks__` settings
(`docs/configuration.md`).

## New in 4.1.0

1. **Linking, the computer showing the code:** Settings › Encryption › "Hiện mã", scanned by a phone's browser and by the
   Android app (done once on staging with the app, 2026-12-31). Also with a tablet that has a mouse, which may be taken for a
   computer and offered no scan.
2. **Linking, the other way round:** a phone with the keys scanning a new phone's code.
3. **An encrypted start** on a device that already has its keys: the chats come at once. After replacing the keys on another
   device, the old one shows the key screen instead.
4. **iPhone:** scanning a computer's code in Safari.

## Still open from 3.4.0

1. **Server away.** Stop the app (or the tunnel) for a minute with a page open: one bar says so with "Thử lại", and a page loaded fresh shows the
   "no connection" screen, which tries again by itself and returns to Gom within about a minute of it coming back. Do it in a browser, the
   Android app and the Linux app. A first visit in a browser that has never loaded Gom shows Cloudflare's page: expected.
2. **Device offline.** Turn the network off: the screen says it is your network, and in the web a message you send waits and goes once (also
   after you close the tab and open it again).
3. **Invite link in the Android app.** Tap an invite link (`https://<your server>/join/#…`) in a chat app: it should open Gom, not a chooser. If it opens the
   browser, check Settings › Apps › Gom › Open by default, and the server's `/.well-known/assetlinks.json`.
4. **The Linux app.** Install the deb or rpm from the release; paste an invite on the first screen (it should land on the join page); a call to a
   hidden window shows an alert with Answer and Decline; the tray has Mute and Hang up; a key bound to `gom-desktop --toggle-mute` mutes.
   Try it on Plasma and on Ubuntu 26.04's desktop, which nobody has yet.
5. **Language at the foot** of sign-in, sign-up and an invite: the choice sticks, and the page loads again in it.
6. **A shared screen on a computer** fills the call window and its name and buttons fade; on a phone nothing moved.
7. **Safari and Firefox:** sign in, send, call, and the "no connection" screen (stop the server).

## Still open from 3.3.2

## With a friend

1. **Sharing a Meet (the sound that stopped after about 30 minutes).** The friend shares the Meet tab with their Gom microphone muted,
   for more than 40 minutes. Before the call, they open `chrome://webrtc-internals` in another tab. If the sound drops:
   - note the time, and whether Gom shows them "The computer's sound stopped";
   - take a screenshot of the outgoing audio level on that page;
   - see whether stopping the share and sharing again brings the sound back.
2. **Music or a film tab.** It should sound fuller than before, with no echo of your own voice.
3. **Network switch.** During a call, one of you moves from Wi-Fi to mobile data. "Reconnecting" should clear and the sound should
   return. Do it once each way, best with whoever **started** the call switching.
4. **Video call, screen left alone.** It stays on. In a voice call it still sleeps.
5. **A phone's screen shared with sound,** switching headphones or Bluetooth on and off. The sound should keep coming.

## On your own

- **Your message, "Gỡ":** both choices do what they say.
- **Friend request:** the worded buttons work, and the card lines up.
- **Chat list:** an unsent draft shows "Nháp: …"; "Chưa đọc" filters; the ⋮ menu is grouped.
- **Sticker as a reply:** it sits on your side.
- **Voice message:** the speed button goes 1×, 1.5×, 2×.
- **Long chat:** the date stays at the top while you scroll.
- **Picture:** a double tap zooms in and back.
- **Computer:** Esc cancels a reply, and ↑ in an empty box edits your last message.
