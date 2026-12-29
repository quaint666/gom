/** The limits the server holds, as every page carries them (`<body data-limits>`, written by the server's Pages.Limits). */
export interface Limits {
  /** The longest message, in characters as a person counts them. */
  messageChars: number;
  /** Pictures and files in one message. */
  attachments: number;
  imageBytes: number;
  fileBytes: number;
  /** A moving picture (GIF), kept as sent. */
  animatedBytes: number;
  /** How a picture is made smaller, and the most pixels, frames and pixels over all frames of one: a device does it for an encrypted chat. */
  imagePixels: number;
  animatedFrames: number;
  animatedPixels: number;
  imageEdge: number;
  thumbEdge: number;
  imageQuality: number;
  thumbQuality: number;
  /** A moving profile or group picture. */
  avatarAnimatedBytes: number;
  /** A video, kept as sent (after the sender's browser made it smaller), and its still picture. */
  videoBytes: number;
  posterBytes: number;
  /** What one person may upload in any 24 hours, as stored. 0: no limit. */
  uploadDailyBytes: number;
  /** Pinned messages in one conversation. */
  pins: number;
  /** The most people in one audio room (THR-3). */
  roomPeople: number;
  /** A display name or a group's name. */
  nameChars: number;
  passwordMin: number;
  passwordMinTwoStep: number;
  passwordMax: number;
  gomIdMin: number;
  gomIdMax: number;
  /** Words searched for in one conversation. */
  searchChars: number;
  /** The most messages one search finds (MSG-17). */
  searchResults: number;
  /** How much of an answered message its quote keeps. */
  quoteChars: number;
  /** How much of the last message the conversation list keeps. */
  listPreviewChars: number;
  /** What someone asking to join says about who they are. */
  noteChars: number;
  /** "Giới thiệu": its length and its lines. */
  aboutChars: number;
  aboutLines: number;
  /** The largest cover picture kept; its shape is the shape of every cover. */
  coverWidth: number;
  coverHeight: number;
  inviteDays: number;
  inviteUses: number;
  /** What a new invite starts at on the owner's page: the server's defaults. */
  inviteDefaultDays: number;
  inviteDefaultUses: number;
  /** The pages' code number (Pages.PageVersion), sent with every request so a server that has moved past it can say "reload". */
  termsVersion: string; pageVersion: number; minApp: string;
  /** End-to-end encryption is switched on (Encryption:Enabled), while it is being built. */
  encryption: boolean;
  /** A chat's keys older than this many days are replaced before anything is sealed (E2E-88). */
  keyRefreshDays: number;
  /** The most devices of one person a group's keys hold (E2E-87). */
  devicesPerPerson: number;
  /** The privacy page's form: the message, the way to reach the writer, and how many days the owner keeps it. */
  reportNoteChars: number; reportBefore: number; reportKeepDays: number; contactChars: number;
  contactReplyChars: number;
  contactKeepDays: number;
  /** What Gom deletes by itself, as the privacy page says: unused uploads, idle and ended sign-ins, known browsers, counts of wrong tries. */
  pendingHours: number;
  sessionDays: number;
  keepEndedDays: number;
  deviceDays: number;
  signInCountDays: number;
  /** Wrong passwords from new devices after which the account takes none of them (ACC-6). */
  signInTries: number;
  /** Disappearing messages: the lengths a conversation may choose, in seconds. */
  disappearChoices: number[];
  /** The name of one of the owner's sticker packs. */
  stickerPackChars: number;
  /** Packs one person may make, stickers in one pack, and the largest picture of a sticker (bytes). */
  stickerPacksPerPerson: number;
  stickersPerPack: number;
  stickerBytes: number;
}

/** Read from the page each time (it is small), so nothing here can drift from what the server sent. */
export function limits(): Limits {
  const raw = document.body.dataset['limits'];
  if (!raw) throw new Error('This page has no data-limits: it was not served by Gom.');
  return JSON.parse(raw) as Limits;
}
