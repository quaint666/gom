namespace Gom.Web;

/// <summary>
/// The words the server itself writes: what a notification says. One place to change a word; each language is an instance of the
/// same shape. The pages' own words (titles included) are in Scripts/strings.
/// </summary>
public sealed class ServerText
{
    public const string DefaultLanguage = "vi";
    public static readonly IReadOnlySet<string> Languages = new HashSet<string> { "vi", "en" };

    public required string NewMessage { get; init; }
    public required string Group { get; init; }
    /// <summary>The announcement channel's name, and so a notification's title for what the owner posts there.</summary>
    public required string Announcements { get; init; }
    /// <summary>What replaces a notification once its message is taken back.</summary>
    public required string Recalled { get; init; }
    /// <summary>A message someone else removed.</summary>
    public required string Removed { get; init; }
    public required string SentSticker { get; init; }
    /// <summary>A group message that names the person told: who wrote and what it says.</summary>
    public required Func<string, string, string> MentionedYou { get; init; }
    /// <summary>A group message that says "@all": who wrote and what it says.</summary>
    public required Func<string, string, string> MentionedAll { get; init; }
    /// <summary>At the level that names nobody, a message that names the person told.</summary>
    public required string MentionedYouUnnamed { get; init; }
    /// <summary>The owner's notification of a request to join: with the name, and without (the "nothing" level).</summary>
    public required Func<string, string> JoinRequest { get; init; }
    public required string JoinRequestUnnamed { get; init; }
    /// <summary>Someone asks to be friends: with their name, and without (the "nothing" level).</summary>
    public required Func<string, string> FriendRequest { get; init; }
    public required string FriendRequestUnnamed { get; init; }
    /// <summary>Someone accepted the request this person sent: with their name, and without.</summary>
    public required Func<string, string> FriendAccepted { get; init; }
    public required string FriendAcceptedUnnamed { get; init; }
    /// <summary>About the person's own account: a new sign-in (with the device's label), and changes to how they sign in.</summary>
    public required Func<string, string> NewSignIn { get; init; }
    public required string PasswordChanged { get; init; }
    public required string PasswordReset { get; init; }
    public required string TwoStepOn { get; init; }
    public required string TwoStepOff { get; init; }
    public required string ResetLinkMade { get; init; }
    /// <summary>News of the person's encryption keys, each with the label of the device that did it.</summary>
    public required Func<string, string> EncryptionDevice { get; init; }
    public required Func<string, string> KeysReplaced { get; init; }
    public required Func<string, string> RecoveryKeyChanged { get; init; }
    /// <summary>A call nobody answered (or that found them busy): the caller's name is the title, at the levels that name people.</summary>
    public required string MissedCall { get; init; }
    public required Func<string, string, string> TalkingIn { get; init; }
    /// <summary>A call ringing on the Android app: the caller's name is the title, at the levels that name people.</summary>
    public required string IncomingCall { get; init; }
    public required string MissedVideoCall { get; init; }
    public required string IncomingVideoCall { get; init; }
    /// <summary>The owner's notification of a message from the privacy page's form.</summary>
    public required string ContactMessage { get; init; }
    public required Func<int, string> SentPictures { get; init; }
    public required Func<int, string> SentFiles { get; init; }
    public required Func<int, int, string> SentPicturesAndFiles { get; init; }
    public required Func<int, string> SentVideos { get; init; }
    /// <summary>Videos with pictures or files: only how many things in all.</summary>
    public required Func<int, string> SentAttachments { get; init; }

