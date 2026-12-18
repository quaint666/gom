# Threads and audio rooms (design, agreed in outline with H on 2026-12-16; nothing built)

**Why:** Gom becomes a place where family, friends and a few small communities hang out. One Gom, not many servers. Discord is something to
learn from, never to copy. Communities have several conversations at once, and today a group has one.

**Not in this:** polls (agreed earlier, a design of their own), video in small rooms, rooms outside a group, per-room or per-thread permissions.

## Threads
1. A group's main chat stays as it is. Threads run beside it. One-to-one chats and the announcement channel have none.
2. Start one from a message's menu ("Trả lời thành chủ đề") or "Chủ đề mới". The name is filled in from the message and can be changed.
3. In the main chat, a line under that message gives the name, the replies and the unread count.
4. A header button (two overlapping bubbles) opens the list: main chat, audio rooms, threads. On a phone it is a sheet; on a computer the
   list is on the right and a thread takes the chat's place, with a back arrow.
5. Every group member can read and write in every thread. A thread follows its group's settings (disappearing messages, look).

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
10. Later, not in the first build: a big room (up to 12, a server setting) goes through a self-hosted media server, reachable over IPv6 only; the
    choice is made when the room is created, and only shown where such a server is set up. Small rooms stay peer-to-peer and work on any
    network. Its end-to-end encryption comes with the later encryption work. Open: its call screen.
    A big room has camera video: each person sees at most 4 videos at a time, paged. To spare the home upload, only video someone is
    watching is sent, the four are small (180p) unless one is enlarged, and a shared screen gets a lower frame rate and bit rate when
    several watch.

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

## Open
- **Encryption** (`docs/encryption.md`) is per conversation. An encrypted group's threads need the group's keys or their own. Not
  designed; settle it before either is built.

## Build order
1. Threads: server, then pages. The Android app gets them through its pages; only its notifications change.
2. A throwaway test with 6 devices: phone heat and battery, five connections with the screen off, sharing to five viewers.
3. Audio rooms in pages, then natively in the Android app (calls there are Kotlin, so rooms are built twice).
4. Screen sharing in rooms.

**Not verified:** nothing has been built or tried on a device. Mockups exist outside the repository, drawn on Gom's stylesheet.
