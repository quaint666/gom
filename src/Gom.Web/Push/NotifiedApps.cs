namespace Gom.Web.Push;

/// <summary>
/// Which apps were woken for a message of which chat and not yet told it was read (NOT-19), so only a phone with something to
/// close hears of a read. In memory: a restart forgets, and such a notification closes when Gom is next opened there (NOT-17).
/// </summary>
public sealed class NotifiedApps
{
    public sealed record App(Guid Device, Guid Session);

    private readonly Dictionary<(Guid Person, Guid Conversation), HashSet<App>> _waiting = [];

    public void Add(Guid person, Guid conversation, Guid device, Guid session)
    {
        lock (_waiting)
        {
            if (!_waiting.TryGetValue((person, conversation), out var apps)) _waiting[(person, conversation)] = apps = [];
            apps.Add(new App(device, session));
        }
    }

    /// <summary>The apps to tell, forgotten as they are taken. The one the reading came from has seen it already.</summary>
    public Guid[] Take(Guid person, Guid conversation, Guid readOn)
    {
        lock (_waiting)
            return _waiting.Remove((person, conversation), out var apps) ? [.. apps.Where(a => a.Session != readOn).Select(a => a.Device)] : [];
    }
}
