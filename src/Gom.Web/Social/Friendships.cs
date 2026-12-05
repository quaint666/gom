using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Web.Social;

/// <summary>Questions about two people being friends.</summary>
public static class Friendships
{
    /// <summary>In a one-to-one conversation, both must still be friends (an unfriend or a block ends sending, not reading).</summary>
    internal static async Task<bool> StillFriends(GomDbContext db, Guid conversation, Guid me, CancellationToken ct)
    {
        var peer = await db.Members.Where(m => m.ConversationId == conversation && m.UserId != me).Select(m => m.UserId).SingleAsync(ct);
        var (low, high) = Friendship.Order(me, peer);
        return await db.Friendships.AnyAsync(f => f.UserLow == low && f.UserHigh == high && f.Status == FriendStatus.Accepted, ct);
    }
}
