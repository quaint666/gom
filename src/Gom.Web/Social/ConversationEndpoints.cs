using Gom.Web.Auth;
using Gom.Web.Chat;
using Gom.Web.Chat.Live;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Gom.Web.Social;

/// <summary>Starting a one-to-one conversation and listing the ones you are in.</summary>
public static class ConversationEndpoints
{
    public sealed record OpenRequest(string? GomId);
    public sealed record MuteRequest(bool? Muted, DateTimeOffset? Until);
    public sealed record SwitchRequest(bool? On);
    /// <summary>A conversation's own colour and background; null for either: each person's own.</summary>
    public sealed record LookRequest(string? Palette, string? Pattern);

    /// <summary>The list carries only the start of the last message; history has the whole of it.</summary>
    public const int PreviewChars = 200;

    /// <summary>The most unread messages a chat's count goes to (the page shows "99+" past 99).</summary>
    private const int UnreadMost = 100;
    /// <summary>How many unread messages are looked through for one that mentions this person (as far as the count goes).</summary>
    private const int MentionScan = UnreadMost;

    /// <summary>The longest a mute for a while may last; longer is "until turned back on". The choices offered end within a day.</summary>
    private static readonly TimeSpan LongestMute = TimeSpan.FromDays(7);

    public static void MapConversations(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api/conversations").RequireAuthorization();
        api.MapGet("", List);
        api.MapPost("/direct", OpenDirect);
        api.MapPut("/{id:guid}/mute", SetMute);
        api.MapPut("/{id:guid}/look", SetLook);
        api.MapPut("/{id:guid}/pinned", SetPinned);
        api.MapPut("/pins", OrderPins);
        api.MapPut("/{id:guid}/my-look", SetOwnLook);
        api.MapPut("/{id:guid}/words-hidden", SetWordsHidden);
        api.MapPut("/{id:guid}/unread", SetUnread);
        api.MapPut("/{id:guid}/hidden", SetHidden);
        api.MapPost("/{id:guid}/clear", Clear);
    }

    // ---- this person's own handling of a conversation in their list (the "..." menu); nobody else sees any of it

    private static IResult InvalidSwitch() => Results.Json(new { error = "invalid_setting" }, statusCode: StatusCodes.Status400BadRequest);

    /// <summary>Pins it to the top of this person's list (a few at most), or takes the pin away. Pinning again changes nothing.</summary>
    private static async Task<IResult> SetPinned(Guid id, SwitchRequest request, HttpContext http, GomDbContext db, TimeProvider clock,
        Chat.Live.LiveDelivery live, Microsoft.Extensions.Options.IOptions<Chat.ChatOptions> options, CancellationToken ct)
    {
        if (request.On is not { } on) return InvalidSwitch();
        var me = GomClaims.User(http.User);
        if (await Threads.Refusal(db, id, ct) is { } thread) return thread;
        var row = await db.Members.Where(m => m.ConversationId == id && m.UserId == me).Select(m => new { m.PinnedAt }).SingleOrDefaultAsync(ct);
        if (row is null) return Results.NotFound();
        if (on == (row.PinnedAt is not null)) return Results.NoContent();
        await using (var tx = await db.Database.BeginTransactionAsync(ct))
        {
            await Locks.Person(db, me, ct);
            if (on && await db.Members.CountAsync(m => m.UserId == me && m.PinnedAt != null && m.ConversationId != id, ct) >= options.Value.MaxPinnedConversations)
                return Results.Json(new { error = "pin_limit" }, statusCode: StatusCodes.Status409Conflict);
            DateTimeOffset? at = on ? clock.GetUtcNow() : null;
            var end = on ? (await db.Members.Where(m => m.UserId == me && m.PinnedAt != null).MaxAsync(m => (int?)m.PinOrder, ct) ?? -1) + 1 : 0;
            await db.Members.Where(m => m.ConversationId == id && m.UserId == me).ExecuteUpdateAsync(s => s.SetProperty(m => m.PinnedAt, at).SetProperty(m => m.PinOrder, end), ct);
            await tx.CommitAsync(ct);
        }
        live.ConversationsChanged([me]);
        return Results.NoContent();
    }

