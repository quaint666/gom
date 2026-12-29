using Gom.Web.Auth;
using Gom.Web.Chat.Live;
using Gom.Web.Data;
using Gom.Web.Social;
using Gom.Web.Uploads;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using static Gom.Web.ApiErrors;

namespace Gom.Web.Chat;

/// <summary>What can be done to a message that is already there: taking it back, removing it, changing it, reactions, pins, and "delete for me".</summary>
public static class MessageActions
{
    /// <summary>An emoji, or in an encrypted chat the sealed one with its signature and key number.</summary>
    public sealed record ReactRequest(string? Emoji = null, int? KeyNumber = null, string? Sealed = null, string? Signature = null);
    public sealed record EditRequest(string? Body = null, List<Guid>? Mentions = null, SealedEditRequest? Sealed = null, bool MentionsAll = false);
    /// <summary>The new sealed words of an encrypted message: sealed under the newest key, as the revision after the one stored.</summary>
    public sealed record SealedEditRequest(int KeyNumber, string? Ciphertext, string? Signature, int Revision);

    public static void MapMessageActions(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api/conversations/{id:guid}").RequireAuthorization();
        api.MapDelete("/messages/{messageId:guid}", Recall);
        api.MapPut("/messages/{messageId:guid}/hidden", Hide);
        api.MapPost("/messages/{messageId:guid}/remove", Remove);
        api.MapPatch("/messages/{messageId:guid}", Edit);
        api.MapPut("/messages/{messageId:guid}/reaction", React);
        api.MapDelete("/messages/{messageId:guid}/reaction", Unreact);
        api.MapPut("/messages/{messageId:guid}/pin", Pin);
        api.MapDelete("/messages/{messageId:guid}/pin", Unpin);
    }

    // ---- recall

    /// <summary>
    /// Takes back one of your own messages: its words are erased, and a "deleted" event takes the next number so every device,
    /// even one that was away, learns of it from the stream. Taking back twice changes nothing.
    /// </summary>
    private static async Task<IResult> Recall(Guid id, Guid messageId, HttpContext http, GomDbContext db, TimeProvider clock, LiveDelivery live, IBlobStore blobs, Push.PushQueue push, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var access = await Access.Of(db, id, me, ct);
        if (access is null) return Results.NotFound();

        var found = await db.Messages.AsNoTracking().Where(m => m.Id == messageId && m.ConversationId == id && m.Seq > access.SeesAfter && m.Notice == null).SingleOrDefaultAsync(ct);
        if (found is null) return Results.NotFound();
        if (found.SenderId != me) return Error(StatusCodes.Status403Forbidden, "not_your_message");

        await TakeBack(db, found, clock.GetUtcNow(), null, http.User.FindFirst(GomClaims.DisplayName)!.Value, live, blobs, push, ct);
        return Results.NoContent();
    }

    // ---- remove

    /// <summary>Removes someone else's message: a group's leader, or the owner in a group they are in (docs/requirements.md, MSG-60).</summary>
    private static async Task<IResult> Remove(Guid id, Guid messageId, HttpContext http, GomDbContext db, TimeProvider clock, LiveDelivery live, IBlobStore blobs, Push.PushQueue push, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var access = await Access.Of(db, id, me, ct);
        if (access is null) return Results.NotFound();
        var owner = http.User.HasClaim(GomClaims.IsOwner, "true") && http.User.HasClaim(c => c.Type == GomClaims.TwoStep);
        if (!access.InGroup || (access.Role != GroupRole.Leader && !owner)) return Error(StatusCodes.Status403Forbidden, "not_allowed");
        var found = await db.Messages.AsNoTracking().Where(m => m.Id == messageId && m.ConversationId == id && m.Seq > access.SeesAfter && m.Notice == null).SingleOrDefaultAsync(ct);
        if (found is null) return Results.NotFound();
        if (found.SenderId == me) return Error(StatusCodes.Status403Forbidden, "not_allowed");   // your own is taken back instead
        var name = await db.Users.Where(u => u.Id == found.SenderId).Select(u => u.DisplayName).SingleAsync(ct);
        await TakeBack(db, found, clock.GetUtcNow(), me, name, live, blobs, push, ct);
        return Results.NoContent();
    }

