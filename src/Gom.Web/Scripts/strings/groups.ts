/**
 * The words of an encrypted group's keys (docs/encryption.md §4), in their own file so that they come with e2e.js and not with every
 * page: the language is the page's. The Android app has them as `groupKeys` (kotlin/words.ts).
 */
export const vi = {
  waitingToBeLetIn: (name: string) => `${name} đang chờ được cho vào.`,
  letIn: 'Cho vào',
  youAreWaiting: 'Bạn đang chờ một thành viên cho vào. Tin nhắn mới chưa mở được.',
  keysFor: (names: string) => `Khóa của nhóm được tạo cho: ${names}.`,
  added: (by: string, names: string) => `${by} đã thêm ${names} vào khóa của nhóm.`,
  tooManyDevices: (most: number) => `Bạn đã dùng ${most} thiết bị, nên thiết bị này chưa đọc được tin mới của nhóm. Hãy đăng xuất một thiết bị trong Cài đặt.`,
  keysStuck: 'Khóa mã hóa của nhóm bị lỗi nên chưa gửi được.',
  chatKeysStuck: 'Khóa mã hóa của cuộc trò chuyện này bị lỗi nên chưa gửi được.',
  restartToGoOn: 'Tạo lại khóa để nhắn tiếp.',
  restartTrusts: 'Không còn ai trong danh sách ở trong nhóm. Tạo lại khóa sẽ tin danh sách thành viên của máy chủ.',
  restartKeys: 'Tạo lại khóa',
  restartSure: 'Tạo lại khóa cho mọi người? Không hoàn tác được.',
  keysRestarted: (name: string) => `${name} đã tạo lại khóa của nhóm.`,
  keysLeftOut: (names: string) => `Không còn trong khóa của nhóm: ${names}.`,
  encryptedFromHere: 'Tin nhắn từ đây được mã hóa đầu cuối.',
  approveInDirect: (name: string) => `Chấp nhận khóa mới trong trò chuyện riêng với ${name}.`,
  someone: 'Ai đó',
};

export const en: typeof vi = {
  waitingToBeLetIn: (name: string) => `${name} is waiting to be let in.`,
  letIn: 'Let in',
  youAreWaiting: 'Waiting for a member to let you in. New messages can’t be opened yet.',
  keysFor: (names: string) => `The group’s keys were made for: ${names}.`,
  added: (by: string, names: string) => `${by} added ${names} to the group’s keys.`,
  tooManyDevices: (most: number) => `You already use ${most} devices, so this one can’t read new group messages. Sign one out in Settings.`,
  keysStuck: 'This group’s encryption keys are broken, so nothing can be sent.',
  chatKeysStuck: 'This chat’s encryption keys are broken, so nothing can be sent.',
  restartToGoOn: 'Start them again to keep chatting.',
  restartTrusts: 'Nobody on the list is still in the group. Starting the keys again trusts the server’s list of members.',
  restartKeys: 'Start the keys again',
  restartSure: 'Start the keys again for everyone? This can’t be undone.',
  keysRestarted: (name: string) => `${name} started the group’s keys again.`,
  keysLeftOut: (names: string) => `No longer in the group’s keys: ${names}.`,
  encryptedFromHere: 'Messages from here on are end-to-end encrypted.',
  approveInDirect: (name: string) => `Accept the new key in your chat with ${name}.`,
  someone: 'Someone',
};

export const groupWords = (): typeof vi => document.documentElement.lang === 'en' ? en : vi;
