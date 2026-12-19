namespace Gom.Web.Push;

/// <summary>
/// Sends to one device one after another, in the order asked for, and to different devices side by side: a push service that does
/// not answer holds up only its own device. At most <paramref name="most"/> sends are unfinished at once; past that, the caller
/// waits, so its queue fills and drops rather than this growing without end.
/// </summary>
public sealed class DeviceLanes(int most)
{
    private readonly Dictionary<Guid, Task> _last = [];
    private readonly SemaphoreSlim _room = new(Math.Max(1, most));

    /// <summary>Waits until another send would fit: asked before the next job is taken, so it waits in the queue, not here.</summary>
    public async Task Room(CancellationToken ct)
    {
        await _room.WaitAsync(ct);
        _room.Release();
    }

    /// <summary>Puts a send in the device's lane and hands its task to <paramref name="sends"/>.</summary>
    public async Task Add(List<Task> sends, Guid device, Func<Task> send, CancellationToken ct)
    {
        await _room.WaitAsync(ct);
        lock (_last) sends.Add(_last[device] = After(_last.GetValueOrDefault(device, Task.CompletedTask), send));
    }

    private async Task After(Task before, Func<Task> send)
    {
        // Never on the caller's turn (it holds the lock), and a send that failed does not stop the ones behind it.
        await before.ConfigureAwait(ConfigureAwaitOptions.ForceYielding | ConfigureAwaitOptions.SuppressThrowing);
        try { await send(); }
        finally { _room.Release(); }
    }
}
