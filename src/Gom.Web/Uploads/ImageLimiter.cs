namespace Gom.Web.Uploads;

/// <summary>
/// Lets only so many pictures (one, as set up by default) be decoded and encoded at once: each takes about half a second of CPU
/// and a couple of hundred megabytes at its biggest. A caller that waits too long gets null (a 503).
/// </summary>
public sealed class ImageLimiter(int slots, TimeSpan wait)
{
    private readonly SemaphoreSlim _slots = new(slots, slots);

    public async Task<T?> RunAsync<T>(Func<T> work) where T : class
    {
        Telemetry.PicturesWaiting.Add(1);
        bool mine;
        try { mine = await _slots.WaitAsync(wait); }
        finally { Telemetry.PicturesWaiting.Add(-1); }
        if (!mine) { Telemetry.PicturesRefused.Add(1); return null; }
        try { return await Task.Run(work); }
        finally { _slots.Release(); }
    }
}
