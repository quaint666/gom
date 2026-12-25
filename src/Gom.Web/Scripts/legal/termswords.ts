import { language } from '../say.js';

/**
 * The terms of use and the account-deletion page, in both languages; only legal.js carries them. A change to what the terms ask of
 * people takes a new `Terms.Version` on the server, so everyone is asked again.
 */
interface Section { title: string; paragraphs?: string[]; points?: string[] }

const vi = {
  terms: {
    title: 'Điều khoản sử dụng',
    version: (date: string) => `Bản ngày ${date}`,
    intro: (who: string) => `Gom này do ${who} vận hành cho người trong nhà và bạn bè. Chỉ người được mời hoặc được duyệt mới vào được.`,
    sections: [
      { title: 'Tuổi', paragraphs: ['Bạn phải từ đủ 16 tuổi. Người dưới 16 tuổi chỉ được dùng khi cha mẹ hoặc người giám hộ đồng ý.'] },
      { title: 'Bạn chịu trách nhiệm về những gì bạn gửi', paragraphs: ['Người gửi chịu trách nhiệm về lời, ảnh, video, file và nhãn dán mình gửi, theo pháp luật. Giữ mật khẩu cho riêng mình.'] },
      { title: 'Không được gửi hay làm', points: [
        'Bất cứ điều gì pháp luật Việt Nam hoặc pháp luật nơi bạn ở cấm.',
        'Nội dung xâm hại hay khai thác tình dục trẻ em. Phát hiện là khóa tài khoản và báo cơ quan chức năng.',
        'Đe dọa, quấy rối, bắt nạt, xúc phạm, kích động thù ghét hoặc bạo lực.',
        'Ảnh riêng tư hoặc thông tin cá nhân của người khác khi họ không đồng ý.',
        'Lừa đảo, giả mạo người khác, tin rác, mã độc.',
        'Vi phạm bản quyền hay quyền khác của người khác.',
        'Phá hoại hoặc tìm cách vào Gom, tài khoản hay dữ liệu không phải của bạn.',
      ] },
      { title: 'Báo cáo và xử lý', paragraphs: [
        'Bạn có thể báo cáo một tin nhắn, một người hay một nhóm cho chủ Gom. Báo cáo tin nhắn gửi kèm tin đó và 5 tin trước nó, không gồm ảnh và file; người bị báo cáo không được báo.',
        'Trưởng nhóm và chủ Gom có thể gỡ tin nhắn. Chủ Gom có thể khóa tài khoản, và cung cấp thông tin cho cơ quan có thẩm quyền khi pháp luật yêu cầu.',
      ] },
      { title: 'Dữ liệu của bạn', paragraphs: ['Chính sách quyền riêng tư nói Gom giữ gì, ở đâu và bao lâu. Bạn xóa được tài khoản của mình bất cứ lúc nào trong Cài đặt.'] },
      { title: 'Dịch vụ', paragraphs: [
        'Gom miễn phí và không hứa lúc nào cũng chạy hay không bao giờ mất dữ liệu. Hãy tự giữ bản sao những gì quan trọng.',
        'Điều khoản này không bỏ quyền hay nghĩa vụ nào mà pháp luật đặt ra cho bạn hoặc cho người vận hành.',
        'Khi điều khoản đổi, bạn sẽ được hỏi lại. Có gì thắc mắc, viết cho người vận hành qua mẫu ở trang chính sách quyền riêng tư.',
      ] },
    ] as Section[],
    gateTitle: 'Trước khi dùng tiếp',
    gateLead: 'Hãy đọc và đồng ý điều khoản. Bạn chỉ được hỏi một lần.',
    accept: 'Đồng ý và tiếp tục',
    deleteInstead: 'Không đồng ý? Cách xóa tài khoản',
  },
  removal: {
    title: 'Xóa tài khoản',
    intro: 'Bạn tự xóa được tài khoản Gom của mình, không cần hỏi ai.',
    sections: [
      { title: 'Cách xóa', points: [
        'Đăng nhập Gom, mở Cài đặt, rồi Tài khoản.',
        'Chọn "Xóa tài khoản", gõ Gom ID và mật khẩu của bạn để xác nhận. Xóa rồi không lấy lại được.',
        'Không đăng nhập được: xin chủ Gom một liên kết đặt lại mật khẩu, hoặc viết cho người vận hành qua mẫu ở trang chính sách quyền riêng tư.',
        'Chủ Gom không tự xóa được tài khoản của mình.',
      ] },
      { title: 'Bị xóa', points: [
        'Tên, mật khẩu, ảnh đại diện, ảnh bìa và lời giới thiệu.',
        'Danh sách bạn bè và danh sách chặn, chỗ của bạn trong các nhóm, lời mời đang chờ.',
        'Lịch sử cuộc gọi, file tải lên chưa gửi.',
        'Mọi phiên đăng nhập, thiết bị, đăng ký thông báo và khóa mã hóa đã lưu.',
      ] },
      { title: 'Còn lại', points: [
        'Tin nhắn, ảnh, file và cảm xúc bạn đã gửi vẫn ở trong cuộc trò chuyện của người khác, ghi là "Tài khoản đã xóa".',
        'Bộ nhãn dán bạn đã làm.',
        'Gom ID của bạn được giữ để không ai khác lấy được.',
        'Thư bạn gửi người vận hành, báo cáo đang chờ và nhật ký xử lý, cho đến khi hết hạn (tối đa 180 ngày).',
        'Bản sao lưu của máy chủ, cho đến khi bị thay.',
      ] },
      { title: 'Xin bản sao dữ liệu', paragraphs: ['Trước khi xóa, bạn có thể viết cho người vận hành qua mẫu ở trang chính sách quyền riêng tư để xin một bản dữ liệu của mình. Việc này làm bằng tay, nên để lại Gom ID và cách liên lạc.'] },
    ] as Section[],
    policy: 'Chính sách quyền riêng tư',
  },
};