    /// <summary>
    /// Takes a message out of its conversation for everyone: words, sticker, pin and files go, and a "deleted" event tells every device.
    /// <paramref name="removedBy"/>: someone else did it, which is shown as such and recorded without the words; null: its sender
    /// took it back. A message already taken out is left as it is.
    /// </summary>
    internal static async Task TakeBack(GomDbContext db, Message found, DateTimeOffset now, Guid? removedBy, string senderName,
        LiveDelivery live, IBlobStore blobs, Push.PushQueue push, CancellationToken ct)
    {
        var (id, messageId) = (found.ConversationId, found.Id);
        long seq;
        var pinsGone = false;
        List<Guid> files;
        await using (var tx = await db.Database.BeginTransactionAsync(ct))
        {
            // The conversation row first, as every other change to a message takes it (edit, react, pin, trims): locked in the other
            // order, a recall and an edit of one message at the same moment deadlocked, and one of them was a 500.
            await Conversations.Lock(db, id, ct);
            // Erase first, and only if it is still there: of several at once exactly one gets 1 here.
            var erased = await db.Messages.Where(m => m.Id == messageId && m.DeletedAt == null)
                .ExecuteUpdateAsync(s => s.SetProperty(m => m.DeletedAt, (DateTimeOffset?)now).SetProperty(m => m.RemovedBy, removedBy)
                    .SetProperty(m => m.Body, "").SetProperty(m => m.Sticker, (string?)null)
                    .SetProperty(m => m.Ciphertext, (byte[]?)null).SetProperty(m => m.Signature, (byte[]?)null), ct);
            if (erased == 0) return;
            // A message taken back is no longer there to stay at the top.
            pinsGone = await db.Pins.Where(p => p.MessageId == messageId).ExecuteDeleteAsync(ct) > 0;
            // Its pictures and files go with it.
            files = await db.Attachments.Where(a => a.MessageId == messageId).Select(a => a.Id).ToListAsync(ct);
            await db.Attachments.Where(a => a.MessageId == messageId).ExecuteDeleteAsync(ct);

            seq = (await db.Database.SqlQuery<long>(
                $"UPDATE conversations SET last_seq = last_seq + 1 WHERE id = {id} RETURNING last_seq AS \"Value\"").ToListAsync(ct)).Single();
            db.Events.Add(new MessageEvent { ConversationId = id, Seq = seq, Kind = EventKind.Deleted, MessageId = messageId, CreatedAt = now });
            if (removedBy is { } actor)
                db.ModerationActions.Add(new ModerationAction { Id = Guid.NewGuid(), At = now, ActorId = actor, Kind = ModerationKind.Removed, AboutUserId = found.SenderId, ConversationId = id, MessageId = messageId });
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
        }

        AttachmentFiles.Forget(blobs, files);
        if (pinsGone) await live.PinsChangedAsync(db, id);
        var sender = new PersonDto(found.SenderId, senderName);
        await live.PublishAsync(db, seq, "deleted", MessageDto.From(new Message { Id = messageId, ConversationId = id, Seq = found.Seq, SenderId = found.SenderId, ClientId = found.ClientId, Body = "", CreatedAt = found.CreatedAt, DeletedAt = now, RemovedBy = removedBy }, sender));
        // Devices that showed its words get their notification replaced, so the words do not stay on a lock screen.
        push.Enqueue(new Push.PushJob(id, found.Seq, found.SenderId, senderName, 0, 0, MessageId: messageId, Recalled: true, Mentioned: found.Mentions, Removed: removedBy is not null));
    }

    // ---- pins

