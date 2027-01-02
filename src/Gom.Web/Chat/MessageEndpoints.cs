using Gom.Web.Auth;
using Gom.Web.Chat.Live;
using Gom.Web.Data;
using Gom.Web.Social;
using Gom.Web.Uploads;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Npgsql;
using System.Globalization;
using static Gom.Web.ApiErrors;

namespace Gom.Web.Chat;

/// <summary>Sending a message, and what a message may contain. The database is the truth; nothing here depends on a live connection.</summary>
public static class MessageEndpoints
{
    public sealed record SendRequest(string? ClientId, string? Body, Guid? ReplyTo = null, List<Guid>? Attachments = null, string? Sticker = null, List<Guid>? Mentions = null, bool NoMentions = false, SealedRequest? Sealed = null, bool MentionsAll = false);
    /// <summary>An encrypted message: the key number it was sealed under, and the sealed words and signature, base64.</summary>
    public sealed record SealedRequest(int KeyNumber, string? Ciphertext, string? Signature);
    /// <summary>The longest sealed message: <see cref="MaxUnits"/> as UTF-8, what is wrapped around them, and what each file adds.</summary>
    private static int MaxSealedBytes(int files) => MaxUnits * 3 + 1024 + SealedUploads.MessageBytesPerFile * files;
    private const int SignatureBytes = 64;
    /// <summary>The hard stop in UTF-16 units (the column size). A single "character" can be an endless run of combining marks, so counting characters alone is not enough.</summary>
    /// <summary>The longest message in UTF-16 units: the check before the real count, and the column's length.</summary>
    public const int MaxUnits = 16000;

    public static void MapMessages(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api/conversations/{id:guid}").RequireAuthorization();
        api.MapPost("/messages", Send);
    }

    // ---- what a message may contain

    /// <summary>The sealed words and signature of a send or an edit; null where one is not base64 of a size it may be.</summary>
    internal static (byte[]? Ciphertext, byte[]? Signature) SealedBytes(string? ciphertext, string? signature, UploadOptions uploads) =>
        (Keys.KeyEndpoints.Bytes(ciphertext, 1, MaxSealedBytes(Math.Max(1, uploads.MaxPerMessage))), Keys.KeyEndpoints.Bytes(signature, SignatureBytes));

    /// <summary>The cleaned body, or the error code. Line breaks become \n; the ends are trimmed; control characters are refused (a half emoji never gets here: the JSON reader replaces it).</summary>
    internal static (string? Body, string? Error) Clean(string? input, int maxChars)
    {
        if (input is null) return (null, "empty_message");
        if (input.Length > MaxUnits) return (null, "message_too_long");   // cheap guard before the real count
        var body = input.Replace("\r\n", "\n").Replace('\r', '\n').Trim();
        if (body.Length == 0) return (null, "empty_message");
        foreach (var c in body)
        {
            if (c is not ('\n' or '\t') && char.GetUnicodeCategory(c) == UnicodeCategory.Control) return (null, "invalid_message");
        }
        if (PlainText.ShowsNothing(body)) return (null, "empty_message");
        if (new StringInfo(body).LengthInTextElements > maxChars) return (null, "message_too_long");
        return (body, null);
    }

    // ---- sending

