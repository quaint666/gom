namespace Gom.Web.Chat;

/// <summary>Who may start a call how often: a bucket per person, apart from the one for messages.</summary>
public sealed class CallLimiter(SendLimiter bucket)
{
    public TimeSpan? TryTake(Guid caller) => bucket.TryTake(caller);
}
