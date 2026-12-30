import type { Limits } from '../limits.js';
import { language } from '../say.js';

/** When the policy's words last changed: shown at the top, in the page's language. Change it with the words. */
export const POLICY_DATE = '2026-12-30';

/**
 * The words of the privacy page, in both languages; only legal.js carries them, as the page script is loaded by every page. The
 * same shape in both languages: a line missing in English is a build error.
 */
const vi = {
  title: 'Chính sách quyền riêng tư',
  updated: (date: string) => `Cập nhật ngày ${date}`,
  /** Who runs this Gom, from the server's configuration (Site:Operator); this when it is not set. */
  operatorFallback: 'người quản trị trang này',
  intro: (operator: string) => `Gom là ứng dụng nhắn tin riêng cho gia đình và bạn bè, do ${operator} vận hành. Đây không phải dịch vụ của một công ty: Gom không có quảng cáo, không bán dữ liệu và không đưa dữ liệu của bạn cho ai để quảng cáo. Trang này nói Gom lưu gì, ai thấy được, lưu bao lâu và bạn xóa thế nào.`,
  proxy: (name: string) => `Mọi dữ liệu đi tới và đi từ Gom đều qua ${name}; bên đó có thể đọc được, và thấy địa chỉ IP của bạn cùng thời điểm bạn kết nối.`,
  backups: (days: string) => `Dữ liệu đã xóa có thể còn trong bản sao lưu tới ${days} ngày.`,
  sections: (n: Limits) => [
    { heading: 'Gom lưu những gì', items: [
      'Tài khoản: Gom ID, tên hiển thị, mật khẩu (chỉ lưu dạng đã băm, không ai đọc lại được), ảnh đại diện, ảnh bìa và phần giới thiệu bản thân nếu bạn đặt, ngày tạo, ngôn ngữ, giao diện, lựa chọn xác nhận đã đọc, và lời giới thiệu nếu bạn xin tham gia (xóa khi bạn được duyệt).',
      'Bạn bè và lời mời kết bạn, nhóm, những người bạn đã chặn, và cách bạn sắp xếp các cuộc trò chuyện (tắt tiếng, ghim).',
      'Những gì bạn gửi: tin nhắn, ảnh, video, tệp, nhãn dán, cảm xúc và tin ghim, cùng vị trí bạn đã đọc và đã nhận tới trong mỗi cuộc trò chuyện; các bộ nhãn dán bạn làm hoặc lưu.',
      'Ảnh được bỏ vị trí và thông tin máy ảnh. Video được bỏ vị trí. Ảnh TIFF mà thiết bị không đọc được, ảnh RAW, âm thanh và tệp khác có thể giữ nguyên thông tin bên trong, kể cả nơi chúng được tạo ra, và video đã gửi trước khi Gom bắt đầu bỏ vị trí cũng vậy.',
      'Phiên đăng nhập: loại thiết bị (ví dụ "Chrome trên Android") và thời điểm đăng nhập, dùng gần nhất. Gom không lưu địa chỉ IP vào cơ sở dữ liệu; địa chỉ IP được giữ trong bộ nhớ máy chủ để chặn việc dò mật khẩu và gửi yêu cầu hay thư ồ ạt.',
      'Cookie: một cookie giữ bạn đăng nhập, một cookie để nhận ra trình duyệt đã từng đăng nhập, nhờ đó lần thử của bạn được đếm riêng với người lạ. Máy chủ chỉ giữ bản băm của chúng. Gom không có cookie theo dõi.',
      'Số lần nhập sai mật khẩu liên tiếp theo từng Gom ID và thiết bị, kèm thời điểm.',
      'Phiên bản Điều khoản sử dụng bạn đã đồng ý và lúc đồng ý, cùng lúc bạn đồng ý cho dữ liệu được lưu và xử lý ngoài Việt Nam.',
      `Báo cáo gửi người vận hành: ai báo, báo người nào hay nhóm nào, và ghi chú nếu có. Báo cáo một tin nhắn thì Gom chép lại tin đó và tối đa ${n.reportBefore} tin trước nó: tên người gửi, thời điểm, chữ và số ảnh, video, tệp (không chép tệp).${n.encryption ? ' Trong các tin được mã hóa, chỉ tin bị báo cáo được chép ở dạng đọc được.' : ''} Bản chép vẫn còn khi tin đã bị thu hồi, cho tới khi người vận hành đóng báo cáo, lâu nhất ${n.reportKeepDays} ngày. Gom cũng ghi ai đã gửi báo cáo, ai đã gỡ tin của ai, và lúc nào, không kèm nội dung, trong ${n.reportKeepDays} ngày.`,
      ...(n.encryption ? [
        'Cho mã hóa đầu cuối, máy chủ còn giữ: với mỗi thiết bị có khóa, mã số của nó, khóa công khai và chữ ký của khóa tài khoản, lúc thêm, gỡ hay thay; khóa công khai của tài khoản, cả khóa cũ; bản sao lưu khóa và khóa của từng cuộc trò chuyện, đã niêm phong; dữ liệu để các thiết bị thống nhất khóa; và ghi nhớ của thiết bị bạn về khóa của người bạn trò chuyện cùng (đã xác minh hay chưa được niêm phong, nhưng máy chủ thấy đó là ai). Máy chủ không mở được phần đã niêm phong. Với tin được mã hóa, nó vẫn thấy ai gửi ở cuộc trò chuyện nào, lúc nào, độ lớn, tin được trả lời, người được nhắc tên, và ai đã bày tỏ cảm xúc với tin nào (không biết cảm xúc gì).',
      ] : []),
      'Thông báo về tài khoản (đăng nhập mới kèm loại thiết bị, đổi hay đặt lại mật khẩu, bật tắt xác minh hai bước, tạo liên kết đặt lại) và thời điểm.',
      'Nếu bạn bật xác minh hai bước: khóa dùng chung với ứng dụng tạo mã, được mã hóa khi lưu, và bản băm của mã dự phòng.',
      'Thông báo đẩy: địa chỉ trình duyệt cấp để gửi thông báo tới thiết bị của bạn, hoặc mã mà Firebase cấp cho ứng dụng Android, và mức chi tiết bạn chọn.',
      'Cuộc gọi thoại và video: ai gọi ai, trên thiết bị nào, lúc nào, bao lâu, kết thúc thế nào và có bật máy ảnh không. Gom không ghi lại cuộc gọi.',
      'Phòng nói chuyện: tên phòng và người tạo, ai đang ở trong, có đang tắt tiếng hay chia sẻ màn hình không, và dòng trong nhóm ghi ai bắt đầu nói chuyện ở phòng nào, trong bao lâu. Gom không ghi lại cuộc nói chuyện.',
      'Thư bạn gửi người vận hành bằng mẫu ở cuối trang, kèm cách liên lạc nếu bạn để lại.',
      'Trên thiết bị của bạn: tin chưa gửi được giữ trong trình duyệt cho tới khi gửi được, chữ đang soạn được giữ tới khi đóng thẻ. Đăng xuất hoặc xóa tài khoản sẽ xóa cả hai trên trình duyệt đó; nếu phiên đăng nhập kết thúc theo cách khác thì chúng vẫn còn. Trình duyệt cũng có thể giữ ảnh đã xem và vài lựa chọn như màu sắc; tệp bạn tải về nằm lại trên máy.',
      'Ứng dụng Android còn giữ bản sao các cuộc trò chuyện gần đây để mở được ngay' + (n.encryption ? '; chữ và cảm xúc đã mở từ tin mã hóa được niêm phong bằng khóa do Android giữ. Thiết bị mở được tin mã hóa thì giữ khóa của các tin đó.' : '.') + ' Ảnh, video, tin nhắn thoại và tệp ứng dụng đã tải về cũng được giữ trên điện thoại, tệp mã hóa vẫn để nguyên niêm phong và không tệp nào vào bản sao lưu, tối đa bằng dung lượng bạn chọn; ảnh cỡ lớn có thể được tải trước khi bạn mở, khi mạng không tính theo dung lượng. Mục "Tệp trên máy này" trong Cài đặt cho xem và xóa chúng. Đăng xuất sẽ xóa tất cả những thứ này.',
      'Nhật ký máy chủ: mỗi lần đăng nhập, thử sai, đổi mật khẩu hay xác minh hai bước, tạo liên kết đặt lại và kết thúc phiên được ghi kèm thời điểm, mã số nội bộ của tài khoản, cách xác minh và kết quả; không ghi mật khẩu, mã, tên, tin nhắn hay địa chỉ IP. Người vận hành quyết định giữ nhật ký bao lâu.',
    ] },
    { heading: 'Ai thấy được', about: 'access', items: [
      'Trong Gom, tin nhắn chỉ những người trong cuộc trò chuyện thấy (kênh thông báo thì mọi thành viên đều thấy). Người được thêm vào nhóm sau chỉ thấy tin từ lúc vào. Người thấy được tin có thể sao chép, chuyển tiếp hay chụp màn hình. Họ biết tin đã tới máy bạn chưa, và bạn đã đọc tới đâu nếu bạn không tắt xác nhận đã đọc.',
      'Ảnh đại diện, ảnh bìa và phần giới thiệu: bạn bè, người cùng cuộc trò chuyện và người bạn đã gửi lời mời kết bạn thấy được. Ai biết Gom ID của bạn và gửi lời mời kết bạn sẽ thấy tên hiển thị của bạn.',
      'Người vận hành quản lý máy chủ, nên về kỹ thuật có thể truy cập mọi dữ liệu lưu trên đó. ' + (n.encryption
        ? 'Tin nhắn riêng giữa hai người và tin trong nhóm, kể cả trong chủ đề, được mã hóa đầu cuối từ khi tính năng này được bật (với nhóm, từ tin đầu tiên gửi sau đó): máy chủ chỉ giữ bản đã mã hóa của chữ, ảnh, video, tin nhắn thoại, tệp và cảm xúc. Tin trong kênh thông báo, tên nhóm, tên chủ đề, tên phòng và tin gửi trước đó thì không. Khi bạn báo cáo một tin, người vận hành đọc được tin đó. Bản sao lưu cũ của máy chủ, cùng với khóa của một người trong cuộc, vẫn đọc được tin đã xóa trong thời gian còn giữ sao lưu. Khi bạn thay khóa vì một thiết bị bị mất, máy chủ vẫn giữ các bản khóa cũ đã niêm phong nhưng không gửi cho ai; thiết bị đó vẫn giữ những gì nó đã có, và cùng với một bản sao dữ liệu của máy chủ thì vẫn mở được tin gửi trước khi thay khóa. Phần mã hóa chưa được ai bên ngoài kiểm tra. '
        : 'Tin nhắn được mã hóa trên đường truyền (HTTPS) nhưng không được mã hóa đầu cuối. ')
        + 'Người vận hành không đọc tin nhắn của bạn, trừ khi cần để sửa lỗi hoặc khi pháp luật buộc.',
      'Trang quản trị của người vận hành cho thấy danh sách thành viên, các lời mời và ai đã vào bằng lời mời nào, lời giới thiệu của người xin tham gia, dung lượng theo nhóm hay theo người gửi, và thư gửi người vận hành; không cho thấy ai nhắn riêng với ai.',
      'Người vận hành có thể tạo liên kết đặt lại mật khẩu cho một tài khoản; ai giữ liên kết đó đặt được mật khẩu mới và vào tài khoản. Bạn được báo trên các thiết bị đang đăng nhập.',
      'Nhãn dán do thành viên làm: người vận hành xem được mọi bộ nhãn dán và ai làm ra từng bộ; trang quản trị không cho biết ai đã lưu hay đã gửi. Ảnh nhãn dán không được mã hóa riêng.',
    ] },
    { heading: 'Dịch vụ bên ngoài', items: [
      'Thông báo trên trình duyệt đi qua dịch vụ đẩy của hãng làm trình duyệt (Google, Mozilla, Apple hoặc Microsoft). Nội dung được mã hóa cho riêng thiết bị của bạn, dịch vụ đó không đọc được; nó thấy địa chỉ nhận, thời điểm, độ lớn, độ khẩn và một nhãn gộp các thông báo của cùng một cuộc trò chuyện.',
      'Ứng dụng Android dùng Firebase Cloud Messaging của Google để đánh thức điện thoại. Qua đó Gom gửi loại sự việc (tin mới, thu hồi, đã đọc, cuộc gọi đến hoặc kết thúc ra sao, lời mời hay chấp nhận kết bạn, việc liên quan tài khoản và thời điểm, còn với người vận hành là yêu cầu tham gia hay thư mới) cùng vài mã số của cuộc trò chuyện, tin nhắn hay cuộc gọi. Không gửi tên hay nội dung tin. Google đọc được những thông tin này, biết mã Firebase của ứng dụng và thời điểm gửi. Ứng dụng tự lấy nội dung từ Gom.',
      'Cuộc gọi và phòng nói chuyện đi thẳng giữa các thiết bị khi có thể, nên thiết bị của người bên kia, hay của những người cùng phòng, có thể biết địa chỉ IP của bạn. Để thiết lập, mỗi thiết bị hỏi một máy chủ địa chỉ (của Cloudflare, trừ khi người vận hành chọn nơi khác). Khi không đi thẳng được, âm thanh và hình được chuyển tiếp qua Cloudflare, nếu người vận hành đã bật dịch vụ này; chúng được mã hóa giữa các thiết bị nên nơi chuyển tiếp không nghe hay xem được. Cloudflare thấy địa chỉ IP và thời gian kết nối, và khi dịch vụ chuyển tiếp được bật thì thêm một mã đại diện cho bạn, không chứa tên.',
      'Google Play phát hành ứng dụng Android; ứng dụng Linux và bản cập nhật được tải từ GitHub. Mỗi nơi có chính sách riêng. Ứng dụng Linux có thể tải từ điển chính tả từ máy chủ của Google.',
      'Google, Mozilla, Apple, Microsoft, Cloudflare và GitHub là công ty nước ngoài: dữ liệu gửi tới họ có thể được xử lý ở máy chủ ngoài Việt Nam.',
      'Gom không dùng công cụ phân tích, theo dõi hay quảng cáo nào.',
    ] },
    { heading: 'Giữ an toàn', items: [
      'Mọi kết nối tới Gom đều dùng HTTPS. Mật khẩu chỉ được lưu dạng đã băm. Phiên đăng nhập nằm trong một cookie mà mã của trang không đọc được.',
      'Chỉ người được mời hoặc được người vận hành duyệt mới vào được Gom.',
      'Người vận hành giữ bản sao lưu để dữ liệu không mất khi máy chủ hỏng.',
    ] },
    { heading: 'Lưu bao lâu và xóa thế nào', about: 'keeping', items: [
      'Tài khoản, tin nhắn, ảnh và tệp được giữ cho đến khi bạn hoặc người vận hành xóa, hoặc theo các trường hợp tự xóa dưới đây.',
      'Tin nhắn tự hủy: nếu một cuộc trò chuyện bật tính năng này, tin gửi trong thời gian đó bị xóa hẳn sau thời hạn đã chọn. Nó không ngăn được việc chụp màn hình hay chuyển tiếp.',
      `Ảnh, tệp đã tải lên mà không được gửi trong tin nào bị xóa sau ${n.pendingHours} giờ.`,
      `Phiên đăng nhập hết hạn sau ${n.sessionDays} ngày không dùng. Phiên đã kết thúc, liên kết mời và liên kết đặt lại không còn hiệu lực (cùng ghi nhận ai đã vào bằng lời mời đó) bị xóa ${n.keepEndedDays} ngày sau khi kết thúc.`,
      `Trình duyệt đã từng đăng nhập được quên sau ${n.deviceDays} ngày không dùng. Số lần nhập sai được quên sau ${n.signInCountDays} ngày không có lần thử mới, trừ khi việc đăng nhập đã bị khóa vì sai quá nhiều.`,
      'Thông báo về tài khoản còn đến khi bạn trả lời hoặc tắt nó; thông báo đăng nhập mới cũng tự xóa khi không còn phiên nào cũ hơn.',
      `Thư gửi người vận hành tự xóa sau ${n.contactKeepDays} ngày. Yêu cầu tham gia bị từ chối còn đến khi bạn rút lại hoặc người vận hành xóa.`,
      'Khi một nhóm bị giải tán hoặc người cuối cùng rời nhóm, tin nhắn và tệp của nhóm bị xóa.',
      'Thu hồi một tin nhắn là xóa chữ, ảnh và tệp của nó với mọi người; dòng báo tin đã thu hồi vẫn còn, cảm xúc và danh sách người được nhắc tên vẫn được lưu. Bản đã chuyển tiếp không bị xóa. "Xóa hội thoại" chỉ xóa ở phía bạn; người khác vẫn thấy.',
      'Bạn có thể xóa tài khoản trong Cài đặt › Tài khoản. Tên hiển thị, mật khẩu, ảnh đại diện, ảnh bìa, phần giới thiệu, xác minh hai bước, bạn bè, danh sách chặn, địa chỉ thông báo, trình duyệt đã nhớ, số lần nhập sai, thông báo tài khoản, lịch sử cuộc gọi và tệp chưa gửi bị xóa ngay, mọi thiết bị bị đăng xuất.' + (n.encryption ? ' Bản sao lưu khóa, các khóa cuộc trò chuyện niêm phong cho bạn và ghi nhớ về khóa của người khác cũng bị xóa; khóa công khai và thiết bị cũng vậy, trừ trường hợp dưới đây.' : ''),
      'Những thứ còn lại sau khi xóa tài khoản: Gom ID (để không ai dùng lại), ngày tạo, lựa chọn ngôn ngữ, giao diện và xác nhận đã đọc; vị trí đã đọc trong cuộc trò chuyện riêng; các dòng trong cuộc trò chuyện ghi việc bạn đã làm; danh sách bộ nhãn dán bạn đã lưu; tin nhắn, ảnh, tệp, cảm xúc và tin ghim bạn đã gửi, dưới tên "Tài khoản đã xóa"; các bộ nhãn dán bạn làm; ghi nhận bạn vào bằng lời mời nào và phiên đã kết thúc (đến hạn xóa ở trên); thư gửi người vận hành (đến hạn); lần bạn đồng ý Điều khoản; báo cáo về bạn hay do bạn gửi (đến hạn ở trên);' + (n.encryption ? ' nếu bạn đã gửi tin được mã hóa, khóa công khai của tài khoản và thiết bị, đánh dấu đã ngừng dùng, để còn kiểm tra được các tin đó; ghi nhớ đã niêm phong của người khác về khóa của bạn;' : '') + ' nhật ký và bản sao lưu. Muốn xóa tin nào, hãy thu hồi trước khi xóa tài khoản.',
      'Nhãn dán hay bộ nhãn dán bạn xóa vẫn hiện ở nơi đã gửi và ảnh của nó vẫn nằm trên máy chủ.',
      'Người vận hành có thể dọn tin nhắn, ảnh và tệp cũ để giải phóng chỗ.',
      'Dữ liệu đã xóa có thể còn trong bản sao lưu một thời gian.',
    ] },
    { heading: 'Quyền của bạn', items: [
      'Bạn có thể xem và sửa tên, ảnh đại diện, ảnh bìa và phần giới thiệu, xem và đăng xuất các thiết bị, tắt xác nhận đã đọc, và xóa tài khoản bất cứ lúc nào.',
      'Muốn hỏi, sửa hay xóa dữ liệu khác, hãy viết cho người vận hành bằng mẫu bên dưới.',
    ] },
    { heading: 'Khi chính sách thay đổi', items: [
      'Ngày cập nhật ở đầu trang đổi theo. Thay đổi lớn sẽ được báo trong Gom.',
    ] },
  ],
  home: 'Về trang chính',
  sourceHeading: 'Mã nguồn',
  sourceLead: 'Gom là phần mềm mã nguồn mở (giấy phép AGPL): ai cũng đọc được nó làm gì với dữ liệu của bạn, báo lỗi và góp ý tại',
  contactHeading: 'Liên hệ',
  contactLead: (days: number) => `Viết cho người vận hành về quyền riêng tư hay bất cứ điều gì. Chỉ người vận hành đọc được thư này, và nó tự xóa sau ${days} ngày. Nếu muốn được trả lời, hãy để lại cách liên lạc.`,
  contactBody: 'Lời nhắn',
  contactReply: 'Cách liên lạc với bạn (không bắt buộc)',
  contactReplyHint: 'Email, số điện thoại hoặc Gom ID',
  /** The hidden field bots fill in: never seen by a person, read only by a screen reader that ignores the hiding. */
  contactTrap: 'Để trống ô này',
  contactSend: 'Gửi',
  contactSent: 'Đã gửi. Cảm ơn bạn.',
};

