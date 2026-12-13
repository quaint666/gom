using System.Collections.Concurrent;
using Gom.Web.Chat.Live;

namespace Gom.Web.Chat;

/// <summary>
/// What the two phones say to set a call up (their offers and answers, which hold their network addresses), kept in memory only and
/// forgotten when the call ends; and the call frames to their devices. A server restart loses what a ringing call needed, and that
/// call fails; a call already connected goes on phone to phone.
/// Also the relay logins handed out: a device asks for one before it calls or answers, and the call it then starts or answers claims
/// it; each call's logins are taken back when it ends, and one no call claimed soon is taken back by the sweep.
/// And the wake-ups for the person called's apps (FCM), which ring and stop ringing a phone with Gom closed.
/// </summary>
public sealed class CallRelay(ConnectionRegistry registry, TurnRevoker revoker, Push.CallPushQueue pushes)
{
    /// <summary>Wakes the person's apps.</summary>
    public void Wake(Push.CallPush job) => pushes.Enqueue(job);

    /// <summary>Whether one of the person's open pages takes calls (its socket said so).</summary>
    public bool OnAPage(Guid person) => registry.For(person).Any(c => c.TakesCalls);

    public sealed record Descriptions(string? Offer, string? Answer, int Rev, Guid? LastFrom, string? LastType, string? LastSdp);

    /// <summary>The cameras that are on now, as (call, person): kept for a device that missed the frame.</summary>
    private readonly ConcurrentDictionary<(Guid Call, Guid Person), bool> _cameras = new();

    public void Camera(Guid call, Guid person, bool on)
    {
        if (on) _cameras[(call, person)] = true;
        else _cameras.TryRemove((call, person), out _);
    }

    public bool CameraOn(Guid call, Guid person) => _cameras.ContainsKey((call, person));

    /// <summary>Who is sharing their screen in a call, one person at a time.</summary>
    private readonly ConcurrentDictionary<Guid, Guid> _screens = new();

    /// <summary>
    /// Starts or stops this person's sharing. False: someone else is sharing, so it cannot start. <paramref name="changed"/>: whether this
    /// changed anything (a claim made again, or a stop by someone not sharing, changes nothing). Adding the holder is the one atomic step.
    /// </summary>
    public bool TryScreen(Guid call, Guid person, bool on, out bool changed)
    {
        if (!on)
        {
            changed = _screens.TryRemove(KeyValuePair.Create(call, person));
            return true;
        }
        changed = _screens.TryAdd(call, person);
        return changed || ScreenOn(call, person);
    }

    public bool ScreenOn(Guid call, Guid person) => _screens.TryGetValue(call, out var holder) && holder == person;

    /// <summary>Whether all of the person's open pages that take calls take video too.</summary>
    public bool PagesTakeVideo(Guid person) => registry.For(person).All(c => !c.TakesCalls || c.TakesVideo);

    /// <summary>Whether all of the person's open pages that take calls show a shared screen too.</summary>
    public bool PagesTakeScreen(Guid person) => registry.For(person).All(c => !c.TakesCalls || c.TakesScreen);

    private readonly ConcurrentDictionary<Guid, Descriptions> _calls = new();

    public void Offer(Guid call, string sdp) => _calls[call] = new Descriptions(sdp, null, 0, null, null, null);
    public void Answer(Guid call, string sdp) => _calls.AddOrUpdate(call, _ => new Descriptions(null, sdp, 0, null, null, null), (_, d) => d with { Answer = sdp });

    /// <summary>A new offer or answer mid-call; returns its number, so a device can tell a newer one from an older.</summary>
    public int Renegotiate(Guid call, Guid from, string type, string sdp) =>
        _calls.AddOrUpdate(call, _ => new Descriptions(null, null, 1, from, type, sdp), (_, d) => d with { Rev = d.Rev + 1, LastFrom = from, LastType = type, LastSdp = sdp }).Rev;

    public Descriptions? Of(Guid call) => _calls.TryGetValue(call, out var d) ? d : null;

    /// <summary>The call is over: what it needed is forgotten, and its relay logins are taken back.</summary>
    public void Forget(Guid call)
    {
        _calls.TryRemove(call, out _);
        _screens.TryRemove(call, out _);
        foreach (var key in _cameras.Keys.Where(k => k.Call == call)) _cameras.TryRemove(key, out _);
        List<string>? names;
        lock (_gate) _logins.Remove(call, out names);
        foreach (var name in names ?? []) revoker.Revoke(name);
    }

    private readonly Lock _gate = new();
    private readonly Dictionary<(Guid Person, Guid Session), List<(string Name, DateTimeOffset At)>> _unclaimed = [];
    private readonly Dictionary<Guid, List<string>> _logins = [];

    /// <summary>A login for a device that is about to call or answer.</summary>
    public void Issued(Guid person, Guid session, string name, DateTimeOffset at)
    {
        lock (_gate)
        {
            if (!_unclaimed.TryGetValue((person, session), out var list)) _unclaimed[(person, session)] = list = [];
            list.Add((name, at));
        }
    }

    /// <summary>A fresh login for a device already in the call (a long call).</summary>
    public void Issued(Guid call, string name)
    {
        lock (_gate)
        {
            if (!_logins.TryGetValue(call, out var list)) _logins[call] = list = [];
            list.Add(name);
        }
    }

    /// <summary>The device started or answered this call: its waiting logins are the call's now.</summary>
    public void Claim(Guid call, Guid person, Guid session)
    {
        lock (_gate)
        {
            if (!_unclaimed.Remove((person, session), out var waiting)) return;
            if (!_logins.TryGetValue(call, out var list)) _logins[call] = list = [];
            list.AddRange(waiting.Select(w => w.Name));
        }
    }

    /// <summary>Takes back logins given out before <paramref name="before"/> that no call claimed (a call never made, an answer too late).</summary>
    public int RevokeUnclaimed(DateTimeOffset before)
    {
        var gone = new List<string>();
        lock (_gate)
            foreach (var key in _unclaimed.Keys.ToList())
            {
                var list = _unclaimed[key];
                gone.AddRange(list.Where(w => w.At < before).Select(w => w.Name));
                list.RemoveAll(w => w.At < before);
                if (list.Count == 0) _unclaimed.Remove(key);
            }
        foreach (var name in gone) revoker.Revoke(name);
        return gone.Count;
    }

    /// <summary>The calls holding logins, so the sweep can take back those of a call that ended without this server hearing of it.</summary>
    public List<Guid> HoldingLogins() { lock (_gate) return [.. _logins.Keys]; }

    /// <summary>To a person's devices: all of them, only one session, or all but one.</summary>
    public void Send(Guid person, byte[] frame, Guid? onlySession = null, Guid? exceptSession = null)
    {
        foreach (var connection in registry.For(person))
            if ((onlySession is null || connection.SessionId == onlySession) && connection.SessionId != exceptSession)
                connection.TryEnqueue(frame);
    }
}
