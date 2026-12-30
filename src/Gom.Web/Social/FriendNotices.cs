using System.Collections.Concurrent;
using Gom.Web.Chat.Live;
using Gom.Web.Push;

namespace Gom.Web.Social;

/// <summary>
/// Tells people about their friend requests: open pages at once (the badge and a toast), and every device with a push, so a request
/// is never waiting unseen. Told after the change is saved; never fails it.
/// </summary>
public sealed class FriendNotices(LiveDelivery live, PushQueue push, TimeProvider clock)
{
    /// <summary>How long a request withdrawn and made again is not news (FRD-18).</summary>
    private static readonly TimeSpan RepeatQuiet = TimeSpan.FromHours(1);

    /// <summary>When each person was last told of each asker, and whether what waits now was made again since. In memory: a restart forgets.</summary>
    private readonly ConcurrentDictionary<(Guid Asker, Guid Asked), (DateTimeOffset Told, bool Quiet)> _told = new();

    /// <summary><paramref name="asker"/> asked <paramref name="asked"/>, who is told, unless they were within the hour.</summary>
    public void Asked(Guid asker, string askerName, Guid asked)
    {
        var now = clock.GetUtcNow();
        foreach (var old in _told.Where(t => now - t.Value.Told >= RepeatQuiet)) _told.TryRemove(old);
        var quiet = _told.TryGetValue((asker, asked), out var last);
        _told[(asker, asked)] = quiet ? (last.Told, true) : (now, false);
        live.FriendsChanged([asked]);   // their lists change either way
        if (quiet) return;
        push.Enqueue(new PushJob(Guid.Empty, 0, asker, askerName, 0, 0, Friend: FriendEvent.Request, Told: asked));
    }

    /// <summary>Whether the request waiting from <paramref name="asker"/> is one made again, which no open page is to announce.</summary>
    public bool Quiet(Guid asker, Guid asked) => _told.TryGetValue((asker, asked), out var last) && last.Quiet && clock.GetUtcNow() - last.Told < RepeatQuiet;

    /// <summary>The request was answered by the one asked: another one is news.</summary>
    public void Answered(Guid asker, Guid asked) => _told.TryRemove((asker, asked), out _);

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
