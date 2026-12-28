using Gom.Web.Chat;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;
using static Gom.Web.ApiErrors;

namespace Gom.Web.Social;

/// <summary>Who may come into a group, and putting them in: from a member adding a friend, an approval, or the owner's invite.</summary>
public static class GroupAdmission
{
    /// <summary>
    /// Puts a person into the group: they see only what comes after. Call it inside the transaction, with the group locked.
    /// Returns the refusal, or null when they are in. A request they had waiting is gone.
    /// </summary>
    internal static async Task<IResult?> AdmitAsync(GomDbContext db, Guid id, Guid person, DateTimeOffset now, int maxMembers, CancellationToken ct)
    {
        if (await db.Members.CountAsync(m => m.ConversationId == id, ct) >= maxMembers) return Error(StatusCodes.Status409Conflict, "group_full");
        var seq = await db.Conversations.Where(c => c.Id == id).Select(c => c.LastSeq).SingleAsync(ct);
        // The group's keys, if it has them: nothing before this step is theirs, and the next message needs a new key.
        var key = await db.ChatKeys.Where(c => c.ConversationId == id).Select(c => c.Number).SingleOrDefaultAsync(ct);
        db.Members.Add(new ConversationMember { ConversationId = id, UserId = person, JoinedAt = now, JoinedSeq = seq, JoinedKey = key, LastReadSeq = seq, DeliveredSeq = seq });
        await db.SaveChangesAsync(ct);
        await Threads.Join(db, id, person, now, key, ct);
        await Keys.ChatKeyEndpoints.Renew(db, id, ct);
        await db.JoinRequests.Where(x => x.ConversationId == id && x.UserId == person).ExecuteDeleteAsync(ct);
        return null;
    }

    /// <summary>
    /// A new person joins one of the owner's groups through the owner's invite or approval, as if the owner added them. When that
    /// cannot be (the owner no longer leads it or is a deputy, it is full, or it banned them) nothing happens and nothing is said: the
    /// account is still made. Call it inside the transaction; the notice it returns is published after the commit.
    /// </summary>
    internal static async Task<Message?> AdmitFromOwnerAsync(GomDbContext db, Guid group, Guid owner, Guid person, DateTimeOffset now, int maxMembers, CancellationToken ct)
    {
        await Conversations.Lock(db, group, ct);
        if (!await OwnerMayAddTo(db, group, owner, ct)) return null;
        if (await db.Bans.AnyAsync(b => b.ConversationId == group && b.UserId == person, ct)) return null;
        if (await db.Members.AnyAsync(m => m.ConversationId == group && m.UserId == person, ct)) return null;
        if (await AdmitAsync(db, group, person, now, maxMembers, ct) is not null) return null;
        return await Notices.Write(db, group, owner, NoticeKind.Added, person, "", now, ct);
    }

    /// <summary>A group the owner may put new people in from an invite or an approval: one they lead or are a deputy of.</summary>
    internal static Task<bool> OwnerMayAddTo(GomDbContext db, Guid group, Guid owner, CancellationToken ct) =>
        db.Members.AnyAsync(m => m.ConversationId == group && m.UserId == owner && m.Role != GroupRole.Member
            && db.Conversations.Any(c => c.Id == group && c.Kind == ConversationKind.Group), ct);
}
