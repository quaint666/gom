namespace Gom.Web.Push;

/// <summary>The wait before a held notification is looked at again (NOT-18). Tests put one in its place that they end by hand.</summary>
public interface IPushHold
{
    Task Wait(TimeSpan time, CancellationToken ct);
}

/// <summary>The real one: the clock's own wait.</summary>
public sealed class TimedPushHold : IPushHold
{
    public Task Wait(TimeSpan time, CancellationToken ct) => Task.Delay(time, ct);
}