    public sealed record PinOrderRequest(Guid[]? Order);

    /// <summary>Puts this person's pins in the order given, which names each of them once and nothing else.</summary>
    private static async Task<IResult> OrderPins(PinOrderRequest request, HttpContext http, GomDbContext db, Chat.Live.LiveDelivery live,
        Microsoft.Extensions.Options.IOptions<Chat.ChatOptions> options, CancellationToken ct)
    {
        if (request.Order is not { } order || order.Length > options.Value.MaxPinnedConversations || order.Distinct().Count() != order.Length) return InvalidSwitch();
        var me = GomClaims.User(http.User);
        await using (var tx = await db.Database.BeginTransactionAsync(ct))
        {
            await Locks.Person(db, me, ct);
            var pinned = await db.Members.Where(m => m.UserId == me && m.PinnedAt != null).Select(m => m.ConversationId).ToListAsync(ct);
            if (order.Length == 0 || pinned.Count != order.Length || !order.All(pinned.Contains)) return InvalidSwitch();
            for (var i = 0; i < order.Length; i++)
            {
                var id = order[i];
                var place = i;
                await db.Members.Where(m => m.ConversationId == id && m.UserId == me).ExecuteUpdateAsync(s => s.SetProperty(m => m.PinOrder, place), ct);
            }
            await tx.CommitAsync(ct);
        }
        live.ConversationsChanged([me]);
        return Results.NoContent();
    }

    /// <summary>
    /// Marks it unread, to come back to, or clears that mark. The read position does not move: others who see how far you have read would
    /// see it go back. Reading the conversation clears the mark too.
    /// </summary>
    private static async Task<IResult> SetUnread(Guid id, SwitchRequest request, HttpContext http, GomDbContext db, Chat.Live.LiveDelivery live, CancellationToken ct)
    {
        if (request.On is not { } on) return InvalidSwitch();
        var me = GomClaims.User(http.User);
        if (await Threads.Refusal(db, id, ct) is { } thread) return thread;
        var changed = await db.Members.Where(m => m.ConversationId == id && m.UserId == me).ExecuteUpdateAsync(s => s.SetProperty(m => m.MarkedUnread, on), ct);
        if (changed == 0) return Results.NotFound();
        live.ConversationsChanged([me]);
        return Results.NoContent();
    }

    /// <summary>Hides it from this person's list until something new is said in it, or shows it again. The conversation itself is untouched.</summary>
    private static async Task<IResult> SetWordsHidden(Guid id, SwitchRequest request, HttpContext http, GomDbContext db, Chat.Live.LiveDelivery live, CancellationToken ct)
    {
        if (request.On is not { } on) return InvalidSwitch();
        var me = GomClaims.User(http.User);
        if (await Threads.Refusal(db, id, ct) is { } thread) return thread;
        if (await db.Members.Where(m => m.ConversationId == id && m.UserId == me).ExecuteUpdateAsync(s => s.SetProperty(m => m.WordsHidden, on), ct) == 0) return Results.NotFound();
        live.ConversationsChanged([me]);
        return Results.NoContent();
    }

    /// <summary>This person's own colour and background for the conversation. Nobody else sees it, so it needs no friendship and writes no line.</summary>
    private static async Task<IResult> SetOwnLook(Guid id, LookRequest request, HttpContext http, GomDbContext db, Chat.Live.LiveDelivery live, CancellationToken ct)
    {
        if (request.Palette is { } p && !Appearance.Palettes.Contains(p)) return Results.BadRequest(new { error = "invalid_palette" });
        if (request.Pattern is { } q && !Appearance.Patterns.Contains(q)) return Results.BadRequest(new { error = "invalid_pattern" });
        var me = GomClaims.User(http.User);
        if (await Threads.Refusal(db, id, ct) is { } thread) return thread;
        var changed = await db.Members.Where(m => m.ConversationId == id && m.UserId == me)
            .ExecuteUpdateAsync(s => s.SetProperty(m => m.OwnPalette, request.Palette).SetProperty(m => m.OwnPattern, request.Pattern), ct);
        if (changed == 0) return Results.NotFound();
        live.ConversationsChanged([me]);
        return Results.NoContent();
    }

