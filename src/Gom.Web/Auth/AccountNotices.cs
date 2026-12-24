using System.Text.Json;
using Gom.Web.Chat.Live;
using Gom.Web.Data;
using Gom.Web.Push;
using Microsoft.EntityFrameworkCore;

namespace Gom.Web.Auth;

/// <summary>
/// What a person is told about their own account (ACC-25, ACC-26, ACC-28): a card in Gom until answered or dismissed, and a
/// notification on the devices that have them on. Who to notify is read (<see cref="Devices"/>) before anyone is signed out, so a
/// device a change signs out still hears of it.
/// </summary>
public sealed class AccountNotices(GomDbContext db, LiveDelivery live, PushQueue push)
{
    /// <summary>Where the person's notifications go now, leaving out one session (the one that made the change).</summary>
    public async Task<AccountDevices> Devices(Guid user, Guid? except, DateTimeOffset now, CancellationToken ct)
    {
        var sessions = db.Sessions.Where(s => s.UserId == user && s.Id != except && s.RevokedAt == null && s.ExpiresAt > now);
        var language = await db.Users.Where(u => u.Id == user).Select(u => u.Language).SingleAsync(ct);
        var browsers = await (from s in sessions join p in db.PushSubscriptions on s.Id equals p.SessionId
                              select new AccountBrowser(p.Id, p.Endpoint, p.P256dh, p.Auth)).AsNoTracking().ToListAsync(ct);
        var apps = await (from s in sessions join d in db.FcmDevices on s.Id equals d.SessionId
                          select new AccountApp(d.Id, d.Token)).AsNoTracking().ToListAsync(ct);
        return new AccountDevices(language, browsers, apps);
    }

    /// <summary>Writes the notice down; saved at once, inside the caller's transaction if it has one.</summary>
    public async Task<AccountNotice> Add(Guid user, AccountEvent kind, Guid? session, DateTimeOffset now, CancellationToken ct, string device = "")
    {
        var notice = new AccountNotice { Id = Guid.NewGuid(), UserId = user, Kind = kind, SessionId = session, DeviceLabel = device, At = now };
        db.AccountNotices.Add(notice);
        await db.SaveChangesAsync(ct);
        return notice;
    }

    /// <summary>After the commit: open pages look again, and the devices read earlier are notified.</summary>
    public void Tell(AccountNotice notice, AccountDevices devices)
    {
        // Not the session that did it, which is never shown it (a sign-in's own session has no page open yet).
        live.AccountNoticesChanged(notice.UserId, except: notice.SessionId);
        push.Enqueue(new PushJob(default, 0, notice.UserId, "", 0, 0,
            Account: new AccountPush(notice.Id, notice.Kind, notice.DeviceLabel, notice.At, devices)));
    }

    /// <summary>
    /// After a sign-in: the person's sessions from before it are asked whether it was them. With none there is nobody to ask, and
    /// nothing is kept.
    /// </summary>
    public async Task SignedIn(Guid user, Guid session, string device, DateTimeOffset now, CancellationToken ct)
    {
        if (!await AnyOlder(user, session, now, ct)) return;
        var devices = await Devices(user, session, now, ct);
        Tell(await Add(user, AccountEvent.SignIn, session, now, ct, device), devices);
    }

    /// <summary>Whether there is anyone to tell: another live session of theirs from before <paramref name="now"/>.</summary>
    private Task<bool> AnyOlder(Guid user, Guid session, DateTimeOffset now, CancellationToken ct) =>
        db.Sessions.AnyAsync(s => s.UserId == user && s.Id != session && s.RevokedAt == null && s.ExpiresAt > now && s.CreatedAt < now, ct);

    /// <summary>
    /// News of the person's encryption keys (E2E-27), written down inside the caller's transaction and naming the device that did it.
    /// Null when no session from before it is there to hear. After the commit the caller gives both to <see cref="Tell"/>.
    /// </summary>
    public async Task<(AccountNotice Notice, AccountDevices Devices)?> AddKeyNews(Guid user, AccountEvent kind, Guid session, DateTimeOffset now, CancellationToken ct)
    {
        if (!await AnyOlder(user, session, now, ct)) return null;
        var device = await db.Sessions.Where(s => s.Id == session).Select(s => s.DeviceLabel).SingleAsync(ct);
        var devices = await Devices(user, session, now, ct);
        return (await Add(user, kind, session, now, ct, device), devices);
    }

    /// <summary>
    /// What this session is shown. A new sign-in, and news of encryption's keys: only to a session older than it (never to itself,
    /// so whoever did it cannot answer for the person, under this sign-in or a later one). Anything else: to every session but the
    /// one that did it.
    /// </summary>
    public IQueryable<AccountNotice> VisibleTo(Guid user, Guid session) =>
        db.AccountNotices.Where(n => n.UserId == user && n.SessionId != session
            && ((n.Kind != AccountEvent.SignIn && n.Kind != AccountEvent.EncryptionDevice && n.Kind != AccountEvent.KeysReplaced && n.Kind != AccountEvent.RecoveryKeyChanged)
                || db.Sessions.Any(s => s.Id == session && s.CreatedAt < n.At)));

    /// <summary>What the page and the app call it: "sign_in", "two_step_on".</summary>
    public static string Name(AccountEvent kind) => JsonNamingPolicy.SnakeCaseLower.ConvertName(kind.ToString());

    /// <summary>The sentence on the card and in the notification.</summary>
    public static string Words(ServerText say, AccountEvent kind, string device) => kind switch
    {
        AccountEvent.SignIn => say.NewSignIn(device),
        AccountEvent.PasswordChanged => say.PasswordChanged,
        AccountEvent.PasswordReset => say.PasswordReset,
        AccountEvent.TwoStepOn => say.TwoStepOn,
        AccountEvent.TwoStepOff => say.TwoStepOff,
        AccountEvent.EncryptionDevice => say.EncryptionDevice(device),
        AccountEvent.KeysReplaced => say.KeysReplaced(device),
        AccountEvent.RecoveryKeyChanged => say.RecoveryKeyChanged(device),
        _ => say.ResetLinkMade,
    };
}