    public static readonly ServerText Vi = new()
    {
        NewMessage = "Tin nhắn mới",
        Group = "Nhóm",
        Announcements = "Bảng tin",
        Recalled = "Tin nhắn đã được thu hồi",
        Removed = "Tin nhắn đã bị gỡ",
        SentSticker = "Đã gửi 1 nhãn dán",
        MentionedYou = (name, what) => $"{name} đã nhắc đến bạn: {what}",
        MentionedAll = (name, what) => $"{name} nhắc mọi người: {what}",
        MentionedYouUnnamed = "Có người nhắc đến bạn",
        JoinRequest = name => $"{name} xin tham gia Gom",
        JoinRequestUnnamed = "Có người xin tham gia Gom",
        FriendRequest = name => $"{name} muốn kết bạn với bạn",
        FriendRequestUnnamed = "Có người muốn kết bạn với bạn",
        FriendAccepted = name => $"{name} đã chấp nhận lời mời của bạn",
        FriendAcceptedUnnamed = "Có người đã chấp nhận lời mời của bạn",
        ContactMessage = "Có thư liên hệ mới",
        NewSignIn = device => $"Đăng nhập mới: {device}",
        PasswordChanged = "Mật khẩu của bạn đã được đổi",
        PasswordReset = "Mật khẩu của bạn đã được đặt lại",
        TwoStepOn = "Đã bật xác minh hai bước",
        TwoStepOff = "Đã tắt xác minh hai bước",
        ResetLinkMade = "Có người vừa tạo liên kết đặt lại mật khẩu cho bạn",
        EncryptionDevice = device => $"Thiết bị vừa nhận khóa mã hóa: {device}",
        KeysReplaced = device => $"Khóa mã hóa đã được tạo lại từ đầu: {device}",
        RecoveryKeyChanged = device => $"Khóa khôi phục đã được đổi: {device}",
        MissedCall = "Cuộc gọi nhỡ",
        TalkingIn = (who, room) => $"{who} đang nói chuyện trong {room}",
        IncomingCall = "Cuộc gọi đến",
        MissedVideoCall = "Cuộc gọi video nhỡ",
        IncomingVideoCall = "Cuộc gọi video đến",
        SentPictures = n => $"Đã gửi {n} ảnh",
        SentFiles = n => $"Đã gửi {n} tệp",
        SentPicturesAndFiles = (pictures, files) => $"Đã gửi {pictures} ảnh và {files} tệp",
        SentVideos = n => $"Đã gửi {n} video",
        SentAttachments = n => $"Đã gửi {n} tệp đính kèm",
    };

    public static readonly ServerText En = new()
    {
        NewMessage = "New message",
        Group = "Group",
        Announcements = "Notice board",
        Recalled = "This message was taken back",
        Removed = "This message was removed",
        SentSticker = "Sent a sticker",
        MentionedYou = (name, what) => $"{name} mentioned you: {what}",
        MentionedAll = (name, what) => $"{name} mentioned everyone: {what}",
        MentionedYouUnnamed = "Someone mentioned you",
        JoinRequest = name => $"{name} asks to join Gom",
        JoinRequestUnnamed = "Someone asks to join Gom",
        FriendRequest = name => $"{name} wants to be friends",
        FriendRequestUnnamed = "Someone wants to be friends",
        FriendAccepted = name => $"{name} accepted your request",
        FriendAcceptedUnnamed = "Someone accepted your request",
        ContactMessage = "New message from the contact form",
        NewSignIn = device => $"New sign-in: {device}",
        PasswordChanged = "Your password was changed",
        PasswordReset = "Your password was reset",
        TwoStepOn = "Two-step sign-in was turned on",
        TwoStepOff = "Two-step sign-in was turned off",
        ResetLinkMade = "A password reset link was made for you",
        EncryptionDevice = device => $"A device just received your encryption keys: {device}",
        KeysReplaced = device => $"Your encryption keys were started over: {device}",
        RecoveryKeyChanged = device => $"Your recovery key was changed: {device}",
        MissedCall = "Missed call",
        TalkingIn = (who, room) => $"{who} is talking in {room}",
        IncomingCall = "Incoming call",
        MissedVideoCall = "Missed video call",
        IncomingVideoCall = "Incoming video call",
        SentPictures = n => n == 1 ? "Sent a picture" : $"Sent {n} pictures",
        SentFiles = n => n == 1 ? "Sent a file" : $"Sent {n} files",
        SentPicturesAndFiles = (pictures, files) => $"Sent {Count(pictures, "picture", "pictures")} and {Count(files, "file", "files")}",
        SentVideos = n => n == 1 ? "Sent a video" : $"Sent {n} videos",
        SentAttachments = n => $"Sent {n} attachments",
    };

    /// <summary>A person's language's words; anything unknown reads Vietnamese.</summary>
    public static ServerText For(string? language) => language == "en" ? En : Vi;

    private static string Count(int n, string one, string many) => $"{n} {(n == 1 ? one : many)}";
}
