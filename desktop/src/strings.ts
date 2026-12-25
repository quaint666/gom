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
  trayStartAtLogin: string;
  trayMute: string;
  trayHangUp: string;
  callIncoming: string;
  callIncomingVideo: string;
  callAnswer: string;
  callDecline: string;
  menuReport: string;
  reportTitle: string;
  reportDetail: string;
  reportLogs: string;
  reportIssues: string;
  reportCancel: string;
  trayQuit: string;
  menuEdit: string;
  menuUndo: string;
  menuRedo: string;
  menuCut: string;
  menuCopy: string;
  menuPaste: string;
  menuDelete: string;
  menuSelectAll: string;
  menuView: string;
  menuReload: string;
  menuActualSize: string;
  menuZoomIn: string;
  menuZoomOut: string;
  menuFullScreen: string;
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
  offlineNetworkTitle: string;
  offlineNetworkLead: string;
  offlineServerTitle: string;
  offlineServerLead: string;
  offlineRetry: string;
  /** The status line while waiting: `{n}` is the seconds left. */
  offlineWaiting: string;
  offlineTrying: string;
}

export const STRINGS: Record<Language, Strings> = {
  vi: {
    trayOpen: 'Mở Gom',
    trayNotifications: 'Thông báo tin nhắn mới',
    trayKeepRunning: 'Giữ Gom chạy nền khi đóng cửa sổ',
    trayChangeServer: 'Đổi máy chủ…',
    trayStartAtLogin: 'Mở Gom khi đăng nhập',
    trayMute: 'Tắt mic',
    trayHangUp: 'Kết thúc cuộc gọi',
    callIncoming: 'Cuộc gọi đến',
    callIncomingVideo: 'Cuộc gọi video đến',
    callAnswer: 'Trả lời',
    callDecline: 'Từ chối',
    menuReport: 'Báo lỗi…',
    reportTitle: 'Báo lỗi cho Gom',
    reportDetail: 'Gom ghi lại các sự kiện của chính nó (phiên bản, lỗi, tiến trình bị dừng), không ghi nội dung tin nhắn, tên hay địa chỉ. Mở thư mục nhật ký để đính kèm tệp, và mở trang báo lỗi để mô tả điều đã xảy ra. Không có gì được gửi đi tự động.',
    reportLogs: 'Mở thư mục nhật ký',
    reportIssues: 'Mở trang báo lỗi',
    reportCancel: 'Hủy',
    trayQuit: 'Thoát',
    menuEdit: 'Sửa',
    menuUndo: 'Hoàn tác',
    menuRedo: 'Làm lại',
    menuCut: 'Cắt',
    menuCopy: 'Sao chép',
    menuPaste: 'Dán',
    menuDelete: 'Xóa',
    menuSelectAll: 'Chọn tất cả',
    menuView: 'Xem',
    menuReload: 'Tải lại',
    menuActualSize: 'Cỡ thật',
    menuZoomIn: 'Phóng to',
    menuZoomOut: 'Thu nhỏ',
    menuFullScreen: 'Toàn màn hình',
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
    offlineTitle: 'Gom: mất kết nối',
    offlineNetworkTitle: 'Chưa có mạng',
    offlineNetworkLead: 'Gom cần mạng để mở tin nhắn. Kiểm tra kết nối rồi thử lại.',
    offlineServerTitle: 'Gom đang nghỉ một chút',
    offlineServerLead: 'Máy chủ chưa trả lời, có thể đang bảo trì.',
    offlineRetry: 'Thử lại',
    offlineWaiting: 'Tự thử lại sau {n} giây',
    offlineTrying: 'Đang thử lại…',
  },
  en: {
    trayOpen: 'Open Gom',
    trayNotifications: 'Notify about new messages',
    trayKeepRunning: 'Keep Gom running when the window is closed',
    trayChangeServer: 'Change server…',
    trayStartAtLogin: 'Start Gom when I sign in',
    trayMute: 'Mute microphone',
    trayHangUp: 'Hang up',
    callIncoming: 'Incoming call',
    callIncomingVideo: 'Incoming video call',
    callAnswer: 'Answer',
    callDecline: 'Decline',
    menuReport: 'Report a problem…',
    reportTitle: 'Report a problem with Gom',
    reportDetail: 'Gom keeps a log of its own events (the version, errors, a process that ended), never message words, names or addresses. Open the log folder to attach the file, and the issues page to say what happened. Nothing is sent by itself.',
    reportLogs: 'Open the log folder',
    reportIssues: 'Open the issues page',
    reportCancel: 'Cancel',
    trayQuit: 'Quit',
    menuEdit: 'Edit',
    menuUndo: 'Undo',
    menuRedo: 'Redo',
    menuCut: 'Cut',
    menuCopy: 'Copy',
    menuPaste: 'Paste',
    menuDelete: 'Delete',
    menuSelectAll: 'Select all',
    menuView: 'View',
    menuReload: 'Reload',
    menuActualSize: 'Actual size',
    menuZoomIn: 'Zoom in',
    menuZoomOut: 'Zoom out',
    menuFullScreen: 'Full screen',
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
    offlineTitle: 'Gom: no connection',
    offlineNetworkTitle: 'No connection',
    offlineNetworkLead: 'Gom needs a network to open your messages. Check your connection and try again.',
    offlineServerTitle: 'Gom is taking a short rest',
    offlineServerLead: 'The server is not answering. It may be down for maintenance.',
    offlineRetry: 'Try again',
    offlineWaiting: 'Trying again in {n} s',
    offlineTrying: 'Trying again…',
  },
};
