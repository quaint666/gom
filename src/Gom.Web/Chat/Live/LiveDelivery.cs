using Gom.Web.Data;
using Gom.Web.Social;
using Microsoft.EntityFrameworkCore;

namespace Gom.Web.Chat.Live;

/// <summary>Tells connected members about a new message. Runs only after the commit, and never fails the send.</summary>
public sealed class LiveDelivery(ConnectionRegistry registry, ILogger<LiveDelivery> logger)
{
    /// <summary>Tells these people's devices to reload their list of conversations.</summary>
    public void ConversationsChanged(IEnumerable<Guid> people)
    {
        var frame = Frames.ConversationsChanged();
        foreach (var person in people.Distinct())
            foreach (var connection in registry.For(person))
                connection.TryEnqueue(frame);
    }

    /// <summary>The cards about the person's own account changed: their open pages look again (each is shown only its own).</summary>
    public void AccountNoticesChanged(Guid person, Guid? except = null)
    {
        var frame = Frames.AccountNoticesChanged();
        foreach (var connection in registry.For(person).Where(c => c.SessionId != except))
            connection.TryEnqueue(frame);
    }

    /// <summary>Tells these people's devices that their friend requests or friends changed.</summary>
    public void FriendsChanged(IEnumerable<Guid> people)
    {
        var frame = Frames.FriendsChanged();
        foreach (var person in people.Distinct())
            foreach (var connection in registry.For(person))
                connection.TryEnqueue(frame);
    }

    /// <summary>Tells this person's own open pages how far they have read, so the others drop the badge and the notification.</summary>
    public void ReadByMe(Guid person, Guid conversation, long seq)
    {
        var frame = Frames.ReadMine(conversation, seq);
        foreach (var connection in registry.For(person))
            connection.TryEnqueue(frame);
    }

    /// <summary>Tells the other members that this person's device has it. Whatever the read receipts switch says: it is not reading.</summary>
    public async Task DeliveredChangedAsync(GomDbContext db, Guid conversation, Guid person, long seq)
    {
        try
        {
            var others = await db.Members.AsNoTracking().Where(m => m.ConversationId == conversation && m.UserId != person).Select(m => m.UserId).ToListAsync();
            var frame = Frames.Delivered(conversation, person, seq);
            foreach (var user in others)
                foreach (var connection in registry.For(user))
                    connection.TryEnqueue(frame);
        }
        catch (Exception e)
        {
            logger.LogWarning(e, "delivery notification failed; devices will see it the next time they look");
        }
    }

    /// <summary>
    /// Tells the other members that this person has read up to here, but only if they share their reading and the other member does too.
    /// Never to the reader themself.
    /// </summary>
    public async Task ReadChangedAsync(GomDbContext db, Guid conversation, Guid reader, long seq)
    {
        try
        {
            if (!await db.Users.AsNoTracking().Where(u => u.Id == reader).Select(u => u.ShareReadReceipts).SingleAsync()) return;
            if (await db.Conversations.AnyAsync(c => c.Id == conversation && c.Kind == ConversationKind.Announce)) return;   // nobody's reading shows there
            var watchers = await (from m in db.Members.AsNoTracking() where m.ConversationId == conversation && m.UserId != reader
                                  join u in db.Users on m.UserId equals u.Id where u.ShareReadReceipts
                                      && !db.Blocks.Any(b => (b.BlockerId == reader && b.BlockedId == m.UserId) || (b.BlockerId == m.UserId && b.BlockedId == reader))
                                  select m.UserId).ToListAsync();
            var frame = Frames.Read(conversation, reader, seq);
            foreach (var user in watchers)
                foreach (var connection in registry.For(user))
                    connection.TryEnqueue(frame);
        }
        catch (Exception e)
        {
            logger.LogWarning(e, "read notification failed; devices will see it the next time they look");
        }
    }

    /// <summary>
    /// Tells the other members' open pages that this person is typing. Only when both share their reading (the same switch as read
    /// receipts: someone who hides when they read does not show when they type, and does not see it either), to members of the
    /// conversation only, and in a one-to-one chat only while the two are still friends. Lost when a page is behind; never kept.
    /// </summary>
    public async Task TypingAsync(GomDbContext db, Guid conversation, Guid person, CancellationToken ct)
    {
        try
        {
            var access = await Access.Of(db, conversation, person, ct);
            if (access is null || access.Kind == ConversationKind.Announce) return;   // nobody types in the announcements
            var name = await db.Users.AsNoTracking().Where(u => u.Id == person && u.ShareReadReceipts).Select(u => u.DisplayName).SingleOrDefaultAsync(ct);
            if (name is null) return;
            if (access.Kind == ConversationKind.Direct && !await Friendships.StillFriends(db, conversation, person, ct)) return;
            var watchers = await (from m in db.Members.AsNoTracking() where m.ConversationId == conversation && m.UserId != person
                                  join u in db.Users.Unlocked() on m.UserId equals u.Id where u.ShareReadReceipts select m.UserId).ToListAsync(ct);
            var frame = Frames.Typing(conversation, person, name);
            foreach (var user in watchers)
                foreach (var connection in registry.For(user))
                    connection.TryEnqueueLossy(frame);
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            logger.LogDebug(e, "typing notification failed");   // a hint: nothing to catch up
        }
    }