    /// <summary>Pins a message for everyone in the conversation (any member may; in the announcements, only the owner). A few at most; pinning again changes nothing.</summary>
    private static async Task<IResult> Pin(Guid id, Guid messageId, HttpContext http, GomDbContext db, TimeProvider clock, LiveDelivery live, IOptions<ChatOptions> options, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var access = await Access.Of(db, id, me, ct);
        if (access is null) return Results.NotFound();
        if (!await db.Messages.AnyAsync(m => m.Id == messageId && m.ConversationId == id && m.Seq > access.SeesAfter && m.DeletedAt == null && m.Notice == null
                && !db.Hides.Any(h => h.UserId == me && h.MessageId == m.Id), ct)) return Results.NotFound();
        if (access.ThreadClosed) return Error(StatusCodes.Status403Forbidden, "thread_closed");
        if (Announcements.PostRefusal(access.Kind, http.User) is { } refusal) return Error(StatusCodes.Status403Forbidden, refusal);   // the pins there are the owner's
        if (access.Kind == ConversationKind.Direct && !await Friendships.StillFriends(db, id, me, ct)) return Error(StatusCodes.Status403Forbidden, "not_friends");

        await using var tx = await db.Database.BeginTransactionAsync(ct);
        // The conversation row is locked, so "how many are pinned" cannot change between the count and the insert.
        await Conversations.Lock(db, id, ct);
        // The message may have been taken back while this request waited for the lock.
        if (!await db.Messages.AnyAsync(m => m.Id == messageId && m.DeletedAt == null, ct)) return Results.NotFound();
        if (await db.Pins.AnyAsync(p => p.ConversationId == id && p.MessageId == messageId, ct)) return Results.NoContent();
        if (await db.Pins.CountAsync(p => p.ConversationId == id, ct) >= options.Value.MaxPins) return Error(StatusCodes.Status409Conflict, "pin_limit");
        db.Pins.Add(new MessagePin { ConversationId = id, MessageId = messageId, PinnedBy = me, CreatedAt = clock.GetUtcNow() });
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        await live.PinsChangedAsync(db, id);
        return Results.NoContent();
    }

    /// <summary>Takes a pin away (any member may). Doing it when there is none changes nothing.</summary>
    private static async Task<IResult> Unpin(Guid id, Guid messageId, HttpContext http, GomDbContext db, LiveDelivery live, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var access = await Access.Of(db, id, me, ct);
        if (access is null) return Results.NotFound();
        if (access.ThreadClosed) return Error(StatusCodes.Status403Forbidden, "thread_closed");
        if (Announcements.PostRefusal(access.Kind, http.User) is { } refusal) return Error(StatusCodes.Status403Forbidden, refusal);
        var removed = await db.Pins.Where(p => p.ConversationId == id && p.MessageId == messageId).ExecuteDeleteAsync(ct);
        if (removed > 0) await live.PinsChangedAsync(db, id);
        return Results.NoContent();
    }

    // ---- edit

