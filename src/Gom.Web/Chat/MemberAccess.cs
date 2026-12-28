using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Web.Chat;

/// <summary>What a person may see of a conversation they are in.</summary>
/// <param name="Kind">One-to-one, group, thread, or the announcement channel.</param>
/// <param name="SeesAfter">They see only messages after this number: what was said before they joined, or before they deleted the
/// conversation for themself, is not theirs to read.</param>
/// <param name="Role">Plain member, deputy or leader (only a group has the last two; in a thread, the person's place in its group).</param>
/// <param name="Parent">A thread's group, else null.</param>
/// <param name="ThreadClosed">A thread somebody closed: nothing is written there.</param>
public sealed record Access(ConversationKind Kind, long SeesAfter, GroupRole Role, Guid? Parent = null, bool ThreadClosed = false)
{
    /// <summary>A group's main chat or one of its threads.</summary>
    public bool InGroup => Kind is ConversationKind.Group or ConversationKind.Thread;

    /// <summary>Null when this person is not in the conversation: the same answer as "there is no such conversation".</summary>
    public static Task<Access?> Of(GomDbContext db, Guid conversation, Guid person, CancellationToken ct) =>
        (from m in db.Members
         where m.ConversationId == conversation && m.UserId == person
         join c in db.Conversations on m.ConversationId equals c.Id
         select new Access(c.Kind, m.JoinedSeq > m.ClearedSeq ? m.JoinedSeq : m.ClearedSeq,
             c.ParentId == null ? m.Role : db.Members.Where(g => g.ConversationId == c.ParentId && g.UserId == person).Select(g => g.Role).FirstOrDefault(),
             c.ParentId, c.ThreadClosedAt != null)).SingleOrDefaultAsync(ct);
}
