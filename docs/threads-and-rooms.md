# Threads and audio rooms (design, agreed in outline with H on 2026-12-16; built by 2026-12-29)

**Why:** Gom becomes a place where family, friends and a few small communities hang out. One Gom, not many servers. Discord is something to
learn from, never to copy. Communities have several conversations at once, and today a group has one.

**Not in this:** polls (agreed earlier, a design of their own), camera video in rooms, big rooms through a media server (dropped, H
2026-12-23), rooms outside a group, per-room or per-thread permissions.

## Threads
1. A group's main chat stays as it is. Threads run beside it. One-to-one chats and the announcement channel have none.
2. Start one from a message's menu ("Trả lời thành chủ đề") or "Chủ đề mới". Its name is typed (1 to 60 characters) and is readable by
   the server, as a group's name is: filled in from the message it would show the server part of an encrypted one (H, 2026-12-28).
3. In the main chat, a line under that message gives the name, the replies and the unread count.
4. A header button (two overlapping bubbles) opens the list: main chat, audio rooms, threads. On a phone it is a sheet; on a computer the
   list is on the right and a thread takes the chat's place, with a back arrow.
5. Every group member can read and write in every thread. A thread follows its group's settings (disappearing messages, look). Someone who
   joins later sees the older threads, and in them only what is said after.
6. A group holds at most 50 open threads (`Chat:MaxOpenThreads`). The group's unread count takes in only the threads you wrote in or are
   named in (H, 2026-12-28).
7. A closed thread is read-only: no words, edits or reactions. A message can still be taken back or removed.

## Audio rooms
1. A group has any number of rooms. Any member makes one; its maker, the leader or a deputy renames or deletes it, only while it is empty.
2. At most 6 people in a room (a server setting). One room at a time. A seventh gets "the room is full".
3. A headphones button in the header and the rows of the list lead in. You see who is inside before joining. Mic on at join; no ringing.
4. The room screen is the 1:1 call screen: minimise arrow, faces (a ring for talking, a crossed mic for muted), Share, Leave, Mute.
   Minimised, it is the call bar with the room's name and one mute button; the whole bar opens the room.
5. Screen sharing as in 1:1: one sharer, a second is refused; the screen as large as the window allows; faces in a small row, column or
   side panel. One upload budget split between viewers, sharpness before frame rate. Computers first, the Android app later.
6. A second device takes over. Alone for 10 minutes, you leave. Removed from the group, you are dropped at once. A leader cannot mute or
   remove others.
7. One line in the main chat ("started talking", later "talked for 42 minutes"), one quiet notification (none for a muted group, no second
   one within 10 minutes). An older app sees the line and is asked to update.
8. People in a room connect to each other directly (as 1:1 calls do, relay as fallback), so members who are not friends see each other's IP
   addresses: accepted. A blocked pair hear each other through the relay; the one who blocked is warned and can mute.
9. Faces fill the space and shrink as the room fills; a room never scrolls. Phone upright: two across (128 px up to four people, about 100 px
   at five or six). Sideways: the buttons move to a column on the right; one row up to four, two rows of three above that. Computer: a
   wider card, three across at five and six. While a screen is shared: upright, two rows of three with names (60 px); sideways, three
   across in the side panel (40 px).

## Approaches: how a thread is stored
- **A. A conversation with a parent group (picked).** Its own `last_seq`, so sending, history, unread, mute, search and delivery
  are the code that exists. Cost: membership must follow the group's, and every place that lists conversations must leave threads out.
- **B. A `thread_id` on messages in the group's own stream.** No new membership. Cost: read positions, unread counts, mute and history
  paging all need a second version.

Rooms are not conversations: a table of rooms, who is in one held by the server (as a 1:1 call's holder is), set-up data in memory.

## Settled (H, 2026-12-16)
- **A 1:1 call to someone in a room** gets "busy" and a missed call.
- **Thread notifications** go only to people who wrote in the thread or are mentioned; others see the unread count. A group's mute covers
  its threads.
- **A thread ends** when its starter, the leader or a deputy closes it: read-only under "Đã đóng", can be reopened, never by itself.
- **Threads are stored** as approach A.

## Encryption
An encrypted group's threads use the group's keys (`docs/encryption.md`, H 2026-12-23). A thread has no keys of its own, so whatever asks
"is this encrypted" or "which keys" of a thread asks its group: the server does, and each client must.

## Build order
1. Threads: server, then pages, then natively in the Android app, which no longer shows the pages (H, 2026-12-26).
2. A throwaway test with 6 devices (before rooms, H 2026-12-28): phone heat and battery, five connections with the screen off, sharing to five viewers.
3. Audio rooms in pages, then natively in the Android app (calls there are Kotlin, so rooms are built twice).
4. Screen sharing in rooms.

**Built (2026-12-29):** threads and rooms on the server, in the pages and in the native app; a screen is shared into a room from
the pages, and the app shows it. The Android app shares its screen into a room too (2026-12-30), not yet tried between real
devices.

**Not verified:** step 2, and sound between real devices in a room. Mockups exist outside the repository, drawn on Gom's stylesheet.