const en: typeof vi = {
  title: 'Privacy policy',
  updated: (date: string) => `Updated ${date}`,
  operatorFallback: 'the person who runs this site',
  intro: (operator: string) => `Gom is a private messaging app for family and friends, run by ${operator}. It is not a company's service: Gom has no ads, does not sell data, and gives your data to no one for advertising. This page says what Gom keeps, who can see it, how long it is kept and how you delete it.`,
  proxy: (name: string) => `All traffic to and from Gom passes through ${name}, which can read it, and sees your IP address and when you connect.`,
  backups: (days: string) => `Deleted data can stay in backups for up to ${days} days.`,
  sections: (n: Limits) => [
    { heading: 'What Gom keeps', items: [
      'Your account: your Gom ID, display name, password (stored only as a hash nobody can read back), profile picture, cover photo and "About" if you set them, the date it was made, your language, look and read receipts choice, and what you wrote if you asked to join (removed when you are approved).',
      'Your friends and friend requests, groups, the people you blocked, and how you arrange your conversations (muted, pinned).',
      'What you send: messages, pictures, videos, files, stickers, reactions and pins, and how far you have read and received in each conversation; the sticker packs you make or save.',
      'Pictures have their location and camera data removed. Videos have their location removed. TIFF pictures the device cannot read, camera RAW, sound and other files can keep what is inside them, including where they were made, and so can videos sent before Gom began removing it.',
      'Sessions: the kind of device (for example "Chrome on Android") and when you signed in and last used it. Gom does not store IP addresses in its database; an IP address is held in the server\u2019s memory to stop password guessing and floods of join requests or messages.',
      'Cookies: one keeps you signed in, one marks a browser that has signed you in, so your tries are counted apart from a stranger\u2019s. The server keeps only their hashes. Gom has no tracking cookies.',
      'The number of wrong passwords in a row for each Gom ID and device, with the time.',
      'Which version of the terms of use you accepted and when, and when you agreed to your data being stored and processed outside Vietnam.',
      `Reports to the operator: who reported, which person or group, and the note if one was written. Reporting a message copies it and up to ${n.reportBefore} messages before it: the sender’s name, the time, the words and how many pictures, videos and files (the files are not copied).${n.encryption ? ' Of encrypted messages, only the reported one is copied in readable form.' : ''} The copy stays even if the message is taken back, until the operator closes the report, at most ${n.reportKeepDays} days. Gom also records who sent a report, who removed whose message, and when, with none of the words, for ${n.reportKeepDays} days.`,
      ...(n.encryption ? [
        'For end-to-end encryption the server also keeps: for each device that holds keys, an ID, its public key with your account key’s signature, and when it was added, removed or replaced; your account’s public key, earlier ones included; the backup of your keys and each conversation’s keys, sealed; what devices need to agree on keys; and what your devices remember about the keys of the people you talk with (whether you verified them is sealed, but the server sees whom it is about). The server cannot open what is sealed. Of encrypted messages it still sees who sent what in which conversation, when, how large, what was answered, who was mentioned, and who reacted to which message (not with which reaction).',
      ] : []),
      'Notices about your account (a new sign-in with the kind of device, a password changed or reset, two-step turned on or off, a reset link made) and their time.',
      'If you turn on two-step sign-in: the key shared with your authenticator app, encrypted where stored, and a hash of your backup code.',
      'Notifications: the address your browser gives for sending them to your device, or the code Firebase gives the Android app, and the level of detail you choose.',
      'Voice and video calls: who called whom, on which devices, when, for how long, how the call ended and whether a camera was on. Gom does not record calls.',
      'Rooms: each room\u2019s name and who made it, who is inside now, whether they are muted or sharing their screen, and the line in the group saying who started talking, in which room and for how long. Gom does not record rooms.',
      'Messages you send the operator with the form at the foot of this page, with your way of being reached if you leave one.',
      'On your device: messages not yet sent stay in the browser until they go, and words being typed stay until the tab closes. Signing out or deleting your account removes both from that browser; if your sign-in ends another way they stay. The browser may also keep pictures it has shown and a few choices such as colours; files you download stay on your device.',
      'The Android app also keeps copies of recent conversations, so they open at once' + (n.encryption ? '; the words and reactions it has opened from encrypted messages are sealed with a key Android holds. A device that can open encrypted messages keeps the keys for them.' : '.') + ' Pictures, videos, voice messages and files it has fetched stay on the phone too, encrypted ones still sealed and none of them in backups, up to the size you choose; large pictures may be fetched before you open them on a network that is not metered. "Files on this phone" in Settings shows and removes them. Signing out removes all of this.',
      'Server logs: each sign-in, wrong try, password or two-step change, reset link and ended session is written with the time, the account\u2019s internal number, how it was checked and the result; no password, code, name, message or IP address. The operator decides how long logs are kept.',
    ] },
    { heading: 'Who can see it', about: 'access', items: [
      'In Gom, messages are seen only by the people in the conversation (the announcement channel is seen by every member). Someone added to a group later sees only what comes after. Whoever sees a message can copy, forward or screenshot it. They see whether it has reached you, and how far you have read unless you turned read receipts off.',
      'Your profile picture, cover photo and "About" can be seen by your friends, people in a conversation with you and people you sent a friend request to. Anyone who knows your Gom ID and sends you a friend request sees your display name.',
      'The operator runs the server, so they can technically reach all the data stored on it. ' + (n.encryption
        ? 'Private messages between two people and messages in groups, their threads included, are end-to-end encrypted from when this was turned on (in a group, from the first message sent after that): the server keeps only the encrypted form of words, pictures, videos, voice messages, files and reactions. Announcements, the names of groups, threads and rooms, and messages sent before are not encrypted. When you report a message, the operator can read that message. An old backup of the server, with the keys of someone in the chat, can still read deleted messages for as long as the backup is kept. If you replace your keys because a device was lost, the server keeps the old sealed copies but gives them to nobody; that device keeps what it already had, and with a copy of the server’s data it can still open messages sent before the replacement. Nobody outside has reviewed the encryption. '
        : 'Messages are encrypted in transit (HTTPS) but not end to end. ')
        + 'The operator does not read your messages, except when needed to fix a problem or when the law requires it.',
      'The operator\u2019s pages show the list of members, the invites and who joined through each, what people who asked to join wrote, storage by group or by sender, and messages sent to the operator; they do not show who talks privately with whom.',
      'The operator can make a password reset link for an account; whoever holds it can set a new password and get into the account. You are told on your signed-in devices.',
      'Stickers members make: the operator can see every sticker pack and who made it; the operator\u2019s pages do not show who saved or sent one. A sticker\u2019s picture is not encrypted separately.',
    ] },
    { heading: 'Outside services', items: [
      'Browser notifications go through the browser maker\u2019s push service (Google, Mozilla, Apple or Microsoft). Their content is encrypted for your device alone and that service cannot read it; it sees the address it goes to, the time, the size, the urgency and a label that groups the notifications of one conversation.',
      'The Android app uses Google\u2019s Firebase Cloud Messaging to wake the phone. Through it Gom sends the kind of event (a new message, one taken back, one read, a call ringing or how it ended, a friend request or acceptance, something about your account and its time, and for the operator a join request or a new message) with a few code numbers for the conversation, message or call. No names and no message text. Google can read this, and knows the app\u2019s Firebase ID and when it was sent. The app fetches the content from Gom itself.',
      'Calls and rooms go directly between devices when they can, so the devices of the other person, or of the others in the room, can learn your IP address. To set it up, each device asks an address server (Cloudflare\u2019s, unless the operator chose another). When a direct path is not possible, sound and picture are relayed through Cloudflare, if the operator has turned that on; they are encrypted between the devices, so the relay cannot hear or see them. Cloudflare sees IP addresses and connection times, and, when the relay is turned on, a code standing for you that holds no name.',
      'Google Play distributes the Android app; the Linux app and its updates are downloaded from GitHub. Each has its own policy. The Linux app may download a spelling dictionary from Google\u2019s servers.',
      'Google, Mozilla, Apple, Microsoft, Cloudflare and GitHub are foreign companies: what goes to them can be processed on servers outside Vietnam.',
      'Gom uses no analytics, tracking or advertising tools.',
    ] },
    { heading: 'Keeping it safe', items: [
      'Every connection to Gom uses HTTPS. Passwords are stored only as hashes. Your session is in a cookie the page\u2019s own code cannot read.',
      'Only people who were invited, or approved by the operator, can get into Gom.',
      'The operator keeps backup copies so data is not lost if the server fails.',
    ] },
    { heading: 'How long it is kept, and deleting it', about: 'keeping', items: [
      'Your account, messages, pictures and files are kept until you or the operator delete them, or one of the automatic deletions below applies.',
      'Disappearing messages: where a conversation has this on, what is sent meanwhile is deleted for good after the chosen time. It cannot stop screenshots or forwarding.',
      `An uploaded picture or file that is never sent in a message is deleted after ${n.pendingHours} ${n.pendingHours === 1 ? 'hour' : 'hours'}.`,
      `A sign-in ends after ${n.sessionDays} days without use. Ended sessions, and invite and reset links that no longer work (with the record of who joined through them), are deleted ${n.keepEndedDays} days after they end.`,
      `A browser that signed you in is forgotten after ${n.deviceDays} days without use. Counts of wrong passwords are forgotten after ${n.signInCountDays} days with no new try, unless sign-in was closed for too many of them.`,
      'A notice about your account stays until you answer or dismiss it; a new sign-in notice is also deleted when no older session is left.',
      `Messages to the operator are deleted after ${n.contactKeepDays} days. A refused request to join stays until you take it back or the operator deletes it.`,
      'When a group is disbanded or its last member leaves it, its messages and files are deleted.',
      'Taking back (recalling) a message deletes its words, pictures and files for everyone; the line saying it was taken back stays, and its reactions and who it mentioned stay stored. Forwarded copies are not removed. "Delete conversation" deletes it only for you; others still see it.',
      'You can delete your account in Settings \u203a Account. Your display name, password, profile picture, cover photo, "About", two-step sign-in, friends, blocks, notification addresses, remembered browsers, wrong-password counts, account notices, call history and unsent uploads are deleted at once, and every device is signed out.' + (n.encryption ? ' The backup of your keys, the conversation keys sealed to you and what you remembered about other people’s keys are deleted too, and so are your public keys and devices, except as below.' : ''),
      'What remains after you delete your account: your Gom ID (so nobody can take it), the date it was made, your language, look and read receipts choices; how far you had read in one-to-one chats; the lines in conversations saying what you did; which sticker packs you saved; the messages, pictures, files, reactions and pins you sent, under "Deleted account"; the sticker packs you made; the record of the invite you joined through and ended sessions (until their time above); messages to the operator (until their time); your acceptance of the terms; reports about you or by you (until their time above);' + (n.encryption ? ' if you sent encrypted messages, the public keys of your account and devices, marked as retired, so those messages can still be checked; what other people’s devices remember, sealed, about your key;' : '') + ' logs and backups. To delete a message, take it back before deleting your account.',
      'A sticker or pack you delete still shows where it was sent, and its picture stays on the server.',
      'The operator may clear old messages, pictures and files to free space.',
      'Deleted data can stay in backup copies for a while.',
    ] },
    { heading: 'Your rights', items: [
      'You can see and change your name, picture, cover photo and "About", see and sign out your devices, turn off read receipts, and delete your account at any time.',
      'To ask about, correct or delete any other data, write to the operator with the form below.',
    ] },
    { heading: 'When this policy changes', items: [
      'The date at the top changes with it. A big change will be announced in Gom.',
    ] },
  ],
  home: 'Return to Gom',
  sourceHeading: 'Source code',
  sourceLead: 'Gom is open source (AGPL licence): anyone can read what it does with your data, and report bugs or ideas at',
  contactHeading: 'Contact',
  contactLead: (days: number) => `Write to the operator about privacy or anything else. Only the operator can read it, and it is deleted after ${days} days. If you want an answer, leave a way to reach you.`,
  contactBody: 'Message',
  contactReply: 'How to reach you (optional)',
  contactReplyHint: 'Email, phone number or Gom ID',
  contactTrap: 'Leave this empty',
  contactSend: 'Send',
  contactSent: 'Sent. Thank you.',
};

export const privacyIn = { vi, en };
export const privacy: typeof vi = language === 'en' ? en : vi;
