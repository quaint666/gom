using Gom.Web.Chat;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Web.Social;

/// <summary>
/// A thread is a conversation beside its group's main chat (docs/threads-and-rooms.md), with its own numbering, so sending, history,
/// unread and delivery are the ones every conversation has. Its members are the group's: they are put in and taken out here, inside
/// the transaction that changes the group, with the group locked.
/// </summary>
public static class Threads
{
    /// <summary>Someone came into the group: each of its threads is theirs too, from what is said after now.</summary>
    internal static Task Join(GomDbContext db, Guid group, Guid person, DateTimeOffset now, int key, CancellationToken ct) =>
        db.Database.ExecuteSqlAsync($"""
            INSERT INTO conversation_members (conversation_id, user_id, joined_at, joined_seq, joined_key, last_read_seq, delivered_seq, role, muted)
            SELECT id, {person}, {now}, last_seq, {key}, last_seq, last_seq, 'member', false FROM conversations WHERE parent_id = {group}
            """, ct);

    /// <summary>Someone left the group or was taken out: its threads are no longer theirs.</summary>
    internal static Task Leave(GomDbContext db, Guid group, Guid person, CancellationToken ct) =>
        db.Members.Where(m => m.UserId == person && db.Conversations.Any(c => c.Id == m.ConversationId && c.ParentId == group)).ExecuteDeleteAsync(ct);

    /// <summary>The group is closed: nobody is in its threads any more, and each is taken out as a closed group is.</summary>
    internal static async Task Close(GomDbContext db, Guid group, DateTimeOffset now, CancellationToken ct)
    {
        await db.Members.Where(m => db.Conversations.Any(c => c.Id == m.ConversationId && c.ParentId == group)).ExecuteDeleteAsync(ct);
        await db.Pins.Where(p => db.Conversations.Any(c => c.Id == p.ConversationId && c.ParentId == group)).ExecuteDeleteAsync(ct);
        await db.Conversations.Where(c => c.ParentId == group).ExecuteUpdateAsync(s => s.SetProperty(c => c.ClosedAt, (DateTimeOffset?)now), ct);
    }

    /// <summary>The conversation whose keys and lock a conversation goes by: a thread's group, else itself.</summary>
    internal static async Task<Guid> HomeOf(GomDbContext db, Guid conversation, CancellationToken ct) =>
        await db.Conversations.Where(c => c.Id == conversation).Select(c => c.ParentId).SingleOrDefaultAsync(ct) ?? conversation;

    /// <summary>The refusal of what a thread does not have of its own (its group's settings are its settings), or null.</summary>
    internal static async Task<IResult?> Refusal(GomDbContext db, Guid conversation, CancellationToken ct) =>
        await db.Conversations.AnyAsync(c => c.Id == conversation && c.Kind == ConversationKind.Thread && db.Members.Any(m => m.ConversationId == c.Id), ct)
            ? ApiErrors.Error(StatusCodes.Status400BadRequest, "not_on_a_thread") : null;
}