    /// <summary>
    /// Changes the words of one of your own messages. Everyone in the conversation is told through the stream ("updated"), and the
    /// message shows that it was edited. The old words are not kept. Writing the same words again changes nothing.
    /// </summary>
    private static async Task<IResult> Edit(Guid id, Guid messageId, EditRequest request, HttpContext http, GomDbContext db, TimeProvider clock,
        SendLimiter limiter, LiveDelivery live, Push.PushQueue push, IOptions<ChatOptions> options, IOptions<UploadOptions> uploads, IOptions<Keys.EncryptionOptions> encryption, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var access = await Access.Of(db, id, me, ct);
        if (access is null) return Results.NotFound();
        var found = await db.Messages.AsNoTracking().Where(m => m.Id == messageId && m.ConversationId == id && m.Seq > access.SeesAfter && m.DeletedAt == null && m.Notice == null).SingleOrDefaultAsync(ct);
        if (found is null) return Results.NotFound();
        if (found.SenderId != me) return Error(StatusCodes.Status403Forbidden, "not_your_message");
        if (access.ThreadClosed) return Error(StatusCodes.Status403Forbidden, "thread_closed");
        // New words in the announcements are a new post.
        if (Announcements.PostRefusal(access.Kind, http.User) is { } refusal) return Error(StatusCodes.Status403Forbidden, refusal);
        if (found.Sticker is not null) return Error(StatusCodes.Status400BadRequest, "not_editable");   // a sticker has no words to change
        // In an encrypted chat only a message that was sent sealed is edited, and only sealed: readable new words would reach the server.
        if (await Keys.ChatKeyEndpoints.Encrypted(db, encryption.Value, id, ct))
            return found.Ciphertext is null || request.Sealed is null
                ? Error(StatusCodes.Status400BadRequest, "not_editable")
                : await EditSealed(found, access.Kind, request, http, db, clock, limiter, live, push, uploads.Value, ct);
        if (request.Sealed is not null) return Error(StatusCodes.Status400BadRequest, "invalid_message");
        var (body, problem) = MessageEndpoints.Clean(request.Body, options.Value.MaxChars);
        if (body is null) return Error(StatusCodes.Status400BadRequest, problem!);
        if (access.Kind == ConversationKind.Direct && !await Friendships.StillFriends(db, id, me, ct)) return Error(StatusCodes.Status403Forbidden, "not_friends");
        if (body == found.Body) return Results.NoContent();

        var wait = limiter.TryTake(me);
        if (wait is not null)
        {
            http.Response.Headers.RetryAfter = ((int)Math.Ceiling(wait.Value.TotalSeconds)).ToString();
            return Error(StatusCodes.Status429TooManyRequests, "too_many_messages");
        }

        var (mentioned, mentionsAll) = await Mentions.Resolve(db, id, access.Kind, me, body, request.Mentions, ct);
        var now = clock.GetUtcNow();
        long seq;
        await using (var tx = await db.Database.BeginTransactionAsync(ct))
        {
            await Conversations.Lock(db, id, ct);
            // Only while it is still there and still yours: a recall may have come while this waited for the lock.
            var changed = await db.Messages.Where(m => m.Id == messageId && m.DeletedAt == null && m.Body != body)
                .ExecuteUpdateAsync(s => s.SetProperty(m => m.Body, body).SetProperty(m => m.EditedAt, (DateTimeOffset?)now)
                    .SetProperty(m => m.Mentions, mentioned).SetProperty(m => m.MentionsAll, mentionsAll), ct);
            if (changed == 0) return Results.NoContent();
            seq = await NextUpdate(db, id, messageId, now, ct);
            await tx.CommitAsync(ct);
        }
        await PublishUpdate(db, found, seq, me, ct, live);
        // Only a person newly mentioned is told, and only of the mention (everyone else heard of the message when it was sent); "@all"
        // added later tells no one, as "@all" never rings through a mute.
        var added = mentioned.Except(found.Mentions).ToArray();
        if (added.Length > 0)
            push.Enqueue(new Push.PushJob(id, found.Seq, me, http.User.FindFirst(GomClaims.DisplayName)!.Value, 0, 0, Text: Replies.Snippet(body), MessageId: messageId,
                Mentioned: added, OnlyMentioned: true));
        return Results.NoContent();
    }