    /// <summary>Tells everyone in a conversation that its pinned messages changed.</summary>
    public async Task PinsChangedAsync(GomDbContext db, Guid conversation)
    {
        try
        {
            var frame = Frames.Pins(conversation);
            foreach (var user in await db.Members.AsNoTracking().Where(m => m.ConversationId == conversation).Select(m => m.UserId).ToListAsync())
                foreach (var connection in registry.For(user)) connection.TryEnqueue(frame);
        }
        catch (Exception e)
        {
            logger.LogWarning(e, "pin notification failed; devices will see it the next time they look");
        }
    }

    /// <summary>
    /// Tells the owner's open pages that someone asked to join or wrote to them, with nothing of it: the page asks. After the commit;
    /// a failure is only logged, as the push tells too.
    /// </summary>
    public async Task OwnerNewsAsync(GomDbContext db)
    {
        try
        {
            var frame = Frames.OwnerNews();
            foreach (var owner in await db.Users.AsNoTracking().Where(u => u.IsOwner).Select(u => u.Id).ToListAsync())
                foreach (var connection in registry.For(owner)) connection.TryEnqueue(frame);
        }
        catch (Exception e)
        {
            logger.LogWarning(e, "owner notification failed; the page will see it the next time it looks");
        }
    }

    /// <summary>Tells these people's devices that a chat's keys moved a step.</summary>
    public void ChatKeysChanged(IEnumerable<Guid> people, Guid conversation)
    {
        var frame = Frames.ChatKeys(conversation);
        foreach (var person in people)
            foreach (var connection in registry.For(person)) connection.TryEnqueue(frame);
    }

    /// <summary>Tells one person's devices that they deleted a conversation for themself, up to this number.</summary>
    public void ConversationCleared(Guid person, Guid conversation, long seq)
    {
        var frame = Frames.Cleared(conversation, seq);
        foreach (var connection in registry.For(person)) connection.TryEnqueue(frame);
    }

    /// <summary>Tells one person's devices that they deleted a message for themself.</summary>
    public void MessageHidden(Guid person, Guid conversation, Guid message)
    {
        var frame = Frames.Hidden(conversation, message);
        foreach (var connection in registry.For(person)) connection.TryEnqueue(frame);
    }

    /// <summary>Sends one step of the stream (a message created or recalled) to every member's devices.</summary>
    /// <param name="eventSeq">The step's own number; for a recall it is later than the message's.</param>
    /// <param name="parentSeq">For an answer, the number of the message it quotes: members who joined after it are not shown its words or its writer.</param>
    public async Task PublishAsync(GomDbContext db, long eventSeq, string kind, MessageDto message, long? parentSeq = null)
    {
        try
        {
            // Membership is read now, not remembered: whoever is a member at this moment gets it, nobody else.
            // And a member who joined after the message was written is not told anything about it, not even that it was taken back.
            // Someone who deleted the conversation for themself after it is not told either: for them it is gone.
            var members = await db.Members.AsNoTracking().Where(m => m.ConversationId == message.ConversationId && m.JoinedSeq < message.Seq && m.ClearedSeq < message.Seq)
                .Select(m => new { m.UserId, SeesAfter = m.JoinedSeq > m.ClearedSeq ? m.JoinedSeq : m.ClearedSeq }).ToListAsync();
            // Someone who deleted this message for themself is not told of later changes to it: it would come back.
            var gone = kind == "created" ? [] : await db.Hides.AsNoTracking().Where(h => h.MessageId == message.Id).Select(h => h.UserId).ToListAsync();
            members = members.Where(m => !gone.Contains(m.UserId)).ToList();
            var frame = Frames.Live(message.ConversationId, new EventDto(eventSeq, kind, message));
            // Two readers can see one answer differently: someone who joined after the quoted message, or deleted it for themself, gets
            // the quote with nothing in it.
            var unquoted = message.Reply is null ? [] : await db.Hides.AsNoTracking().Where(h => h.MessageId == message.Reply.Id).Select(h => h.UserId).ToListAsync();
            var hidden = message.Reply is null || parentSeq is null ? frame
                : Frames.Live(message.ConversationId, new EventDto(eventSeq, kind, message with { Reply = Replies.Hidden(message.Reply.Id) }));
            foreach (var member in members)
            {
                var send = parentSeq is { } p && (member.SeesAfter >= p || unquoted.Contains(member.UserId)) ? hidden : frame;
                foreach (var connection in registry.For(member.UserId))
                    connection.TryEnqueue(send);
            }
        }
        catch (Exception e)
        {
            logger.LogWarning(e, "live delivery failed; devices will catch up from their cursor");
        }
    }
}
