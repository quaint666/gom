/**
 * The words only the Android app shows, so that no browser downloads them (build.mjs, the main script's limit). They are written into
 * the app's Kotlin beside vi.ts and en.ts (kotlin/words.ts): a section of a name those have takes these lines too.
 */
export const vi = {
  app: {
    phoneUnsupported: 'Điện thoại này không nhận được thông báo.',
    phoneNoService: 'Điện thoại này không có dịch vụ thông báo đẩy, nên Gom không gửi thông báo đến đây được.',
    phoneBlocked: 'Thông báo của Gom đang bị chặn trên điện thoại này. Hãy cho phép thông báo trong cài đặt của Android, rồi quay lại đây.',
    phoneChannelOff: 'Một loại thông báo của Gom đang bị tắt trong cài đặt của Android.',
    phoneBubblesOff: 'Bong bóng trò chuyện đang tắt trong cài đặt của điện thoại.',
    phoneSettings: 'Mở cài đặt của Android',
    phoneFailed: 'Không bật được thông báo. Hãy thử lại.',
    replyWaits: 'chưa gửi, Gom sẽ gửi khi bạn mở lại',
    keyByHand: 'Sao chép khóa rồi tự dán vào trình quản lý mật khẩu của bạn, hoặc chép ra giấy.',
    keySaved: 'Đã lưu khóa vào trình quản lý mật khẩu.',
    keyNotSaved: 'Chưa lưu được vào trình quản lý mật khẩu.',
    keyNoManager: 'Điện thoại này không có trình quản lý mật khẩu nào dùng được.',
    keyFromManager: 'Lấy khóa từ trình quản lý mật khẩu',
    keyNoneSaved: 'Không lấy được khóa nào từ trình quản lý mật khẩu.',
    offlineNetworkTitle: 'Chưa có mạng',
    offlineNetworkText: 'Gom cần mạng để mở tin nhắn. Kiểm tra kết nối rồi thử lại.',
    offlineServerTitle: 'Gom đang nghỉ một chút',
    offlineServerText: 'Máy chủ chưa trả lời, có thể đang bảo trì.',
    offlineRetryIn: (seconds: number) => `Tự thử lại sau ${seconds} giây`,
    offlineTrying: 'Đang thử lại…',
  },
  settings: {
    /** Under an owner's row of the Android app's Settings whose part is the web's. */
    opensInBrowser: 'Mở trong trình duyệt',
  },
};

export const en: typeof vi = {
  app: {
    phoneUnsupported: 'This phone cannot receive notifications.',
    phoneNoService: 'This phone has no push service, so Gom cannot send notifications here.',
    phoneBlocked: 'Notifications from Gom are blocked on this phone. Allow them in Android’s settings, then come back here.',
    phoneChannelOff: 'One kind of Gom’s notifications is turned off in Android’s settings.',
    phoneBubblesOff: 'Chat bubbles are turned off in the phone’s settings.',
    phoneSettings: 'Open Android’s settings',
    phoneFailed: 'Could not turn notifications on. Try again.',
    replyWaits: 'not sent, Gom sends it when you open the app',
    keyByHand: 'Copy the key and paste it into your password manager yourself, or write it down.',
    keySaved: 'The key is saved in your password manager.',
    keyNotSaved: 'Not saved to the password manager.',
    keyNoManager: 'This phone has no password manager Gom can use.',
    keyFromManager: 'Get the key from your password manager',
    keyNoneSaved: 'No key could be taken from the password manager.',
    offlineNetworkTitle: 'No connection',
    offlineNetworkText: 'Gom needs a network to open your messages. Check your connection and try again.',
    offlineServerTitle: 'Gom is taking a short rest',
    offlineServerText: 'The server is not answering. It may be down for maintenance.',
    offlineRetryIn: (seconds: number) => seconds === 1 ? `Trying again in ${seconds} second` : `Trying again in ${seconds} seconds`,
    offlineTrying: 'Trying again…',
  },
  settings: {
    /** Under an owner's row of the Android app's Settings whose part is the web's. */
    opensInBrowser: 'Opens in the browser',
  },
};