    private static async Task<IResult> Send(Guid id, SendRequest request, HttpContext http, GomDbContext db, TimeProvider clock,
        SendLimiter limiter, LiveDelivery live, Push.PushQueue push, Push.NotifiedApps notified, IOptions<ChatOptions> options, IOptions<UploadOptions> uploads, IOptions<Keys.EncryptionOptions> encryption, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var access = await Access.Of(db, id, me, ct);
        if (access is null) return Results.NotFound();
        var kind = access.Kind;
        if (access.ThreadClosed) return Error(StatusCodes.Status403Forbidden, "thread_closed");
        if (Announcements.PostRefusal(kind, http.User) is { } refusal) return Error(StatusCodes.Status403Forbidden, refusal);
        if (kind == ConversationKind.Announce && request.ReplyTo is not null) return Error(StatusCodes.Status400BadRequest, "invalid_reply");   // nobody answers there: it is read

        if (!Guid.TryParse(request.ClientId, out var clientId) || clientId == Guid.Empty) return Error(StatusCodes.Status400BadRequest, "invalid_client_id");
        var sender = new PersonDto(me, http.User.FindFirst(GomClaims.DisplayName)!.Value);

        // A retry of something already stored gets the stored message back, whatever else has changed since.
        var existing = await FindExisting(db, me, clientId, ct);
        if (existing is not null) return await Same(db, existing, id, sender, access.SeesAfter, ct);

        // An encrypted message is its sealed words and nothing readable beside them.
        byte[]? ciphertext = null, signature = null;
        if (request.Sealed is { } sealedSend)
        {
            (ciphertext, signature) = SealedBytes(sealedSend.Ciphertext, sealedSend.Signature, uploads.Value);
            if (!encryption.Value.Enabled || ciphertext is null || signature is null || !string.IsNullOrEmpty(request.Body) || request.Sticker is not null)
                return Error(StatusCodes.Status400BadRequest, "invalid_message");
        }

        // A sticker is the whole message: no words and no files with it.
        if (request.Sticker is not null && (!await StickerPacks.MaySend(db, request.Sticker, ct) || !string.IsNullOrWhiteSpace(request.Body) || request.Attachments is { Count: > 0 }))
            return Error(StatusCodes.Status400BadRequest, "invalid_sticker");
        // A message may be only pictures and files; then its words may be empty. Otherwise it needs words.
        var attached = request.Attachments?.Distinct().ToList() ?? [];
        if (request.Attachments is not null && attached.Count != request.Attachments.Count) return Error(StatusCodes.Status400BadRequest, "invalid_attachment");
        if (attached.Count > Math.Max(1, uploads.Value.MaxPerMessage)) return Error(StatusCodes.Status400BadRequest, "too_many_attachments");
        var (body, problem) = ciphertext is not null || ((attached.Count > 0 || request.Sticker is not null) && PlainText.ShowsNothing(request.Body)) ? ("", null) : Clean(request.Body, options.Value.MaxChars);
        if (body is null) return Error(StatusCodes.Status400BadRequest, problem!);
        // Only your own uploads to this conversation that no message has taken yet; sealed ones for an encrypted message and no other.
        var sealedFiles = ciphertext is not null;
        if (attached.Count > 0 && await db.Attachments.CountAsync(a => attached.Contains(a.Id) && a.ConversationId == id && a.UploaderId == me && a.MessageId == null && a.Sealed == sealedFiles, ct) != attached.Count)
            return Error(StatusCodes.Status400BadRequest, "invalid_attachment");

        // An answer must point at a message of this conversation that this person can see and that is still there.
        long? parentSeq = null;
        if (request.ReplyTo is { } parentId)
        {
            parentSeq = await db.Messages.Where(m => m.Id == parentId && m.ConversationId == id && m.Seq > access.SeesAfter && m.DeletedAt == null && m.Notice == null)
                .Select(m => (long?)m.Seq).SingleOrDefaultAsync(ct);
            if (parentSeq is null) return Error(StatusCodes.Status400BadRequest, "invalid_reply");
        }

        if (kind == ConversationKind.Direct && !await Friendships.StillFriends(db, id, me, ct)) return Error(StatusCodes.Status403Forbidden, "not_friends");

        var wait = limiter.TryTake(me);
        if (wait is not null)
        {
            http.Response.Headers.RetryAfter = ((int)Math.Ceiling(wait.Value.TotalSeconds)).ToString();
            return Error(StatusCodes.Status429TooManyRequests, "too_many_messages");
        }

        // A message passed on says so with NoMentions: its words are someone else's, "@all" included. Nothing is kept of it (no trace of where it came from).
        // An encrypted message's words cannot be read, so who it mentions is said beside them (MSG-23).
        var (mentioned, mentionsAll) = request.NoMentions ? ([], false)
            : ciphertext is not null ? await Mentions.Beside(db, id, kind, me, request.Mentions, request.MentionsAll, ct)
            : await Mentions.Resolve(db, id, kind, me, body, request.Mentions, ct);
        var now = clock.GetUtcNow();
        Message message;
        var read = 0;
        // One transaction: take the next number, store the message and its event, move the sender's read position. Then commit.
        // The UPDATE locks the conversation row, so two sends queue up and the numbers follow the commit order.
        await using (var tx = await db.Database.BeginTransactionAsync(ct))
        {
            // A thread: its group is held first, as every change of the group's members and keys holds it; then it may have been closed.
            if (access.Parent is not null)
            {
                await Conversations.Lock(db, id, ct);
                if (await db.Conversations.AnyAsync(c => c.Id == id && c.ThreadClosedAt != null, ct)) return Error(StatusCodes.Status403Forbidden, "thread_closed");
            }
            var numbered = await db.Database.SqlQuery<long>(
                $"UPDATE conversations SET last_seq = last_seq + 1, last_message_at = {now} WHERE id = {id} RETURNING last_seq AS \"Value\"").ToListAsync(ct);
            // Gone while this send waited for it (a group disbanded at that moment): not found, as for any send to it from now on.
            if (numbered.Count == 0) return Results.NotFound();
            var seq = numbered[0];

            // Looked at under the conversation's lock, which a key step takes too: the key number cannot move before the commit.
            // Leaving without a commit gives the number back.
            Guid? device = null;
            if (ciphertext is not null)
            {
                device = await Keys.ChatKeyEndpoints.MaySeal(db, id, me, GomClaims.Session(http.User), request.Sealed!.KeyNumber, ct);
                if (device is null) return Error(StatusCodes.Status409Conflict, "keys_stale");
            }
            else if (await Keys.ChatKeyEndpoints.Encrypted(db, encryption.Value, id, ct)) return Error(StatusCodes.Status409Conflict, "chat_encrypted");

            // Disappearing messages: the deadline is fixed now, from the setting as it is at this moment (the row is locked by the UPDATE).
            var home = access.Parent ?? id;   // a thread follows its group's settings
            var lasts = await db.Conversations.Where(c => c.Id == home).Select(c => c.DisappearSeconds).SingleAsync(ct);
            message = new Message { Id = Guid.CreateVersion7(), ConversationId = id, Seq = seq, SenderId = me, ClientId = clientId, Body = body, Sticker = request.Sticker, CreatedAt = now, ReplyToId = request.ReplyTo,
                Mentions = mentioned, MentionsAll = mentionsAll, ExpiresAt = lasts is { } s ? now.AddSeconds(s) : null,
                KeyNumber = request.Sealed?.KeyNumber, DeviceId = device, Ciphertext = ciphertext, Signature = signature };
            db.Messages.Add(message);
            db.Events.Add(new MessageEvent { ConversationId = id, Seq = seq, Kind = EventKind.Created, MessageId = message.Id, CreatedAt = now });
            try
            {
                await db.SaveChangesAsync(ct);
            }
            catch (DbUpdateException e) when (e.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
            {
                // Another copy of this very send won the race. Leaving the block without committing rolls our number back.
                await tx.RollbackAsync(ct);
                db.ChangeTracker.Clear();
                var winner = await FindExisting(db, me, clientId, ct);
                return winner is null ? Results.StatusCode(StatusCodes.Status503ServiceUnavailable) : await Same(db, winner, id, sender, access.SeesAfter, ct);
            }

            // The uploads join the message in the order chosen. Of two messages that name the same upload, one takes it and the other is refused.
            for (var i = 0; i < attached.Count; i++)
            {
                var (attachmentId, position) = (attached[i], i);
                var taken = await db.Attachments.Where(a => a.Id == attachmentId && a.ConversationId == id && a.UploaderId == me && a.MessageId == null)
                    .ExecuteUpdateAsync(s => s.SetProperty(a => a.MessageId, message.Id).SetProperty(a => a.Position, position), ct);
                if (taken == 0) { await tx.RollbackAsync(ct); return Error(StatusCodes.Status400BadRequest, "invalid_attachment"); }
            }

            read = await db.Members.Where(m => m.ConversationId == id && m.UserId == me && (m.LastReadSeq < seq || m.MarkedUnread))
                .ExecuteUpdateAsync(s => s.SetProperty(m => m.LastReadSeq, m => m.LastReadSeq < seq ? seq : m.LastReadSeq).SetProperty(m => m.MarkedUnread, false), ct);
            await tx.CommitAsync(ct);
        }

        // Only now is it sent: the live delivery and the answer both follow the commit.
        var reply = (await Replies.For(db, [message], me, access.SeesAfter, ct)).GetValueOrDefault(message.Id);
        var dto = MessageDto.From(message, sender, reply, null, (await MessageAttachments.For(db, [message.Id], ct)).GetValueOrDefault(message.Id));
        await live.PublishAsync(db, dto.Seq, "created", dto with { Reply = await Replies.ForDelivery(db, message, ct) }, parentSeq);
        await live.ReadChangedAsync(db, id, me, dto.Seq);   // writing something means you have read what came before it
        // Also where that is all that says so: a reply from a notification sends no mark of its own.
        if (read > 0) MessageReading.ReadOnOwnDevices(me, id, dto.Seq, GomClaims.Session(http.User), live, notified, push);
        push.Enqueue(Push.PushJob.From(message, dto.Sender.DisplayName, dto.Attachments));
        return Results.Ok(dto);
    }

    private static Task<Message?> FindExisting(GomDbContext db, Guid sender, Guid clientId, CancellationToken ct) =>
        db.Messages.AsNoTracking().Where(m => m.SenderId == sender && m.ClientId == clientId).SingleOrDefaultAsync(ct);

    private static async Task<IResult> Same(GomDbContext db, Message existing, Guid conversation, PersonDto sender, long seesAfter, CancellationToken ct) =>
        existing.ConversationId == conversation
            ? Results.Ok(MessageDto.From(existing, sender, (await Replies.For(db, [existing], sender.Id, seesAfter, ct)).GetValueOrDefault(existing.Id), null,
                (await MessageAttachments.For(db, [existing.Id], ct)).GetValueOrDefault(existing.Id)))
            : Error(StatusCodes.Status409Conflict, "client_id_reused");
}
