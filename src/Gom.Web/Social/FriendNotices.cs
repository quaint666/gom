using Gom.Web.Chat.Live;
using Gom.Web.Push;

namespace Gom.Web.Social;

/// <summary>
/// Tells people about their friend requests: open pages at once (the badge and a toast), and every device with a push, so a request
/// is never waiting unseen. Told after the change is saved; never fails it.
/// </summary>
public sealed class FriendNotices(LiveDelivery live, PushQueue push)
{
    /// <summary><paramref name="asker"/> asked <paramref name="asked"/>, who is told.</summary>
    public void Asked(Guid asker, string askerName, Guid asked)
    {
        live.FriendsChanged([asked]);
        push.Enqueue(new PushJob(Guid.Empty, 0, asker, askerName, 0, 0, Friend: FriendEvent.Request, Told: asked));
    }

    /// <summary><paramref name="accepter"/> accepted what <paramref name="asker"/> sent: both open pages reload their lists, and the asker is told by push.</summary>
    public void Accepted(Guid accepter, string accepterName, Guid asker)
    {
        live.FriendsChanged([asker, accepter]);
        live.ConversationsChanged([asker, accepter]);   // their one-to-one chat is in both lists now
        push.Enqueue(new PushJob(Guid.Empty, 0, accepter, accepterName, 0, 0, Friend: FriendEvent.Accepted, Told: asker));
    }

    /// <summary>A request was withdrawn or declined, or a friend removed: the other person's open pages ask again, with no push.</summary>
    public void Changed(Guid other) => live.FriendsChanged([other]);
}
