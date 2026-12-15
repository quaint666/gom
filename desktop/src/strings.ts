export type Language = 'vi' | 'en';

/** Vietnamese for a computer set to Vietnamese, English otherwise; `GOM_LANGUAGE` (vi or en) decides when it is set. */
export const pickLanguage = (locale: string, override: string | undefined): Language =>
  override === 'vi' || override === 'en' ? override : locale.toLowerCase().startsWith('vi') ? 'vi' : 'en';

/** The words of what the app shows itself: the tray, the menu, the question on the first close, the server screen and the screen picker. */
export interface Strings {
  trayOpen: string;
  trayNotifications: string;
  trayKeepRunning: string;
  trayChangeServer: string;
  trayQuit: string;
  setupTitle: string;
  setupLead: string;
  setupLabel: string;
  setupHint: string;
  setupSave: string;
  setupErrors: Record<'empty' | 'invalid' | 'insecure', string>;
  closeTitle: string;
  closeDetail: string;
  closeKeep: string;
  closeQuit: string;
  pickerTitle: string;
  pickerScreens: string;
  pickerWindows: string;
  pickerCancel: string;
  soundTitle: string;
  soundApps: string;
  soundNone: string;
  offlineTitle: string;
  offlineLead: string;
  offlineHint: string;
}

export const STRINGS: Record<Language, Strings> = {
  vi: {
    trayOpen: 'Mở Gom',
    trayNotifications: 'Thông báo tin nhắn mới',
    trayKeepRunning: 'Giữ Gom chạy nền khi đóng cửa sổ',
    trayChangeServer: 'Đổi máy chủ…',
    trayQuit: 'Thoát',
    setupTitle: 'Gom · máy chủ',
    setupLead: 'Nhập địa chỉ máy chủ Gom của gia đình bạn.',
    setupLabel: 'Địa chỉ máy chủ',
    setupHint: 'Ví dụ: gom.example.org',
    setupSave: 'Tiếp tục',
    setupErrors: { empty: 'Hãy nhập địa chỉ máy chủ.', invalid: 'Địa chỉ này chưa đúng.', insecure: 'Địa chỉ phải bắt đầu bằng https://.' },
    closeTitle: 'Giữ Gom chạy nền khi đóng cửa sổ?',
    closeDetail: 'Gom sẽ nằm ở khay hệ thống để báo tin nhắn mới. Muốn thoát hẳn: bấm chuột phải vào biểu tượng ở khay và chọn Thoát. Nếu bạn không thấy biểu tượng khay (trên GNOME cần tiện ích AppIndicator), hãy chọn Thoát hẳn. Bạn đổi lại được trong Cài đặt của Gom.',
    closeKeep: 'Giữ chạy nền',
    closeQuit: 'Thoát hẳn',
    pickerTitle: 'Chọn nội dung để chia sẻ',
    pickerScreens: 'Màn hình',
    pickerWindows: 'Cửa sổ',
    pickerCancel: 'Hủy',
    soundTitle: 'Chia sẻ âm thanh từ ứng dụng',
    soundApps: 'Ứng dụng đang phát âm thanh',
    soundNone: 'Không chia sẻ âm thanh',
    offlineTitle: 'Gom · không kết nối được',
    offlineLead: 'Không kết nối được máy chủ',
    offlineHint: 'Gom sẽ tự thử lại. Muốn dùng địa chỉ khác, chọn Đổi máy chủ… trong khay hệ thống hoặc trong menu Gom.',
  },
  en: {
    trayOpen: 'Open Gom',
    trayNotifications: 'Notify about new messages',
    trayKeepRunning: 'Keep Gom running when the window is closed',
    trayChangeServer: 'Change server…',
    trayQuit: 'Quit',
    setupTitle: 'Gom · server',
    setupLead: 'Enter the address of your family\'s Gom server.',
    setupLabel: 'Server address',
    setupHint: 'For example: gom.example.org',
    setupSave: 'Continue',
    setupErrors: { empty: 'Enter the server address.', invalid: 'This address does not look right.', insecure: 'The address must start with https://.' },
    closeTitle: 'Keep Gom running when the window is closed?',
    closeDetail: 'Gom will stay in the system tray to announce new messages. To quit it for good, right-click its tray icon and choose Quit. If you do not see a tray icon (on GNOME it needs the AppIndicator extension), choose Quit for good. You can change this later in Gom\'s Settings.',
    closeKeep: 'Keep running',
    closeQuit: 'Quit for good',
    pickerTitle: 'Choose what to share',
    pickerScreens: 'Screens',
    pickerWindows: 'Windows',
    pickerCancel: 'Cancel',
    soundTitle: 'Share sound from an app',
    soundApps: 'Apps playing sound',
    soundNone: 'No sound',
    offlineTitle: 'Gom · cannot connect',
    offlineLead: 'Cannot reach the server',
    offlineHint: 'Gom keeps trying. To use another address, choose Change server… in the tray or the Gom menu.',
  },
};
