using System.Globalization;
using System.Text.Json;
using Gom.Web.Auth;
using Gom.Web.Chat;
using Gom.Web.Social;
using Gom.Web.Uploads;

namespace Gom.Web;

/// <summary>
/// The pages. Every page is the same small HTML shell (wwwroot/pages/shell.html); the server fills in which script
/// to run (<c>data-page</c>, read by /js/main.js) and the limits the server holds (<c>data-limits</c>), so a page never types a
/// number the server decides. The files a page loads are then named by their fingerprinted copies (see <see cref="Assets"/>).
/// </summary>
public static class Pages
{
    /// <summary>
    /// The pages' code number, raised by hand only when a change means pages loaded before it can no longer work with this server (an
    /// API changed under them). A page carries the number it was served with (<c>data-limits</c>) and sends it with every request
    /// (<see cref="PageVersionHeader"/>) and on the socket (<c>?page=</c>); a lower one is told "update_required" and reloads. Most
    /// deploys leave it alone: the version in the socket's "ready" moves those pages over when it loses nothing.
    /// </summary>
    public const int PageVersion = 5;
    public const string PageVersionHeader = "Gom-Page-Version";

    /// <summary>The release this server is ("1.0.0", from the repository's VERSION file through the build), shown in Settings.</summary>
    public static readonly string Release = typeof(Pages).Assembly
        .GetCustomAttributes(typeof(System.Reflection.AssemblyInformationalVersionAttribute), false)
        .OfType<System.Reflection.AssemblyInformationalVersionAttribute>().Single().InformationalVersion;

    /// <summary>True for a page that said it is older than <see cref="PageVersion"/>. Saying nothing, or something unreadable, is let through.</summary>
    public static bool TooOld(string? sent) => int.TryParse(sent, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var n) && n < PageVersion;

    /// <summary>An address and the script for it. Its title is set by the script, in the page's language ("Gom" until then).</summary>
    public sealed record Page(string Route, string Name);

    /// <summary>The three places of the one-page shell (Chats, Contacts, Settings) need a session: without one, the server sends the person to sign in.</summary>
    /// <summary>Where "next" may lead: an address on this site (one slash, then no second slash, backslash or space), else the start. The page's own <c>safeNext</c> keeps the same rule.</summary>
    public static string SafeNext(string? next) => next is { Length: > 0 } && System.Text.RegularExpressions.Regex.IsMatch(next, @"^/(?![/\\])[^\s\\]*$") ? next : "/";

    public static bool NeedsSignIn(Page page) => page.Name is "home" or "settings" or "friends";

    /// <summary>
    /// The parts of Settings, each at /settings/{code} (a phone shows one at a time, a wide screen the menu beside it); the owner's two
    /// are only for the owner, whose API checks it again. Scripts/pages/settings.tsx lists the same codes; a test keeps them together.
    /// </summary>
    public static readonly IReadOnlyList<string> SettingsSections = ["profile", "notifications", "appearance", "mystickers", "privacy", "account", "encryption", "invites", "requests", "members", "stickers", "contact", "reports", "storage"];

    /// <summary>
    /// Addresses that moved, kept so old links and bookmarks still land: the owner's pages are parts of Settings, and the one owner's
    /// part became five. An app from before that opens /settings/owner from a notice about a request to join, so it goes there.
    /// </summary>
    public static readonly IReadOnlyDictionary<string, string> Moved = new Dictionary<string, string>
    {
        ["/owner"] = "/settings/invites",
        ["/owner/storage"] = "/settings/storage",
        ["/settings/owner"] = "/settings/requests",
    };

    public static readonly IReadOnlyList<Page> All =
    [
        new("/", "home"),
        new("/c/{id}", "home"),
        new("/sign-in", "signin"),
        // The secret comes after "#" (INV-14); a link made before has it in the path.
        new("/join/{token?}", "join"),
        new("/welcome", "welcome"),
        new("/sign-up", "signup"),
        new("/reset/{token?}", "reset"),
        new("/settings", "settings"),
        // Only the known parts: any other /settings/... is not found.
        new($"/settings/{{section:regex(^({string.Join('|', SettingsSections)})$)}}", "settings"),
        new("/friends", "friends"),
        new("/groups/new", "newgroup"),
        new("/add/{gomId}", "add"),
        new("/privacy", "privacy"),
        new("/terms", "terms"),
        new("/delete-account", "deleteaccount"),
        new("/help", "help"),
        new("/whats-new", "whatsnew"),
    ];

