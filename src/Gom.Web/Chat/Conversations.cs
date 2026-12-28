using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Web.Chat;

/// <summary>Things done to a conversation row, whatever its kind.</summary>
public static class Conversations
{
    /// <summary>
    /// The one lock on a conversation: a send, an add, an edit, a recall, a trim and a change of who leads all take it, inside their own
    /// transaction, so numbers follow the commit order and who is in it cannot change under a decision. Take it first, always: taken in
    /// another order, two of them deadlocked.
    /// </summary>
    public static async Task<int> Lock(GomDbContext db, Guid id, CancellationToken ct)
    {
        // A thread's group first: its members and keys are the group's, and every change to those holds the group.
        await db.Database.ExecuteSqlAsync($"SELECT 1 FROM conversations WHERE id = (SELECT parent_id FROM conversations WHERE id = {id}) FOR UPDATE", ct);
        return await db.Database.ExecuteSqlAsync($"SELECT 1 FROM conversations WHERE id = {id} FOR UPDATE", ct);
    }
}