    /// <summary>
    /// The new sealed words replace the old, under the newest key and the next revision number, from whichever of the sender's devices
    /// edits. The same edit again is taken as done (its answer was lost).
    /// </summary>
    private static async Task<IResult> EditSealed(Message found, ConversationKind kind, EditRequest request, HttpContext http, GomDbContext db, TimeProvider clock,
        SendLimiter limiter, LiveDelivery live, Push.PushQueue push, UploadOptions uploads, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var (id, messageId, edit) = (found.ConversationId, found.Id, request.Sealed!);
        var (ciphertext, signature) = MessageEndpoints.SealedBytes(edit.Ciphertext, edit.Signature, uploads);
        if (ciphertext is null || signature is null || !string.IsNullOrEmpty(request.Body))
            return Error(StatusCodes.Status400BadRequest, "invalid_message");
        if (kind == ConversationKind.Direct && !await Friendships.StillFriends(db, id, me, ct)) return Error(StatusCodes.Status403Forbidden, "not_friends");
        if (limiter.TryTake(me) is { } wait)
        {
            http.Response.Headers.RetryAfter = ((int)Math.Ceiling(wait.TotalSeconds)).ToString();
            return Error(StatusCodes.Status429TooManyRequests, "too_many_messages");
        }

        var (mentioned, mentionsAll) = await Mentions.Beside(db, id, kind, me, request.Mentions, request.MentionsAll, ct);
        var now = clock.GetUtcNow();
        long seq;
        await using (var tx = await db.Database.BeginTransactionAsync(ct))
        {
            await Conversations.Lock(db, id, ct);
            // As it is now: a recall or another of the sender's edits may have come while this waited for the lock.
            var current = await db.Messages.AsNoTracking().Where(m => m.Id == messageId && m.DeletedAt == null)
                .Select(m => new { m.Revision, m.Ciphertext, m.Signature }).SingleOrDefaultAsync(ct);
            if (current?.Ciphertext is null) return Results.NotFound();
            if (current.Revision == edit.Revision && current.Ciphertext.SequenceEqual(ciphertext) && current.Signature!.SequenceEqual(signature)) return Results.NoContent();
            if (await Keys.ChatKeyEndpoints.MaySeal(db, id, me, GomClaims.Session(http.User), edit.KeyNumber, ct) is not { } device)
                return Error(StatusCodes.Status409Conflict, "keys_stale");
            if (edit.Revision != current.Revision + 1) return Error(StatusCodes.Status409Conflict, "revision_taken");
            await db.Messages.Where(m => m.Id == messageId).ExecuteUpdateAsync(s => s.SetProperty(m => m.Ciphertext, ciphertext).SetProperty(m => m.Signature, signature)
                .SetProperty(m => m.KeyNumber, edit.KeyNumber).SetProperty(m => m.DeviceId, device).SetProperty(m => m.Revision, edit.Revision)
                .SetProperty(m => m.EditedAt, (DateTimeOffset?)now)
                .SetProperty(m => m.Mentions, mentioned).SetProperty(m => m.MentionsAll, mentionsAll), ct);
            seq = await NextUpdate(db, id, messageId, now, ct);
            await tx.CommitAsync(ct);
        }
        await PublishUpdate(db, found, seq, me, ct, live);
        // As for readable words: only a person newly mentioned is told, and the push has none of the words.
        var added = mentioned.Except(found.Mentions).ToArray();
        if (added.Length > 0)
            push.Enqueue(new Push.PushJob(id, found.Seq, me, http.User.FindFirst(GomClaims.DisplayName)!.Value, 0, 0, MessageId: messageId,
                Mentioned: added, OnlyMentioned: true, Sealed: true));
        return Results.NoContent();
    }

    // ---- reactions