    /// <summary>
    /// The limits a page shows or enforces before asking (a field's maxlength, "at most 60 characters"), as JSON. Some can be
    /// changed in the configuration, so they are read from it, never copied.
    /// </summary>
    public static string Limits(ChatOptions chat, UploadOptions uploads, AuthOptions auth, ContactOptions contact, bool encryption = false, ReportOptions? reports = null, string minApp = AppReleases.LowestServed, Keys.EncryptionOptions? keys = null, Chat.CallOptions? calls = null) => JsonSerializer.Serialize(new
    {
        encryption,
        keyRefreshDays = (keys ?? new()).KeyRefreshDays,
        devicesPerPerson = (keys ?? new()).DevicesPerPerson,
        messageChars = chat.MaxChars,
        attachments = uploads.MaxPerMessage,
        imageBytes = uploads.MaxImageBytes,
        fileBytes = uploads.MaxFileBytes,
        animatedBytes = uploads.MaxAnimatedBytes,
        imagePixels = uploads.MaxPixels,
        animatedFrames = uploads.MaxFrames,
        animatedPixels = uploads.MaxAnimatedPixels,
        imageEdge = uploads.ImageMaxEdge,
        thumbEdge = uploads.ThumbEdge,
        imageQuality = uploads.ImageQuality,
        thumbQuality = uploads.ThumbQuality,
        avatarAnimatedBytes = uploads.MaxAnimatedAvatarBytes,
        videoBytes = uploads.MaxVideoBytes,
        posterBytes = uploads.MaxPosterBytes,
        uploadDailyBytes = uploads.DailyBytes,
        pins = chat.MaxPins,
        roomPeople = (calls ?? new()).RoomPeople,
        nameChars = DisplayName.MaxLength,
        passwordMin = PasswordPolicy.MinLength,
        passwordMinTwoStep = PasswordPolicy.MinLengthTwoStep,
        passwordMax = PasswordPolicy.MaxLength,
        gomIdMin = GomId.MinLength,
        gomIdMax = GomId.MaxLength,
        searchChars = MessageReading.SearchMaxChars, searchResults = MessageReading.SearchLimit,
        quoteChars = Replies.SnippetChars,
        listPreviewChars = ConversationEndpoints.PreviewChars,
        noteChars = SignUpEndpoints.NoteMaxLength,
        aboutChars = About.MaxLength,
        aboutLines = About.MaxLines,
        coverWidth = CoverEndpoints.Width,
        coverHeight = CoverEndpoints.Height,
        inviteDays = LinkEndpoints.MaxInviteDays,
        inviteUses = LinkEndpoints.MaxInviteUses,
        inviteDefaultDays = auth.InviteDays,
        inviteDefaultUses = auth.InviteMaxUses,
        pageVersion = PageVersion,
        termsVersion = Terms.Version,
        // A page inside an older Android app shows the update screen in place of Gom (PLT-39).
        minApp,
        reportNoteChars = Reports.NoteMaxChars,
        reportBefore = Reports.Before,
        reportKeepDays = (reports ?? new ReportOptions()).KeepDays,
        contactChars = ContactEndpoints.MaxChars,
        contactReplyChars = ContactEndpoints.ReplyMaxChars,
        contactKeepDays = contact.KeepDays,
        // What Gom deletes by itself, as the privacy page says it.
        pendingHours = Math.Max(1, uploads.PendingHours),
        sessionDays = auth.SessionDays,
        keepEndedDays = auth.KeepEndedDays,
        deviceDays = DeviceCookie.Days,
        signInCountDays = SignInAttempts.KeepDays,
        signInTries = SignInAttempts.Most,
        disappearChoices = Chat.Disappearing.Choices,
        stickerPackChars = Chat.StickerPacks.NameChars,
        stickerPacksPerPerson = Chat.StickerPacks.PerPerson,
        stickersPerPack = Chat.StickerPacks.PerPack,
        stickerBytes = Chat.StickerPacks.MaxBytes,
    });

    /// <summary>The shell made into one page, each value escaped for HTML text or a quoted attribute.</summary>
    public static string Render(string shell, Page page, string limits, SiteOptions site, string appPackage) => shell
        .Replace("{page}", Escape(page.Name), StringComparison.Ordinal)
        .Replace("{limits}", Escape(limits), StringComparison.Ordinal)
        .Replace("{operator}", Escape(site.OperatorName()), StringComparison.Ordinal)
        .Replace("{source}", Escape(site.Source()), StringComparison.Ordinal)
        .Replace("{proxy}", Escape(site.ProxyName()), StringComparison.Ordinal)
        .Replace("{backupDays}", site.BackupDays(), StringComparison.Ordinal)
        .Replace("{version}", Escape(Release), StringComparison.Ordinal)
        .Replace("{appPackage}", Escape(appPackage), StringComparison.Ordinal);

    // Only what HTML needs (WebUtility.HtmlEncode would also write "·" as "&#183;").
    private static string Escape(string text) =>
        text.Replace("&", "&amp;", StringComparison.Ordinal).Replace("<", "&lt;", StringComparison.Ordinal)
            .Replace(">", "&gt;", StringComparison.Ordinal).Replace("\"", "&quot;", StringComparison.Ordinal);
}

/// <summary>About the site itself, as its public pages say it (configuration section "Site").</summary>
public sealed class SiteOptions
{
    /// <summary>
    /// Who runs this Gom, named in the privacy policy (Google Play wants the policy to say who is behind the app). Empty: the policy
    /// says "the person who runs this site". Configuration only: the repository is public.
    /// </summary>
    public string Operator { get; set; } = "";

    /// <summary>
    /// Where this Gom's source code and bug reports are (Settings, the privacy page and the welcome page link to it). Only an https
    /// address is shown; empty hides the link, so a copy run by someone else can point at its own repository or at none.
    /// </summary>
    public string SourceUrl { get; set; } = "";

    /// <summary>
    /// A service in front of this Gom that can read its traffic (it ends the TLS), named in the privacy policy. Empty: the policy
    /// says nothing of one.
    /// </summary>
    public string Proxy { get; set; } = "";

    /// <summary>The most days deleted data stays in this server's backups, said in the privacy policy. 0: the policy gives no number.</summary>
    public int BackupKeepDays { get; set; }

    // What a page and GET /api/client both say (PLT-42), from here only.
    public string OperatorName() => Operator.Trim();

    public string ProxyName() => Proxy.Trim();

    public string BackupDays() => BackupKeepDays > 0 ? BackupKeepDays.ToString(CultureInfo.InvariantCulture) : "";

    /// <summary>The address to show, or empty when there is none or it is not https.</summary>
    public string Source() => Uri.TryCreate(SourceUrl.Trim(), UriKind.Absolute, out var u) && u.Scheme == Uri.UriSchemeHttps ? u.AbsoluteUri : "";
}
