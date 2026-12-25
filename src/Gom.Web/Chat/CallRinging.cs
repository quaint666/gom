using Gom.Web.Chat.Live;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Gom.Web.Chat;

/// <summary>
/// The "incoming" frame goes out once, as a call starts. A page that opens or reconnects while the call still rings is told as it
/// connects (CAL-38).
/// </summary>
public static class CallRinging
{
    public static async Task TellIfRinging(Connection connection, IServiceScopeFactory scopes, TimeProvider clock, CancellationToken ct)
    {
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<GomDbContext>();
        var since = clock.GetUtcNow().AddSeconds(-scope.ServiceProvider.GetRequiredService<IOptions<CallOptions>>().Value.RingSeconds);
        var call = await (from k in db.Calls
                          where k.CalleeId == connection.UserId && k.State == CallState.Ringing && k.CreatedAt > since
                          join u in db.Users on k.CallerId equals u.Id
                          select new { k.Id, k.ConversationId, k.Video, Caller = u.Id, u.DisplayName }).AsNoTracking().FirstOrDefaultAsync(ct);
        if (call is null) return;
        connection.TryEnqueue(Frames.CallIncoming(call.Id, call.ConversationId, new PersonDto(call.Caller, call.DisplayName), call.Video));
        // It may have ended or been answered while this was read, with that news queued first: then the page is told to stop.
        var state = await db.Calls.Where(k => k.Id == call.Id).Select(k => new { k.State, k.Outcome }).SingleOrDefaultAsync(ct);
        if (state?.State == CallState.Ringing) return;
        connection.TryEnqueue(state?.State == CallState.Active ? Frames.CallAnsweredElsewhere(call.Id, call.ConversationId)
            : Frames.CallEnded(call.Id, call.ConversationId, CallRecords.Name(state?.Outcome ?? CallOutcome.Failed)));
    }
}
