using System.Buffers.Text;
using System.Text.Json;
using Gom.Web.Chat.Live;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Gom.Web.Push;

/// <summary>Hands one encrypted push to a push service; answers its HTTP status. Tests put a fake in its place.</summary>
public interface IPushTransport
{
    Task<int> SendAsync(string endpoint, IReadOnlyDictionary<string, string> headers, byte[] body, CancellationToken ct);
}

/// <summary>The real one: a POST, no redirects followed (a push service has no reason to send one), a short timeout.</summary>
public sealed class HttpPushTransport(IHttpClientFactory clients) : IPushTransport
{
    public const string Client = "push";

    public async Task<int> SendAsync(string endpoint, IReadOnlyDictionary<string, string> headers, byte[] body, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, endpoint) { Content = new ByteArrayContent(body) };
        request.Content.Headers.ContentType = new("application/octet-stream");
        foreach (var (name, value) in headers)
            if (!request.Headers.TryAddWithoutValidation(name, value)) request.Content.Headers.TryAddWithoutValidation(name, value);
        using var response = await clients.CreateClient(Client).SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct);
        return (int)response.StatusCode;
    }
}

/// <summary>
/// Sends the notifications for each message on the queue, off the request path (devices side by side, one device in order,
/// <see cref="DeviceLanes"/>): to every registered device of
/// every member who is told (not the writer, not someone who muted the conversation or joined after the message, not an ended
/// session or a disabled account). A device whose push service says it is gone (404, 410) is forgotten; any other failure is logged
/// and that notification is lost. Nothing is retried.
/// </summary>
public sealed class PushSender(PushQueue queue, IServiceScopeFactory scopes, IPushTransport transport, IOptions<PushOptions> options,
    IFcmTransport fcm, FcmAccount account, TimeProvider clock, ILogger<PushSender> log, ConnectionRegistry open, IPushHold hold,
    NotifiedApps notified) : BackgroundService
{
    private readonly PushOptions _o = options.Value;
    private readonly DeviceLanes _lanes = new(options.Value.QueueSize);

    /// <summary>FCM keeps a message for a phone that is off at most four weeks.</summary>
    private const int FcmMaxTtl = 2_419_200;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!queue.Enabled) return;
        await foreach (var job in queue.Reader.ReadAllAsync(stoppingToken))
        {
            // Not waited for: the next job starts while this one's sends are still out.
            try { await StartAsync(job, [], stoppingToken); }
            catch (Exception e) when (!stoppingToken.IsCancellationRequested) { log.LogWarning(e, "notifications for a message failed"); }
            await _lanes.Room(stoppingToken);
        }
    }

    /// <summary>Sends one message's notifications and waits for them. Public so a test can wait for it instead of the background loop.</summary>
    public async Task DeliverAsync(PushJob job, CancellationToken ct)
    {
        var sends = new List<Task>();
        await StartAsync(job, sends, ct);
        await Task.WhenAll(sends);
    }

    /// <param name="held">Null for a job as it comes. Else the people it was held for, looked at again: only those who have not read it.</param>
    private async Task StartAsync(PushJob job, List<Task> sends, CancellationToken ct, Guid[]? held = null)
    {
        using var scope = scopes.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<GomDbContext>();
        var now = clock.GetUtcNow();
        if (job.JoinRequest || job.Contact) { await TellOwnerAsync(db, sends, job, now, ct); return; }
        if (job.Account is { } about) { await TellAccountAsync(sends, about, now, ct); return; }
        if (job.ReadOn is { } apps) { await TellReadAsync(db, sends, job, apps, ct); return; }
        if (job.MissedCall) { await TellMissedAsync(db, sends, job, now, ct); return; }
        if (job.TalkRoom is not null) { await TellTalkAsync(db, sends, job, now, ct); return; }
        if (job.Friend != FriendEvent.None) { await TellFriendAsync(db, sends, job, now, ct); return; }
        var found = await db.Conversations.AsNoTracking().Where(c => c.Id == job.ConversationId)
            .Select(c => new { c.Kind, c.Title, c.ParentId, Group = db.Conversations.Where(g => g.Id == c.ParentId).Select(g => g.Title).FirstOrDefault() })
            .SingleOrDefaultAsync(ct);
        if (found is null) return;
        // A thread is told of as its group is, under both names.
        var chat = found.ParentId is null ? new { found.Kind, found.Title } : new { Kind = ConversationKind.Group, Title = (string?)ThreadTitle(found.Title, found.Group) };

        // Someone with Gom open may be reading it there right now: theirs waits, and is dropped if they did (NOT-18). Not a recall
        // or a mention added later, which stay up after the chat is read.
        Guid[] waiting = [];
        if (held is null && _o.HoldSeconds > 0 && !job.Recalled && !job.OnlyMentioned)
        {
            var others = await db.Members.Where(m => m.ConversationId == job.ConversationId && m.UserId != job.SenderId).Select(m => m.UserId).ToListAsync(ct);
            waiting = others.Where(person => open.For(person).Length > 0).ToArray();
            if (waiting.Length > 0) sends.Add(AfterHoldAsync(job, waiting, ct));
        }
        if (held is not null && !await db.Messages.AnyAsync(m => m.Id == job.MessageId && m.DeletedAt == null, ct)) return;   // taken back meanwhile

        // Nobody is told of anything by someone they blocked. A member who muted the conversation is still told of a message that names them.
        var named = job.Mentioned?.ToArray() ?? [];
        var onlyNamed = job.OnlyMentioned;
        // A thread tells those who wrote in it and those it names; its group's mute covers it (THR-6).
        var parent = found.ParentId;
        var everyoneNamed = job.MentionsAll;
        var told =
            from m in db.Members
            where m.ConversationId == job.ConversationId && m.UserId != job.SenderId && m.JoinedSeq < job.Seq
                && !waiting.Contains(m.UserId) && (held == null || (held.Contains(m.UserId) && m.LastReadSeq < job.Seq))
                && (!onlyNamed || named.Contains(m.UserId))
                && !db.Blocks.Any(b => b.BlockerId == m.UserId && b.BlockedId == job.SenderId)
                && (parent == null || everyoneNamed || named.Contains(m.UserId) || db.Messages.Any(x => x.ConversationId == job.ConversationId && x.SenderId == m.UserId))
                && (named.Contains(m.UserId) || db.Members.Any(o => o.ConversationId == (parent ?? m.ConversationId) && o.UserId == m.UserId
                    && !o.Muted && (o.MutedUntil == null || o.MutedUntil <= now)))
            join u in db.Users.Unlocked() on m.UserId equals u.Id
            join s in db.Sessions on m.UserId equals s.UserId
            where s.RevokedAt == null && s.ExpiresAt > now
            select new { Session = s.Id, u.Language, Person = m.UserId, m.WordsHidden };
        // Only a device that showed the words has anything to take back.
        var data = new Dictionary<string, string> { ["t"] = job.Recalled ? "recall" : "message", ["c"] = job.ConversationId.ToString(), ["m"] = job.MessageId.ToString() };
        // A mention added later: the app keeps its notification when the chat is only read (NOT-17).
        if (job.OnlyMentioned) data["keep"] = "1";
        // A plain message's notification is one the app is later told to close; a kept one (NOT-17) is not.
        await TellAppsAsync(db, sends, told.Select(t => t.Session), onlyWords: job.Recalled, data, high: !job.Recalled, ct,
            closable: job.Recalled || job.OnlyMentioned ? null : job.ConversationId);
        if (!_o.Enabled) return;
        var devices = await (
            from t in told
            join p in db.PushSubscriptions on t.Session equals p.SessionId
            where !job.Recalled || p.Level == PushLevel.Words
            select new { p.Id, p.Endpoint, p.P256dh, p.Auth, p.Level, t.Language, t.Person, t.WordsHidden }).AsNoTracking().ToListAsync(ct);
        if (devices.Count == 0) return;

        var topic = Base64Url.EncodeToString(job.ConversationId.ToByteArray());   // 22 characters: RFC 8030 allows up to 32
        foreach (var d in devices)
        {
            // In the language of the person the device belongs to.
            var say = ServerText.For(d.Language);
            var mention = job.MentionOf(d.Person);
            // Words the person hid are not given away, whatever their device's level (MSG-51).
            var shows = d.Level == PushLevel.Words && !d.WordsHidden;
            var (title, body) = Words(job, chat.Kind, chat.Title, say, shows, mention);
            // An encrypted message has no words here. A browser that may show them is told to fetch and open it (E2E-62), with how many
            // characters to show and what to call a sticker; the push itself carries none (E2E-42).
            var open = job.Sealed && shows ? SealedNote.For(job, chat.Kind, say, mention) : null;
            object payload = job.Recalled ? new { c = job.ConversationId, m = job.MessageId, title, body = job.Removed ? say.Removed : say.Recalled, recalled = true }
                // `s` is the message's number: the browser tells the server it has it ("delivered").
                : d.Level == PushLevel.Nothing ? new { c = job.ConversationId, m = job.MessageId, s = job.Seq, title = "Gom", body = NamelessWords(say, mention), recalled = false, keep = job.OnlyMentioned }
                : new { c = job.ConversationId, m = job.MessageId, s = job.Seq, title, body, recalled = false, keep = job.OnlyMentioned, @sealed = open };
            await SendAsync(sends, d.Id, d.Endpoint, d.P256dh, d.Auth, payload, job.Recalled ? "normal" : "high", topic, now, ct);
        }
    }

    /// <summary>
    /// What a browser is told of an encrypted message it may open. In a group also what stands before the words once it has them:
    /// who wrote (<c>plain</c>), and for a message that names the person, that it does (<c>lead</c>, <c>named</c>), which the browser
    /// says only if the opened words hold the name (MSG-23).
    /// </summary>
    private sealed record SealedNote(int chars, string sticker, string? plain = null, string? lead = null, string? named = null)
    {
        public static SealedNote For(PushJob job, ConversationKind kind, ServerText say, Mention mention) =>
            kind != ConversationKind.Group ? new(Chat.Replies.SnippetChars, say.SentSticker)
            : new(Chat.Replies.SnippetChars, say.SentSticker, Lead(job, say, Mention.None),
                mention == Mention.None ? null : Lead(job, say, mention), mention switch { Mention.You => "you", Mention.All => "all", _ => null });

        private static string Lead(PushJob job, ServerText say, Mention mention) => mention switch
        {
            Mention.You => say.MentionedYou(job.SenderName, ""),
            Mention.All => say.MentionedAll(job.SenderName, ""),
            _ => $"{job.SenderName}: ",
        };
    }

    /// <summary>A held notification: waits, then looks again. Nobody awaits the loop's copy, so a failure is logged here.</summary>
    private async Task AfterHoldAsync(PushJob job, Guid[] people, CancellationToken ct)
    {
        try
        {
            await hold.Wait(TimeSpan.FromSeconds(_o.HoldSeconds), ct);
            var sends = new List<Task>();
            await StartAsync(job, sends, ct, people);
            await Task.WhenAll(sends);
        }
        catch (Exception e) when (!ct.IsCancellationRequested) { log.LogWarning(e, "a held notification failed"); }
    }

    /// <summary>Read elsewhere: each app woken for this chat closes its notification. Data only and normal priority: it shows nothing.</summary>
    private async Task TellReadAsync(GomDbContext db, List<Task> sends, PushJob job, IReadOnlyList<Guid> devices, CancellationToken ct)
    {
        if (!account.Enabled) return;
        var data = new Dictionary<string, string> { ["t"] = "read", ["c"] = job.ConversationId.ToString(), ["s"] = job.Seq.ToString(System.Globalization.CultureInfo.InvariantCulture) };
        var apps = await db.FcmDevices.Where(d => devices.Contains(d.Id)).Select(d => new { d.Id, d.Token }).AsNoTracking().ToListAsync(ct);
        foreach (var app in apps)
            await _lanes.Add(sends, app.Id, () => SendAppAsync(app.Id, app.Token, data, high: false, ct), ct);
    }

    /// <summary>
    /// Talk began in a room (THR-20): every member but the one who began it, unless they muted the group or blocked that person,
    /// hears of it once and quietly. Their apps ask for the words (<c>GET /api/push/notice</c>).
    /// </summary>
    private async Task TellTalkAsync(GomDbContext db, List<Task> sends, PushJob job, DateTimeOffset now, CancellationToken ct)
    {
        var told =
            from m in db.Members
            where m.ConversationId == job.ConversationId && m.UserId != job.SenderId && !m.Muted && (m.MutedUntil == null || m.MutedUntil <= now)
                && !db.Blocks.Any(b => b.BlockerId == m.UserId && b.BlockedId == job.SenderId)
            join u in db.Users.Unlocked() on m.UserId equals u.Id
            join s in db.Sessions on m.UserId equals s.UserId
            where s.RevokedAt == null && s.ExpiresAt > now
            select new { Session = s.Id, u.Language };
        var data = new Dictionary<string, string> { ["t"] = "message", ["c"] = job.ConversationId.ToString(), ["m"] = job.MessageId.ToString() };
        await TellAppsAsync(db, sends, told.Select(t => t.Session), onlyWords: false, data, high: true, ct, closable: job.ConversationId);
        if (!_o.Enabled) return;
        var title = await db.Conversations.Where(c => c.Id == job.ConversationId).Select(c => c.Title).SingleOrDefaultAsync(ct);
        var devices = await (
            from t in told
            join p in db.PushSubscriptions on t.Session equals p.SessionId
            select new { p.Id, p.Endpoint, p.P256dh, p.Auth, p.Level, t.Language }).AsNoTracking().ToListAsync(ct);
        var topic = Base64Url.EncodeToString(job.ConversationId.ToByteArray());
        foreach (var d in devices)
        {
            var say = ServerText.For(d.Language);
            var (head, body) = d.Level == PushLevel.Nothing ? ("Gom", say.NewMessage) : (title ?? "Gom", say.TalkingIn(job.SenderName, job.TalkRoom!));
            await SendAsync(sends, d.Id, d.Endpoint, d.P256dh, d.Auth, new { c = job.ConversationId, m = job.MessageId, s = job.Seq, title = head, body, recalled = false, quiet = true }, "normal", topic, now, ct);
        }
    }

    /// <summary>
    /// A missed call: the person called hears of it on every browser, even in a muted chat (mute is for messages; docs/voice-calls.md,
    /// decision 7), at their level ("nothing" names nobody). A tap opens the chat, as a message's does. Their apps heard already: the
    /// call's own "stopped ringing" push says it was missed (<see cref="CallPusher"/>).
    /// </summary>
    private async Task TellMissedAsync(GomDbContext db, List<Task> sends, PushJob job, DateTimeOffset now, CancellationToken ct)
    {
        if (!_o.Enabled) return;
        var devices = await (
            from m in db.Members
            where m.ConversationId == job.ConversationId && m.UserId != job.SenderId
            join u in db.Users.Unlocked() on m.UserId equals u.Id
            join s in db.Sessions on m.UserId equals s.UserId
            where s.RevokedAt == null && s.ExpiresAt > now
            join p in db.PushSubscriptions on s.Id equals p.SessionId
            select new { p.Id, p.Endpoint, p.P256dh, p.Auth, p.Level, u.Language }).AsNoTracking().ToListAsync(ct);
        var topic = Base64Url.EncodeToString(job.ConversationId.ToByteArray());
        foreach (var d in devices)
        {
            var say = ServerText.For(d.Language);
            var title = d.Level == PushLevel.Nothing ? "Gom" : job.SenderName;
            await SendAsync(sends, d.Id, d.Endpoint, d.P256dh, d.Auth, new { c = job.ConversationId, m = job.MessageId, title, body = job.VideoCall ? say.MissedVideoCall : say.MissedCall, recalled = false }, "high", topic, now, ct);
        }
    }

    /// <summary>
    /// Something about the person's own account. A browser gets the words and the time (which it writes in its own time zone); an
    /// app gets the kind, the notice and the time, never a device's name (NOT-11), and words it itself.
    /// </summary>
    private async Task TellAccountAsync(List<Task> sends, AccountPush about, DateTimeOffset now, CancellationToken ct)
    {
        var at = about.At.ToString("O", System.Globalization.CultureInfo.InvariantCulture);
        if (account.Enabled)
        {
            var data = new Dictionary<string, string> { ["t"] = "account", ["kind"] = Auth.AccountNotices.Name(about.Kind), ["n"] = about.Notice.ToString(), ["at"] = at };
            foreach (var app in about.Devices.Apps)
                await _lanes.Add(sends, app.Id, () => SendAppAsync(app.Id, app.Token, data, high: true, ct), ct);
        }
        if (!_o.Enabled) return;
        var body = Auth.AccountNotices.Words(ServerText.For(about.Devices.Language), about.Kind, about.Device);
        var topic = Base64Url.EncodeToString(about.Notice.ToByteArray());   // its own: no later one takes its place
        foreach (var d in about.Devices.Browsers)
            await SendAsync(sends, d.Id, d.Endpoint, d.P256dh, d.Auth, new { c = "", title = "Gom", body, at, n = about.Notice, open = "" }, "high", topic, now, ct);
    }

    /// <summary>
    /// A friend request, or the acceptance of one: every device of the person told hears of it, at their level ("nothing" names nobody);
    /// a tap opens Contacts. A muted conversation has nothing to do with it. Their Android apps are told as ids only
    /// (<c>t</c> "friend", <c>kind</c> "request" or "accepted"), and ask <c>GET /api/push/notice</c> for the words.
    /// </summary>
    private async Task TellFriendAsync(GomDbContext db, List<Task> sends, PushJob job, DateTimeOffset now, CancellationToken ct)
    {
        var kind = job.Friend == FriendEvent.Request ? "request" : "accepted";
        var told =
            from u in db.Users.Unlocked()
            where u.Id == job.Told
            join s in db.Sessions on u.Id equals s.UserId
            where s.RevokedAt == null && s.ExpiresAt > now
            select new { Session = s.Id, u.Language };
        await TellAppsAsync(db, sends, told.Select(t => t.Session), onlyWords: false, new() { ["t"] = "friend", ["kind"] = kind }, high: false, ct);
        if (!_o.Enabled) return;
        var devices = await (
            from t in told
            join p in db.PushSubscriptions on t.Session equals p.SessionId
            select new { p.Id, p.Endpoint, p.P256dh, p.Auth, p.Level, t.Language }).AsNoTracking().ToListAsync(ct);
        foreach (var d in devices)
        {
            var say = ServerText.For(d.Language);
            var named = d.Level != PushLevel.Nothing;
            var body = job.Friend == FriendEvent.Request
                ? (named ? say.FriendRequest(job.SenderName) : say.FriendRequestUnnamed)
                : (named ? say.FriendAccepted(job.SenderName) : say.FriendAcceptedUnnamed);
            await SendAsync(sends, d.Id, d.Endpoint, d.P256dh, d.Auth, new { c = "", title = "Gom", body, open = "friends" }, "normal", "friends", now, ct);
        }
    }

    /// <summary>
    /// Someone asked to join, or wrote from the privacy page: the owner's devices are told, at their level ("nothing" names nobody; a
    /// contact message never carries its words); a tap opens the owner's page.
    /// </summary>
    private async Task TellOwnerAsync(GomDbContext db, List<Task> sends, PushJob job, DateTimeOffset now, CancellationToken ct)
    {
        var owners =
            from u in db.Users.Unlocked()
            where u.IsOwner
            join s in db.Sessions on u.Id equals s.UserId
            where s.RevokedAt == null && s.ExpiresAt > now
            select new { Session = s.Id, u.Language };
        await TellAppsAsync(db, sends, owners.Select(o => o.Session), onlyWords: false, new() { ["t"] = "owner", ["kind"] = job.Contact ? "contact" : "join" }, high: false, ct);
        if (!_o.Enabled) return;
        var devices = await (
            from o in owners
            join p in db.PushSubscriptions on o.Session equals p.SessionId
            select new { p.Id, p.Endpoint, p.P256dh, p.Auth, p.Level, o.Language }).AsNoTracking().ToListAsync(ct);
        foreach (var d in devices)
        {
            var say = ServerText.For(d.Language);
            var body = job.Contact ? say.ContactMessage : d.Level == PushLevel.Nothing ? say.JoinRequestUnnamed : say.JoinRequest(job.SenderName);
            await SendAsync(sends, d.Id, d.Endpoint, d.P256dh, d.Auth, new { c = "", title = "Gom", body, open = job.Contact ? "contact" : "owner" }, "normal", job.Contact ? "contact" : "join-requests", now, ct);
        }
    }

    /// <summary>
    /// The Android apps on these sessions (FCM; docs/voice-calls.md, decision 43): data only, which conversation and message, never a name
    /// or words; the app fetches the message with its session and words the notification at its own level. A device FCM says is gone is
    /// forgotten; nothing is retried.
    /// </summary>
    private async Task TellAppsAsync(GomDbContext db, List<Task> sends, IQueryable<Guid> sessions, bool onlyWords, Dictionary<string, string> data, bool high, CancellationToken ct, Guid? closable = null)
    {
        if (!account.Enabled) return;
        var apps = await db.FcmDevices.Where(d => sessions.Contains(d.SessionId) && (!onlyWords || d.Level == PushLevel.Words))
            .Join(db.Sessions, d => d.SessionId, s => s.Id, (d, s) => new { d.Id, d.Token, d.SessionId, s.UserId }).AsNoTracking().ToListAsync(ct);
        foreach (var app in apps)
        {
            if (closable is { } conversation) notified.Add(app.UserId, conversation, app.Id, app.SessionId);
            await _lanes.Add(sends, app.Id, () => SendAppAsync(app.Id, app.Token, data, high, ct), ct);
        }
    }

    private async Task SendAppAsync(Guid id, string token, Dictionary<string, string> data, bool high, CancellationToken ct)
    {
        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(TimeSpan.FromSeconds(_o.TimeoutSeconds));
            var result = await fcm.SendAsync(token, data, Math.Min(_o.TtlSeconds, FcmMaxTtl), high, timeout.Token);
            if (result.Gone) await ForgetAsync(db => db.FcmDevices.Where(d => d.Id == id), ct);
            else if (result.Status is < 200 or >= 300) { Failed("fcm"); log.LogWarning("FCM answered {Status}", result.Status); }
        }
        catch (Exception e) when (!ct.IsCancellationRequested)
        {
            Failed("fcm");
            log.LogWarning("FCM push failed: {Error}", e.GetType().Name);
        }
    }

    /// <summary>Takes a gone device out, on a context of its own: sends run side by side, after their job's context is done.</summary>
    private async Task ForgetAsync<T>(Func<GomDbContext, IQueryable<T>> device, CancellationToken ct) where T : class
    {
        using var scope = scopes.CreateScope();
        await device(scope.ServiceProvider.GetRequiredService<GomDbContext>()).ExecuteDeleteAsync(ct);
    }

    private static void Failed(string via) => Telemetry.PushFailed.Add(1, new KeyValuePair<string, object?>("via", via));

    /// <summary>Encrypts and hands one notification to one device's push service; forgets a device its service says is gone.</summary>
    private Task SendAsync(List<Task> sends, Guid id, string endpoint, byte[] p256dh, byte[] auth, object payload, string urgency, string topic,
        DateTimeOffset now, CancellationToken ct) =>
        _lanes.Add(sends, id, () => SendNowAsync(id, endpoint, p256dh, auth, payload, urgency, topic, now, ct), ct);

    private async Task SendNowAsync(Guid id, string endpoint, byte[] p256dh, byte[] auth, object payload, string urgency, string topic,
        DateTimeOffset now, CancellationToken ct)
    {
        try
        {
            var encrypted = WebPushCrypto.Encrypt(p256dh, auth, JsonSerializer.SerializeToUtf8Bytes(payload));
            var headers = new Dictionary<string, string>
            {
                ["TTL"] = _o.TtlSeconds.ToString(System.Globalization.CultureInfo.InvariantCulture),
                ["Urgency"] = urgency,
                ["Topic"] = topic,
                ["Content-Encoding"] = "aes128gcm",
                ["Authorization"] = WebPushCrypto.VapidHeader(endpoint, _o.Subject, _o.PublicKey, _o.PrivateKey, now),
            };
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(TimeSpan.FromSeconds(_o.TimeoutSeconds));
            var status = await transport.SendAsync(endpoint, headers, encrypted, timeout.Token);
            if (status is 404 or 410) await ForgetAsync(db => db.PushSubscriptions.Where(p => p.Id == id), ct);
            else if (status is < 200 or >= 300) { Failed("web"); log.LogWarning("push service {Host} answered {Status}", new Uri(endpoint).Host, status); }
        }
        catch (Exception e) when (!ct.IsCancellationRequested)
        {
            Failed("web");
            log.LogWarning("push to {Host} failed: {Error}", new Uri(endpoint).Host, e.GetType().Name);
        }
    }

    /// <summary>
    /// What a notification says: the conversation, who wrote (in a group), and what kind of message it is; with <paramref name="words"/>
    /// (a device that chose to see them), the message's own words when it has some.
    /// </summary>
    /// <summary>What a thread's notification is headed: its name, then its group's.</summary>
    internal static string ThreadTitle(string? thread, string? group) => $"{thread} · {group}";

    public static (string Title, string Body) Words(PushJob job, ConversationKind kind, string? groupTitle, ServerText say, bool words = false, Mention mention = Mention.None)
    {
        var what = What(job, say, words);
        if (kind == ConversationKind.Announce) return (say.Announcements, what);
        return kind == ConversationKind.Group ? (groupTitle ?? say.Group, mention switch
        {
            Mention.You => say.MentionedYou(job.SenderName, what),
            Mention.All => say.MentionedAll(job.SenderName, what),
            _ => $"{job.SenderName}: {what}",
        }) : (job.SenderName, what);
    }

    /// <summary>The message alone, without who or where: its words (with <paramref name="words"/>, when it has some), else what kind it is.</summary>
    public static string What(PushJob job, ServerText say, bool words) => words && job.Text.Length > 0 ? job.Text : job.Sticker ? say.SentSticker : (job.Images, job.Files, job.Videos) switch
    {
        ( > 0, > 0, 0) => say.SentPicturesAndFiles(job.Images, job.Files),
        ( > 0, 0, 0) => say.SentPictures(job.Images),
        (0, > 0, 0) => say.SentFiles(job.Files),
        (0, 0, > 0) => say.SentVideos(job.Videos),
        (var i, var f, > 0) => say.SentAttachments(i + f + job.Videos),
        _ => say.NewMessage,
    };

    /// <summary>What a notification says at the level that names nobody: "a new message", or that someone named this person.</summary>
    public static string NamelessWords(ServerText say, Mention mention) => mention == Mention.You ? say.MentionedYouUnnamed : say.NewMessage;
}