    /// <summary>Gives a message this person's reaction (one each; choosing another replaces it). Everyone in the conversation is told, through the stream.</summary>
    private static async Task<IResult> React(Guid id, Guid messageId, ReactRequest request, HttpContext http, GomDbContext db, TimeProvider clock, LiveDelivery live,
        IOptions<Keys.EncryptionOptions> encryption, CancellationToken ct)
    {
        byte[]? sealedEmoji = null, signature = null;
        if (request.Sealed is not null)
        {
            sealedEmoji = Keys.KeyEndpoints.Bytes(request.Sealed, Reactions.SealedBytes);
            signature = Keys.KeyEndpoints.Bytes(request.Signature, Reactions.SignatureBytes);
            if (request.Emoji is not null || request.KeyNumber is null || sealedEmoji is null || signature is null)
                return Error(StatusCodes.Status400BadRequest, "invalid_reaction");
        }
        else if (request.Emoji is null || !Reactions.Allowed.Contains(request.Emoji)) return Error(StatusCodes.Status400BadRequest, "invalid_reaction");
        var me = GomClaims.User(http.User);
        var (error, found) = await ReactionTarget(db, id, messageId, me, ct);
        if (error is not null) return error;
        var encrypted = await Keys.ChatKeyEndpoints.Encrypted(db, encryption.Value, id, ct);
        if (encrypted && sealedEmoji is null) return Error(StatusCodes.Status409Conflict, "chat_encrypted");
        if (!encrypted && sealedEmoji is not null) return Error(StatusCodes.Status400BadRequest, "invalid_reaction");

        var now = clock.GetUtcNow();
        long seq;
        await using (var tx = await db.Database.BeginTransactionAsync(ct))
        {
            // The conversation row is locked: reactions of one person on one message cannot race, and the number comes in order.
            await Conversations.Lock(db, id, ct);
            if (!await db.Messages.AnyAsync(m => m.Id == messageId && m.DeletedAt == null, ct)) return Results.NotFound();
            if (sealedEmoji is not null)
            {
                var current = await db.SealedReactions.AsNoTracking().Where(r => r.MessageId == messageId && r.UserId == me).Select(r => r.Sealed).SingleOrDefaultAsync(ct);
                if (current is not null && current.SequenceEqual(sealedEmoji)) return Results.NoContent();
                if (await Keys.ChatKeyEndpoints.MaySeal(db, id, me, GomClaims.Session(http.User), request.KeyNumber!.Value, ct) is not { } device)
                    return Error(StatusCodes.Status409Conflict, "keys_stale");
                // Never beside a readable one of the same person (MSG-13).
                await db.Reactions.Where(r => r.MessageId == messageId && r.UserId == me).ExecuteDeleteAsync(ct);
                await db.SealedReactions.Where(r => r.MessageId == messageId && r.UserId == me).ExecuteDeleteAsync(ct);
                db.SealedReactions.Add(new SealedReaction { MessageId = messageId, UserId = me, DeviceId = device, KeyNumber = request.KeyNumber.Value, Sealed = sealedEmoji, Signature = signature!, CreatedAt = now });
            }
            else
            {
                var current = await db.Reactions.Where(r => r.MessageId == messageId && r.UserId == me).Select(r => r.Emoji).SingleOrDefaultAsync(ct);
                if (current == request.Emoji) return Results.NoContent();
                if (current is null) db.Reactions.Add(new MessageReaction { MessageId = messageId, UserId = me, Emoji = request.Emoji!, CreatedAt = now });
                else await db.Reactions.Where(r => r.MessageId == messageId && r.UserId == me).ExecuteUpdateAsync(s => s.SetProperty(r => r.Emoji, request.Emoji).SetProperty(r => r.CreatedAt, now), ct);
            }
            seq = await NextUpdate(db, id, messageId, now, ct);
            await tx.CommitAsync(ct);
        }
        await PublishUpdate(db, found!, seq, me, ct, live);
        return Results.NoContent();
    }

    /// <summary>Takes this person's reaction away. When there was none, nothing happens.</summary>
    private static async Task<IResult> Unreact(Guid id, Guid messageId, HttpContext http, GomDbContext db, TimeProvider clock, LiveDelivery live, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var (error, found) = await ReactionTarget(db, id, messageId, me, ct);
        if (error is not null) return error;

        long seq;
        await using (var tx = await db.Database.BeginTransactionAsync(ct))
        {
            await Conversations.Lock(db, id, ct);
            if (await db.Reactions.Where(r => r.MessageId == messageId && r.UserId == me).ExecuteDeleteAsync(ct)
                + await db.SealedReactions.Where(r => r.MessageId == messageId && r.UserId == me).ExecuteDeleteAsync(ct) == 0) return Results.NoContent();
            seq = await NextUpdate(db, id, messageId, clock.GetUtcNow(), ct);
            await tx.CommitAsync(ct);
        }
        await PublishUpdate(db, found!, seq, me, ct, live);
        return Results.NoContent();
    }

