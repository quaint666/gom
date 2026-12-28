/**
 * The words of the owner's reports, in their own file so that they come with legal.js and not with every page: the language is the
 * page's. The Android app has them as `reports` (kotlin/words.ts).
 */
export const vi = {
  lead: (days: number) => `Chỉ chủ Gom thấy. Đóng là xóa hẳn; để yên thì tự xóa sau ${days} ngày.`,
  none: 'Chưa có báo cáo nào.',
  kind: { message: 'Báo cáo tin nhắn', person: 'Báo cáo người', group: 'Báo cáo nhóm' },
  by: (name: string) => `Người báo cáo: ${name}`,
  about: (name: string) => `Người bị báo cáo: ${name}`,
  group: (name: string) => `Nhóm: ${name}`,
  reported: 'Tin bị báo cáo',
  sticker: 'Nhãn dán',
  encrypted: '[Tin mã hóa]',
  pictures: (n: number) => `${n} ảnh`,
  videos: (n: number) => `${n} video`,
  files: (n: number) => `${n} file`,
  remove: 'Gỡ tin nhắn',
  removeQ: 'Gỡ tin nhắn này với mọi người?',
  lock: 'Khóa tài khoản',
  lockQ: (name: string) => `Khóa tài khoản của ${name}? Họ bị đăng xuất và không đăng nhập được.`,
  locked: 'Đã khóa',
  close: 'Đóng báo cáo',
  closeQ: 'Đóng và xóa báo cáo này?',
};

export const en: typeof vi = {
  lead: (days: number) => `Only the owner sees these. Closing one deletes it; left alone, it goes after ${days} days.`,
  none: 'No reports.',
  kind: { message: 'A message', person: 'A person', group: 'A group' },
  by: (name: string) => `Reported by: ${name}`,
  about: (name: string) => `About: ${name}`,
  group: (name: string) => `Group: ${name}`,
  reported: 'The reported message',
  sticker: 'Sticker',
  encrypted: '[Encrypted message]',
  pictures: (n: number) => (n === 1 ? '1 picture' : `${n} pictures`),
  videos: (n: number) => (n === 1 ? '1 video' : `${n} videos`),
  files: (n: number) => (n === 1 ? '1 file' : `${n} files`),
  remove: 'Remove message',
  removeQ: 'Remove this message for everyone?',
  lock: 'Lock account',
  lockQ: (name: string) => `Lock ${name}’s account? They are signed out and cannot sign in.`,
  locked: 'Locked',
  close: 'Close report',
  closeQ: 'Close and delete this report?',
};