    private static async Task<IResult> SetHidden(Guid id, SwitchRequest request, HttpContext http, GomDbContext db, Chat.Live.LiveDelivery live, CancellationToken ct)
    {
        if (request.On is not { } on) return InvalidSwitch();
        var me = GomClaims.User(http.User);
        if (await Threads.Refusal(db, id, ct) is { } thread) return thread;
        if (await Announcing(db, id, ct)) return NotAllowed();
        var newest = await db.Conversations.Where(c => c.Id == id).Select(c => (long?)c.LastSeq).SingleOrDefaultAsync(ct);
        long? hidden = on ? newest : null;
        var changed = newest is null ? 0 : await db.Members.Where(m => m.ConversationId == id && m.UserId == me).ExecuteUpdateAsync(s => s.SetProperty(m => m.HiddenSeq, hidden), ct);
        if (changed == 0) return Results.NotFound();
        live.ConversationsChanged([me]);
        return Results.NoContent();
    }

    /// <summary>
    /// Deletes the conversation for this person only: everything said so far is gone for them (as if they had joined now), and it leaves
    /// their list until something new is said. Everyone else keeps it all. They stay in the conversation, and nothing reads as unread.
    /// </summary>
    private static async Task<IResult> Clear(Guid id, HttpContext http, GomDbContext db, Chat.Live.LiveDelivery live, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        if (await Threads.Refusal(db, id, ct) is { } thread) return thread;
        if (await Announcing(db, id, ct)) return NotAllowed();
        var newest = await db.Conversations.Where(c => c.Id == id).Select(c => (long?)c.LastSeq).SingleOrDefaultAsync(ct);
        if (newest is not { } upTo) return Results.NotFound();
        var changed = await db.Members.Where(m => m.ConversationId == id && m.UserId == me).ExecuteUpdateAsync(s => s
            .SetProperty(m => m.ClearedSeq, m => m.ClearedSeq > upTo ? m.ClearedSeq : upTo)
            .SetProperty(m => m.LastReadSeq, m => m.LastReadSeq > upTo ? m.LastReadSeq : upTo)
            .SetProperty(m => m.HiddenSeq, (long?)upTo)
            .SetProperty(m => m.MarkedUnread, false)
            .SetProperty(m => m.PinnedAt, (DateTimeOffset?)null), ct);
        if (changed == 0) return Results.NotFound();
        live.ConversationCleared(me, id, upTo);
        live.ConversationsChanged([me]);
        return Results.NoContent();
    }

    private static async Task<IResult> OpenDirect(OpenRequest request, HttpContext http, GomDbContext db, TimeProvider clock, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var other = await FriendEndpoints.FindMember(db, request.GomId, ct);
        if (other is null) return Results.Json(new { error = "user_not_found" }, statusCode: StatusCodes.Status404NotFound);
        if (other == me) return Results.Json(new { error = "cannot_chat_self" }, statusCode: StatusCodes.Status400BadRequest);

        var (low, high) = Friendship.Order(me, other.Value);
        // A new conversation needs a friend. (A blocked pair is never friends: blocking removes the friendship.)
        var friends = await db.Friendships.AnyAsync(f => f.UserLow == low && f.UserHigh == high && f.Status == FriendStatus.Accepted, ct);
        if (!friends) return Results.Json(new { error = "not_friends" }, statusCode: StatusCodes.Status403Forbidden);

        var chat = await DirectBetween(db, clock, me, low, high, ct);
        return chat is null ? Results.StatusCode(StatusCodes.Status503ServiceUnavailable) : Results.Ok(new { id = chat.Value });
    }

