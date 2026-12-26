import { language } from '../say.js';

/**
 * The words of the screens in legal.js (reports; the terms and the account-deletion page), kept out of the page script, which every
 * page loads. The same shape in both languages: a line missing in English is a build error.
 */
const vi = {
  report: {
    title: (name: string) => `Báo cáo ${name}`,
    note: 'Gửi cho chủ Gom. Người bị báo cáo không được báo.',
    copyNote: 'Tin này và 5 tin trước nó được gửi kèm, không gồm ảnh và file.',
    wordsOnly: 'Chủ Gom sẽ đọc được chữ của tin nhắn này. Tệp đính kèm vẫn được mã hóa.',
    what: 'Có chuyện gì? (không bắt buộc)',
    block: (name: string) => `Chặn ${name} luôn`,
    send: 'Gửi báo cáo',
    sent: 'Đã gửi cho chủ Gom.',
  },
  reports: {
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
  },
};

const en: typeof vi = {
  report: {
    title: (name: string) => `Report ${name}`,
    note: 'Sent to the owner of this Gom. The person reported is not told.',
    copyNote: 'This message and the 5 before it go with it, without pictures or files.',
    wordsOnly: 'Gom’s owner will be able to read this message’s words. Its files stay encrypted.',
    what: 'What is wrong? (optional)',
    block: (name: string) => `Also block ${name}`,
    send: 'Send report',
    sent: 'Sent to the owner.',
  },
  reports: {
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
  },
};

export const words: typeof vi = language === 'en' ? en : vi;
