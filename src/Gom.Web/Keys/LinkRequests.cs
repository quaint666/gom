namespace Gom.Web.Keys;

/// <summary>
/// The requests to be given keys, held in memory (docs/encryption.md §5): each belongs to the session that made it, lasts
/// <see cref="Lifetime"/>, and takes one answer, handed out once. The new device's public key is never here: it is only in the
/// code on its screen. A restart drops them, and the new device shows a new code.
/// </summary>
public sealed class LinkRequests(TimeProvider clock)
{
    public static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(2);

    public sealed class Request
    {
        public required Guid User { get; init; }
        public required Guid Session { get; init; }
        public required DateTimeOffset Expires { get; init; }
        internal byte[]? Sealed;
        /// <summary>Set once the sealed keys have been taken in: no second answer.</summary>
        public bool Answered { get; internal set; }
    }

    private readonly Dictionary<Guid, Request> _requests = [];
    private readonly Lock _lock = new();

    /// <summary>A new request for this session, taking the place of its last one.</summary>
    public Guid Open(Guid user, Guid session)
    {
        var now = clock.GetUtcNow();
        lock (_lock)
        {
            foreach (var (old, r) in _requests.Where(p => p.Value.Expires <= now || p.Value.Session == session).ToList()) _requests.Remove(old);
            var id = Guid.NewGuid();
            _requests[id] = new Request { User = user, Session = session, Expires = now + Lifetime };
            return id;
        }
    }

    /// <summary>The request, if it is this person's and has not run out.</summary>
    public Request? Find(Guid id, Guid user)
    {
        lock (_lock) return _requests.TryGetValue(id, out var r) && r.User == user && r.Expires > clock.GetUtcNow() ? r : null;
    }

    /// <summary>Takes the answer in; false when there is one already.</summary>
    public bool Answer(Request request, byte[] sealedKeys)
    {
        lock (_lock)
        {
            if (request.Answered) return false;
            (request.Sealed, request.Answered) = (sealedKeys, true);
            return true;
        }
    }

    /// <summary>The answer, once; null while there is none. Taking it closes the request.</summary>
    public byte[]? Take(Guid id, Request request)
    {
        lock (_lock)
        {
            if (request.Sealed is not { } sealedKeys) return null;
            request.Sealed = null;
            _requests.Remove(id);
            return sealedKeys;
        }
    }
}