    /// <summary>
    /// The one conversation of a pair, made if it is not there yet (and null if two made it at once and the retry failed). A pair has one
    /// conversation (unique key): the loser of the insert finds the winner's. Opened by "message" and when a friend request is accepted.
    /// </summary>
    internal static async Task<Guid?> DirectBetween(GomDbContext db, TimeProvider clock, Guid creator, Guid low, Guid high, CancellationToken ct)
    {
        var key = $"{low}:{high}";
        for (var attempt = 0; attempt < 2; attempt++)
        {
            var existing = await db.Conversations.Where(c => c.DirectKey == key).Select(c => (Guid?)c.Id).SingleOrDefaultAsync(ct);
            if (existing is not null) return existing;

            var now = clock.GetUtcNow();
            var chat = new Conversation { Id = Guid.NewGuid(), Kind = ConversationKind.Direct, DirectKey = key, CreatedBy = creator, CreatedAt = now };
            db.Conversations.Add(chat);
            db.Members.Add(new ConversationMember { ConversationId = chat.Id, UserId = low, JoinedAt = now });
            db.Members.Add(new ConversationMember { ConversationId = chat.Id, UserId = high, JoinedAt = now });
            try
            {
                await db.SaveChangesAsync(ct);
                return chat.Id;
            }
            catch (DbUpdateException e) when (e.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
            {
                db.ChangeTracker.Clear();
            }
        }
        return null;
    }

    /// <summary>
    /// Mutes a conversation for this person only: until they turn it back on, or with <c>until</c> for a while (the phone works out the
    /// time, so "until 8 in the morning" is its own morning). Unmuting clears both. Their other devices are told to reload the list.
    /// </summary>
    private static async Task<IResult> SetMute(Guid id, MuteRequest request, HttpContext http, GomDbContext db, TimeProvider clock, Chat.Live.LiveDelivery live, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        if (await Threads.Refusal(db, id, ct) is { } thread) return thread;
        if (request.Muted is not { } muted) return InvalidMute();
        var now = clock.GetUtcNow();
        if (request.Until is { } until && (!muted || until <= now || until > now + LongestMute)) return InvalidMute();
        var always = muted && request.Until is null;
        var ends = request.Until?.ToUniversalTime();
        var changed = await db.Members.Where(m => m.ConversationId == id && m.UserId == me)
            .ExecuteUpdateAsync(s => s.SetProperty(m => m.Muted, always).SetProperty(m => m.MutedUntil, ends), ct);
        if (changed == 0) return Results.NotFound();
        live.ConversationsChanged([me]);
        return Results.NoContent();
    }

    /// <summary>The announcement channel is the same for everyone: it is not hidden, cleared or restyled by one person.</summary>
    private static Task<bool> Announcing(GomDbContext db, Guid id, CancellationToken ct) => db.Conversations.AnyAsync(c => c.Id == id && c.Kind == ConversationKind.Announce, ct);

    private static IResult NotAllowed() => Results.Json(new { error = "not_allowed" }, statusCode: StatusCodes.Status403Forbidden);

    private static IResult InvalidMute() => Results.Json(new { error = "invalid_mute" }, statusCode: StatusCodes.Status400BadRequest);

    /// <summary>
    /// Anyone in a conversation sets its colour and background for everyone in it, or gives each person their own back (null). A line
    /// in the conversation says who changed it, as a rename does; setting what it already is changes nothing and says nothing. A
    /// one-to-one chat needs the two to still be friends, as a message does.
    /// </summary>
    private static async Task<IResult> SetLook(Guid id, LookRequest request, HttpContext http, GomDbContext db, LiveDelivery live, TimeProvider clock, CancellationToken ct)
    {
        if (request.Palette is { } p && !Appearance.Palettes.Contains(p)) return Results.BadRequest(new { error = "invalid_palette" });
        if (request.Pattern is { } q && !Appearance.Patterns.Contains(q)) return Results.BadRequest(new { error = "invalid_pattern" });
        var me = GomClaims.User(http.User);
        var access = await Access.Of(db, id, me, ct);
        if (access is null) return Results.NotFound();
        if (access.Kind == ConversationKind.Thread) return ApiErrors.Error(StatusCodes.Status400BadRequest, "not_on_a_thread");
        if (access.Kind == ConversationKind.Announce) return Results.Json(new { error = "not_allowed" }, statusCode: StatusCodes.Status403Forbidden);   // the same for everyone
        if (access.Kind == ConversationKind.Direct && !await Friendships.StillFriends(db, id, me, ct))
            return Results.Json(new { error = "not_friends" }, statusCode: StatusCodes.Status403Forbidden);

        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await Conversations.Lock(db, id, ct);   // the same lock a send takes, so the notice gets its number in order
        if (!await db.Members.AnyAsync(m => m.ConversationId == id && m.UserId == me, ct)) return Results.NotFound();
        var before = await db.Conversations.Where(c => c.Id == id).Select(c => new { c.Palette, c.Pattern }).SingleAsync(ct);
        if (before.Palette == request.Palette && before.Pattern == request.Pattern) return Results.NoContent();
        await db.Conversations.Where(c => c.Id == id).ExecuteUpdateAsync(s => s.SetProperty(c => c.Palette, request.Palette).SetProperty(c => c.Pattern, request.Pattern), ct);
        var notice = await Notices.Write(db, id, me, NoticeKind.Restyled, null, "", clock.GetUtcNow(), ct);
        var everyone = await db.Members.Where(m => m.ConversationId == id).Select(m => m.UserId).ToListAsync(ct);
        await tx.CommitAsync(ct);
        live.ConversationsChanged(everyone);
        await Notices.Publish(db, live, notice, ct);
        return Results.NoContent();
    }

    private static async Task<IResult> List(HttpContext http, GomDbContext db, TimeProvider clock, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var now = clock.GetUtcNow();
        var rows = await (
            from m in db.Members
            where m.UserId == me
            join c in db.Conversations on m.ConversationId equals c.Id
            where c.Kind != ConversationKind.Thread   // a group's threads are listed inside it (ThreadEndpoints)
            orderby (c.LastMessageAt ?? c.CreatedAt) descending
            select new
            {
                c.Id, c.Kind, c.Title, c.LastSeq, c.JoinApproval, c.Palette, c.Pattern, c.DisappearSeconds, c.AvatarId, m.Role, m.LastReadSeq, m.Muted, m.MutedUntil, m.PinnedAt, m.PinOrder, m.DeliveredSeq, m.OwnPalette, m.OwnPattern, m.WordsHidden, m.MarkedUnread, m.HiddenSeq,
                MemberCount = db.Members.Count(o => o.ConversationId == c.Id),
                // Only a 1:1 chat has one (a group shows its own name and picture). Ordered and first, so PostgreSQL looks for it in this chat alone;
                // unordered, EF numbers every member of every chat on the server and joins them.
                Peer = db.Members.Where(o => c.Kind == ConversationKind.Direct && o.ConversationId == c.Id && o.UserId != me)
                    .Join(db.Users, o => o.UserId, u => u.Id, (o, u) => new
                    {
                        u.Id, u.GomId, u.DisplayName, u.AvatarId, Deleted = u.DeletedAt != null,
                        Friend = db.Friendships.Any(f => ((f.UserLow == me && f.UserHigh == u.Id) || (f.UserLow == u.Id && f.UserHigh == me)) && f.Status == FriendStatus.Accepted),
                    }).OrderBy(p => p.Id).FirstOrDefault(),
                Last = db.Messages.Where(x => x.ConversationId == c.Id && x.Seq > m.JoinedSeq && x.Seq > m.ClearedSeq && (x.Notice == null || x.Notice == NoticeKind.Call) && !db.Hides.Any(h => h.UserId == me && h.MessageId == x.Id)).OrderByDescending(x => x.Seq)
                    .Join(db.Users, x => x.SenderId, u => u.Id, (x, u) => new
                    {
                        x.Seq, Body = x.Body.Length > PreviewChars ? x.Body.Substring(0, PreviewChars) : x.Body, x.Sticker, x.CreatedAt, Deleted = x.DeletedAt != null, Removed = x.RemovedBy != null, SenderId = u.Id, u.DisplayName,
                        Attached = db.Attachments.Where(a => a.MessageId == x.Id).OrderBy(a => a.Position).Select(a => (AttachmentKind?)a.Kind).FirstOrDefault(),
                        x.Id, x.ClientId, x.ReplyToId, x.KeyNumber, x.DeviceId, x.Ciphertext, x.Signature, x.Revision,
                    }).FirstOrDefault(),
                // A notice is not unread, except a call this person missed (rang out, or found them busy). Counted no further than
                // UnreadMost: the page shows "99+" past 99, and someone far behind in a big group would otherwise wait for every one.
                Unread = db.Messages.Where(x => x.ConversationId == c.Id && x.Seq > m.LastReadSeq && x.SenderId != me && x.DeletedAt == null
                    && (x.Notice == null || (x.Notice == NoticeKind.Call && db.Calls.Any(k => k.MessageId == x.Id && k.CalleeId == me && (k.Outcome == CallOutcome.Missed || k.Outcome == CallOutcome.Busy))))
                    && !db.Hides.Any(h => h.UserId == me && h.MessageId == x.Id)).OrderBy(x => x.Seq).Take(UnreadMost).Count(),
                // The oldest unread message that names this person (or says "@all"), looked for among the first MentionScan unread ones.
                FirstMention = db.Messages.Where(x => x.ConversationId == c.Id && x.Seq > m.LastReadSeq).OrderBy(x => x.Seq).Take(MentionScan)
                    .Where(x => x.DeletedAt == null && x.Notice == null && (x.MentionsAll || x.Mentions.Contains(me))
                        && !db.Hides.Any(h => h.UserId == me && h.MessageId == x.Id)).Select(x => new { x.Seq, x.Id }).FirstOrDefault(),
            }).ToListAsync(ct);

        // A call's line is the last thing too (Notices: a call is the one notice that is): its call is found from the lines, by their ids. Joined inside the
        // query above, EF numbers every call on the server for it.
        var calls = await Chat.Notices.CallsOf(db, rows.Where(r => r.Last is not null).Select(r => r.Last!.Id).ToList(), ct);

        // Each group's threads by id: a thread's address or a live event of it is then known to be that group's.
        var threadIds = (await (
            from m in db.Members
            where m.UserId == me
            join c in db.Conversations on m.ConversationId equals c.Id
            where c.ParentId != null
            select new { Group = c.ParentId!.Value, c.Id }).ToListAsync(ct)).ToLookup(t => t.Group, t => t.Id);

        // Unread messages of the threads this person wrote in or is named in, by group (THR-12).
        var followed = await (
            from m in db.Members
            where m.UserId == me
            join c in db.Conversations on m.ConversationId equals c.Id
            where c.ParentId != null && db.Messages.Any(x => x.ConversationId == c.Id && x.Seq > m.JoinedSeq && (x.SenderId == me || x.MentionsAll || x.Mentions.Contains(me)))
            select new
            {
                Group = c.ParentId!.Value,
                Unread = db.Messages.Where(x => x.ConversationId == c.Id && x.Seq > m.LastReadSeq && x.SenderId != me && x.DeletedAt == null && x.Notice == null
                    && !db.Hides.Any(h => h.UserId == me && h.MessageId == x.Id)).OrderBy(x => x.Seq).Take(UnreadMost).Count(),
            }).ToListAsync(ct);
        var threadUnread = followed.GroupBy(f => f.Group).ToDictionary(g => g.Key, g => Math.Min(UnreadMost, g.Sum(f => f.Unread)));

        // The announcements first, then pinned ones, in the order this person arranged them. Hidden ones are listed too, marked, so a search can find them; the page leaves them out of view.
        var ordered = rows.OrderByDescending(r => r.Kind == ConversationKind.Announce).ThenByDescending(r => r.PinnedAt.HasValue).ThenBy(r => r.PinnedAt.HasValue ? r.PinOrder : 0).ToList();
        return Results.Ok(ordered.Select(r => new
        {
            id = r.Id,
            kind = r.Kind.ToString().ToLowerInvariant(),
            title = r.Kind == ConversationKind.Direct ? r.Peer?.DisplayName : r.Title,
            // A Gom ID is shown to friends only: after an unfriend or a block the chat stays, its ID does not.
            peer = r.Kind == ConversationKind.Direct && r.Peer is not null ? new { id = r.Peer.Id, gomId = r.Peer.Friend ? r.Peer.GomId : null, displayName = r.Peer.DisplayName, avatar = r.Peer.AvatarId, deleted = r.Peer.Deleted } : null,
            memberCount = r.MemberCount,
            lastSeq = r.LastSeq,
            lastReadSeq = r.LastReadSeq,
            deliveredSeq = r.DeliveredSeq,
            unread = r.Unread,
            threadUnread = threadUnread.GetValueOrDefault(r.Id),
            threads = threadIds[r.Id],
            // Someone wrote your name (or "@all") in what you have not read: the list marks it, and the thread jumps to the first one.
            mentioned = r.FirstMention is not null,
            firstMentionSeq = r.FirstMention?.Seq,
            firstMentionId = r.FirstMention?.Id,
            muted = r.Muted || r.MutedUntil > now,
            mutedUntil = r.MutedUntil > now ? r.MutedUntil : null,
            joinApproval = r.Kind == ConversationKind.Group && r.JoinApproval,
            // Your place in a group (the owner's invite can add people only to a group they lead or are a deputy of); null for a 1:1 chat.
            role = r.Kind == ConversationKind.Group ? r.Role.ToString().ToLowerInvariant() : null,
            // A group's picture; a 1:1 chat shows the other person's (peer.avatar).
            avatar = r.Kind == ConversationKind.Group ? r.AvatarId : null,
            // Its own colour and background, the same for everyone in it; null: each person's own.
            palette = r.Palette,
            pattern = r.Pattern,
            myPalette = r.OwnPalette,
            myPattern = r.OwnPattern,
            wordsHidden = r.WordsHidden,
            // Disappearing messages: how long a message sent now lasts, in seconds; null: for good.
            disappearSeconds = r.DisappearSeconds,
            pinned = r.PinnedAt is not null,
            markedUnread = r.MarkedUnread,
            // Hidden until something is said after it was hidden (a notice does not bring it back).
            hidden = r.Kind != ConversationKind.Announce && r.HiddenSeq is { } h && (r.Last is null || r.Last.Seq <= h),
            lastMessage = r.Last is null ? null : new
            {
                seq = r.Last.Seq, body = r.Last.Body, createdAt = r.Last.CreatedAt, deleted = r.Last.Deleted, removed = r.Last.Removed,
                attachment = r.Last.Attached is { } kind ? Uploads.AttachmentDto.KindName(kind) : null,
                sticker = r.Last.Deleted ? null : r.Last.Sticker,
                sender = new { id = r.Last.SenderId, displayName = r.Last.DisplayName },
                call = calls.GetValueOrDefault(r.Last.Id),
                clientId = r.Last.ClientId,
                // An encrypted message is previewed by the device, which needs all of it to check the signature.
                @sealed = r.Last.Deleted ? null : SealedDto.From(r.Last.KeyNumber, r.Last.DeviceId, r.Last.Ciphertext, r.Last.Signature, r.Last.ReplyToId, r.Last.Revision),
            },
        }));
    }
}