const en: typeof vi = {
  terms: {
    title: 'Terms of use',
    version: (date: string) => `Version of ${date}`,
    intro: (who: string) => `This Gom is run by ${who} for family and friends. Only people who were invited or approved can join.`,
    sections: [
      { title: 'Age', paragraphs: ['You must be 16 or over. Someone younger may use Gom only with a parent’s or guardian’s approval.'] },
      { title: 'You are responsible for what you send', paragraphs: ['Whoever sends words, pictures, videos, files or stickers is responsible for them under the law. Keep your password to yourself.'] },
      { title: 'Not allowed', points: [
        'Anything the law of Vietnam, or of where you are, forbids.',
        'Anything that sexually abuses or exploits children. The account is locked and the authorities are told.',
        'Threats, harassment, bullying, insults, incitement to hatred or violence.',
        'Other people’s private pictures or personal information without their agreement.',
        'Fraud, pretending to be someone else, spam, malware.',
        'Infringing copyright or other rights of others.',
        'Damaging Gom, or trying to get into an account or data that is not yours.',
      ] },
      { title: 'Reports and what follows', paragraphs: [
        'You can report a message, a person or a group to the owner. A reported message goes with the 5 before it, without pictures or files; the person reported is not told.',
        'A group’s leader and the owner can remove messages. The owner can lock accounts, and gives information to the authorities when the law requires it.',
      ] },
      { title: 'Your data', paragraphs: ['The privacy policy says what Gom keeps, where and for how long. You can delete your account at any time in Settings.'] },
      { title: 'The service', paragraphs: [
        'Gom is free and does not promise to be always running or never to lose data. Keep your own copy of what matters.',
        'Nothing here takes away a right or a duty the law gives you or the person who runs this Gom.',
        'If these terms change you will be asked again. Questions go to the operator through the form on the privacy policy page.',
      ] },
    ],
    gateTitle: 'Before you go on',
    gateLead: 'Please read and accept the terms. You are asked once.',
    accept: 'Agree and continue',
    deleteInstead: 'Do not agree? How to delete your account',
  },
  removal: {
    title: 'Deleting your account',
    intro: 'You can delete your own Gom account, without asking anyone.',
    sections: [
      { title: 'How', points: [
        'Sign in to Gom, open Settings, then Account.',
        'Choose "Delete account" and type your Gom ID and password. It cannot be undone.',
        'Cannot sign in: ask the owner for a password-reset link, or write to the operator through the form on the privacy policy page.',
        'The owner cannot delete their own account.',
      ] },
      { title: 'What goes', points: [
        'Your name, password, profile picture, cover and the lines about you.',
        'Your friends and blocked list, your places in groups, requests waiting.',
        'Your call history, and uploads you never sent.',
        'Every sign-in, device, notification registration and stored encryption key.',
      ] },
      { title: 'What stays', points: [
        'Messages, pictures, files and reactions you sent stay in other people’s conversations, under "Deleted account".',
        'Sticker packs you made.',
        'Your Gom ID, kept so nobody else can take it.',
        'Letters you sent the operator, reports waiting and the record of removals, until their time is up (180 days at most).',
        'The server’s backups, until they are replaced.',
      ] },
      { title: 'A copy of your data', paragraphs: ['Before deleting, you can ask the operator for a copy of your data through the form on the privacy policy page. It is done by hand, so leave your Gom ID and a way to reach you.'] },
    ],
    policy: 'Privacy policy',
  },
};

/** Both, for the file a client without a page is given (gatewords.ts); a page takes its own, below. */
export const words = { vi, en };

export const legal: typeof vi = language === 'en' ? en : vi;