    /// <summary>The message a reaction is about, if this person may react to it: in their conversation, after they joined, there, not hidden by them, and (one-to-one) still between friends.</summary>
    private static async Task<(IResult? Error, Message? Message)> ReactionTarget(GomDbContext db, Guid id, Guid messageId, Guid me, CancellationToken ct)
    {
        var access = await Access.Of(db, id, me, ct);
        if (access is null) return (Results.NotFound(), null);
        if (access.ThreadClosed) return (Error(StatusCodes.Status403Forbidden, "thread_closed"), null);
        var found = await db.Messages.AsNoTracking().Where(m => m.Id == messageId && m.ConversationId == id && m.Seq > access.SeesAfter && m.DeletedAt == null && m.Notice == null
            && !db.Hides.Any(h => h.UserId == me && h.MessageId == m.Id)).SingleOrDefaultAsync(ct);
        if (found is null) return (Results.NotFound(), null);
        if (access.Kind == ConversationKind.Direct && !await Friendships.StillFriends(db, id, me, ct)) return (Error(StatusCodes.Status403Forbidden, "not_friends"), null);
        return (null, found);
    }

    /// <summary>Takes the next number of the conversation for a change to an existing message ("updated"). Call inside the transaction that made the change.</summary>
    internal static async Task<long> NextUpdate(GomDbContext db, Guid id, Guid messageId, DateTimeOffset now, CancellationToken ct)
    {
        var seq = (await db.Database.SqlQuery<long>(
            $"UPDATE conversations SET last_seq = last_seq + 1 WHERE id = {id} RETURNING last_seq AS \"Value\"").ToListAsync(ct)).Single();
        db.Events.Add(new MessageEvent { ConversationId = id, Seq = seq, Kind = EventKind.Updated, MessageId = messageId, CreatedAt = now });
        await db.SaveChangesAsync(ct);
        return seq;
    }

    /// <summary>Tells the conversation the message changed: its words, its quote and its reactions as they are now.</summary>
    internal static async Task PublishUpdate(GomDbContext db, Message message, long seq, Guid actor, CancellationToken ct, LiveDelivery live)
    {
        var author = await db.Users.AsNoTracking().Where(u => u.Id == message.SenderId).Select(u => new PersonDto(u.Id, u.DisplayName)).SingleAsync(ct);
        var current = await db.Messages.AsNoTracking().SingleAsync(m => m.Id == message.Id, ct);
        var reactions = await Reactions.For(db, message.ConversationId, [message.Id], ct);
        long? parentSeq = null;
        ReplyDto? reply = null;
        if (current.ReplyToId is { } parent)
        {
            // The quote as the actor sees it; readers who joined after the quoted message get it emptied by the delivery.
            parentSeq = await db.Messages.Where(m => m.Id == parent).Select(m => (long?)m.Seq).SingleOrDefaultAsync(ct);
            var joined = await db.Members.Where(m => m.ConversationId == current.ConversationId && m.UserId == actor).Select(m => m.JoinedSeq > m.ClearedSeq ? m.JoinedSeq : m.ClearedSeq).SingleOrDefaultAsync(ct);
            reply = (await Replies.For(db, [current], actor, joined, ct)).GetValueOrDefault(current.Id);
        }
        var files = await MessageAttachments.For(db, [current.Id], ct);
        await live.PublishAsync(db, seq, "updated", MessageDto.From(current, author, reply, reactions.GetValueOrDefault(current.Id), files.GetValueOrDefault(current.Id)), parentSeq);
    }

    // ---- delete for me

    /// <summary>
    /// Hides one message from this person's own view (theirs or someone else's, taken back or not). Everyone else still has it.
    /// Doing it twice changes nothing. Their other devices are told to drop it.
    /// </summary>
    private static async Task<IResult> Hide(Guid id, Guid messageId, HttpContext http, GomDbContext db, TimeProvider clock, LiveDelivery live, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var access = await Access.Of(db, id, me, ct);
        if (access is null) return Results.NotFound();
        // Only what this person can see: "not yours to see" and "no such message" look the same.
        if (!await db.Messages.AnyAsync(m => m.Id == messageId && m.ConversationId == id && m.Seq > access.SeesAfter && m.Notice == null, ct)) return Results.NotFound();

        var now = clock.GetUtcNow();
        await db.Database.ExecuteSqlAsync($"INSERT INTO message_hides (user_id, message_id, created_at) VALUES ({me}, {messageId}, {now}) ON CONFLICT DO NOTHING", ct);
        live.MessageHidden(me, id, messageId);
        return Results.NoContent();
    }
}
