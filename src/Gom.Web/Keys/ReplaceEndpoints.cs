using System.Text.Json.Serialization;
using Gom.Web.Auth;
using Gom.Web.Chat.Live;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;
using static Gom.Web.ApiErrors;

namespace Gom.Web.Keys;

/// <summary>
/// Replacing a person's keys for a lost or stolen device (docs/encryption.md §6), in one step or not at all: a new password, new
/// account, backup and device keys, their history sealed again under the new backup key, every other session ended and every other
/// device removed. The server reads none of what is sealed; it checks that nothing it holds for the person is left out unsaid.
/// </summary>
public static class ReplaceEndpoints
{
    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    public sealed record NewDevice(Guid Id, string? PublicKey, string? Certificate, string? KeyPackage);
    /// <summary>A key the backup or a handover holds that the device could not open.</summary>
    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    public sealed record Unreadable(Guid Conversation, int Number);
    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    public sealed record SealedPin(Guid About, string? Sealed);
    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    public sealed record ReplaceRequest(string? Password, string? NewPassword, string? Replaces, string? AccountKey, string? WrappedKey, string? Data,
        string? EncryptionKey, string? EncryptionCertificate, NewDevice? Device, ContentKeyEndpoints.Row[]? Keys, Unreadable[]? Unreadable,
        SealedPin[]? Pins, string? Code = null);

    /// <summary>The request's bytes, once every one of them has the size it must have.</summary>
    private sealed record Fresh(byte[] Replaces, byte[] AccountKey, byte[] WrappedKey, byte[] Data, byte[] EncryptionKey, byte[] EncryptionCertificate,
        Guid DeviceId, byte[] DeviceKey, byte[] Certificate, byte[] KeyPackage, Guid[] Conversations, int[] Numbers, byte[][] Rows,
        (Guid Conversation, int Number)[] Unreadable, (Guid About, byte[] Sealed)[] Pins);

    public static void MapReplace(this IEndpointRouteBuilder app) => app.MapPost("/api/keys/replace", Replace).RequireAuthorization();

    private static async Task<IResult> Replace(ReplaceRequest request, HttpContext http, GomDbContext db, PasswordService passwords,
        TwoStepKeys twoStep, HashLimiter limiter, SignInThrottle throttle, TimeProvider clock, ConnectionRegistry sockets, LiveDelivery live,
        AuthLog log, AccountNotices notices, CancellationToken ct)
    {
        if (string.IsNullOrEmpty(request.Password) || string.IsNullOrEmpty(request.NewPassword)) return Error("missing_fields");
        if (Parse(request) is not { } fresh) return Error("invalid_key_data");
        var me = GomClaims.User(http.User);
        var session = GomClaims.Session(http.User);
        // The same again, after an answer lost on the way: the password in it is the old one by now, so it is not asked.
        if (await Done(db, me, fresh, ct)) return Results.NoContent();
        var (refused, proof) = await NewPassword.Prove(http, db, passwords, limiter, throttle, clock, request.Password, request.NewPassword, request.Code, ct);
        if (proof is null) return refused!;

        var now = clock.GetUtcNow();
        string? nextBackup = null;
        var others = 0;
        var chats = new List<Guid>();
        var turnedDown = false;
        var answer = await NewSession.ChangeSignIn(http, db, sockets, log, notices, now, AccountEvent.KeysReplaced, async () =>
        {
            var account = await db.AccountKeys.SingleOrDefaultAsync(k => k.UserId == me, ct);
            if (account is null || !account.PublicKey.SequenceEqual(fresh.Replaces)) return Refuse(Error(StatusCodes.Status409Conflict, "keys_changed"));
            // The chats are held, so a key another member hands over now is seen here or refused there (E2E-67).
            chats = await db.Members.Where(m => m.UserId == me && db.Conversations.Any(c => c.Id == m.ConversationId && c.Kind == ConversationKind.Direct))
                .Select(m => m.ConversationId).OrderBy(id => id).ToListAsync(ct);
            foreach (var chat in chats) await Locks.Conversation(db, chat, ct);
            if (await Check(db, me, account.Generation, fresh, ct) is { } wrong) return Refuse(wrong);
            // Last, so that nothing else turns it down once the code is used.
            (var badCode, nextBackup) = await proof.TakeCode(http, db, twoStep, log, now, ct);
            if (badCode is not null) return badCode;
            others = await Write(db, http, me, session, account, fresh, now, ct);
            await db.Users.Where(u => u.Id == me).ExecuteUpdateAsync(s => s.SetProperty(u => u.PasswordHash, proof.Hash), ct);
            return null;
        }, ct);
        if (answer is not null)
        {
            if (turnedDown) await proof.NotUsed(ct);
            return answer;
        }

        log.Write("keys_replaced", "ok", me, proof.Factor);
        log.Write("password_changed", "ok", me, proof.Factor);
        if (others > 0) log.Write("session_ended", "ended_others", me);
        foreach (var chat in chats)
            live.ChatKeysChanged(await db.Members.Where(m => m.ConversationId == chat).Select(m => m.UserId).ToListAsync(ct), chat);
        return nextBackup is { } backup ? Results.Ok(new { backupCode = backup }) : Results.NoContent();

        IResult Refuse(IResult why) { turnedDown = true; return why; }
    }

    /// <summary>Whether the keys the person holds are those of this request, every byte, with its device in use.</summary>
    private static async Task<bool> Done(GomDbContext db, Guid me, Fresh fresh, CancellationToken ct)
    {
        var account = await db.AccountKeys.AsNoTracking().SingleOrDefaultAsync(k => k.UserId == me, ct);
        var backup = await db.KeyBackups.AsNoTracking().SingleOrDefaultAsync(b => b.UserId == me, ct);
        var device = await db.Devices.AsNoTracking().SingleOrDefaultAsync(d => d.Id == fresh.DeviceId && d.UserId == me && d.RemovedAt == null && d.RetiredAt == null, ct);
        return account is not null && backup is not null && device is not null && account.PublicKey.SequenceEqual(fresh.AccountKey)
            && backup.WrappedKey.SequenceEqual(fresh.WrappedKey) && backup.Data.SequenceEqual(fresh.Data)
            && device.PublicKey.SequenceEqual(fresh.DeviceKey) && device.Certificate.SequenceEqual(fresh.Certificate);
    }

    /// <summary>Why the request cannot be taken as it is, or null.</summary>
    private static async Task<IResult?> Check(GomDbContext db, Guid me, int generation, Fresh fresh, CancellationToken ct)
    {
        var held = (await db.ContentKeys.Where(k => k.UserId == me && k.Generation == generation).Select(k => new { k.ConversationId, k.Number })
                .Union(db.KeyHandovers.Where(k => k.UserId == me && k.Generation == generation).Select(k => new { k.ConversationId, k.Number }))
                .ToListAsync(ct))
            .Select(k => (k.ConversationId, k.Number)).ToHashSet();
        var sent = fresh.Conversations.Zip(fresh.Numbers).ToArray();
        var said = sent.Concat(fresh.Unreadable).ToHashSet();
        if (!held.IsSubsetOf(said)) return Error(StatusCodes.Status409Conflict, "keys_behind");

        // Keys only of chats they are in, or of ones something of theirs is already held for.
        var mine = (await db.Members.Where(m => m.UserId == me).Select(m => m.ConversationId).ToListAsync(ct)).ToHashSet();
        if (sent.Any(k => !mine.Contains(k.First) && !held.Contains(k))) return Results.NotFound();
        var about = fresh.Pins.Select(p => p.About).Where(a => a != me).ToArray();
        var known = await db.Members.Where(m => about.Contains(m.UserId) && db.Conversations.Any(c => c.Id == m.ConversationId && c.Kind == ConversationKind.Direct)
                && db.Members.Any(o => o.ConversationId == m.ConversationId && o.UserId == me))
            .Select(m => m.UserId).Distinct().CountAsync(ct);
        if (known != about.Length) return Results.NotFound();
        return await db.Devices.AnyAsync(d => d.Id == fresh.DeviceId, ct) ? Results.NotFound() : null;
    }

    /// <summary>Everything the replacement changes but the password; gives how many other sessions were live.</summary>
    private static async Task<int> Write(GomDbContext db, HttpContext http, Guid me, Guid session, AccountKey account, Fresh fresh,
        DateTimeOffset now, CancellationToken ct)
    {
        // This browser's old device is replaced, so it is not told to wipe; every other one is removed (E2E-66).
        await db.Devices.Where(d => d.UserId == me && d.SessionId == session && d.RemovedAt == null && d.RetiredAt == null)
            .ExecuteUpdateAsync(s => s.SetProperty(d => d.RetiredAt, now).SetProperty(d => d.SessionId, (Guid?)null), ct);
        var others = await AuthEndpoints.SignOutOthers(db, me, session, null, now, ct);
        await DeviceCookie.ForgetOthers(http, db, me, ct);

        db.RetiredAccountKeys.Add(new RetiredAccountKey { UserId = me, Generation = account.Generation, PublicKey = account.PublicKey, CreatedAt = account.CreatedAt, RetiredAt = now });
        var generation = account.Generation + 1;
        (account.PublicKey, account.Generation, account.CreatedAt) = (fresh.AccountKey, generation, now);
        (account.EncryptionKey, account.EncryptionCertificate) = (fresh.EncryptionKey, fresh.EncryptionCertificate);
        var backup = await db.KeyBackups.SingleAsync(b => b.UserId == me, ct);
        (backup.WrappedKey, backup.Data, backup.Version, backup.UpdatedAt) = (fresh.WrappedKey, fresh.Data, backup.Version + 1, now);
        db.Devices.Add(new Device
        {
            Id = fresh.DeviceId, UserId = me, SessionId = session, PublicKey = fresh.DeviceKey, Certificate = fresh.Certificate,
            KeyPackage = fresh.KeyPackage, Generation = generation, CreatedAt = now,
        });
        db.KeptPins.AddRange(fresh.Pins.Select(p => new KeptPin { UserId = me, Generation = generation, AboutId = p.About, Sealed = p.Sealed }));
        await db.SaveChangesAsync(ct);
        // The old rows stay (E2E-32), given out no more.
        await db.Database.ExecuteSqlAsync($"INSERT INTO content_keys (user_id, generation, conversation_id, number, sealed) SELECT {me}, {generation}, k.c, k.n, k.s FROM unnest({fresh.Conversations}, {fresh.Numbers}, {fresh.Rows}) AS k(c, n, s)", ct);
        return others.Count;
    }

    private static Fresh? Parse(ReplaceRequest r)
    {
        static byte[]? Read(string? text, int length) => KeyEndpoints.Bytes(text, length);
        if (Read(r.Replaces, KeyEndpoints.KeyBytes) is not { } replaces || Read(r.AccountKey, KeyEndpoints.KeyBytes) is not { } account
            || Read(r.WrappedKey, KeyEndpoints.WrappedKeyBytes) is not { } wrapped || KeyEndpoints.Bytes(r.Data, KeyEndpoints.MinData, KeyEndpoints.MaxData) is not { } data
            || Read(r.EncryptionKey, KeyEndpoints.KeyBytes) is not { } encryption || Read(r.EncryptionCertificate, KeyEndpoints.CertificateBytes) is not { } encryptionCertificate
            || r.Device is not { } device || device.Id == Guid.Empty || Read(device.PublicKey, KeyEndpoints.KeyBytes) is not { } deviceKey
            || Read(device.Certificate, KeyEndpoints.CertificateBytes) is not { } certificate || KeyEndpoints.Bytes(device.KeyPackage, 1, ChatKeyEndpoints.MaxPackage) is not { } package
            || r.Keys is null || r.Unreadable is null || r.Pins is null)
            return null;
        var rows = r.Keys.Select(k => k is { Number: > 0 } ? Read(k.Sealed, ContentKeyEndpoints.SealedBytes) : null).ToArray();
        var pins = r.Pins.Select(p => p is null ? default : (p.About, Sealed: KeyEndpoints.Bytes(p.Sealed, PinEndpoints.MinSealed, PinEndpoints.MaxSealed))).ToArray();
        if (rows.Any(s => s is null) || r.Unreadable.Any(u => u is not { Number: > 0 }) || pins.Any(p => p.Sealed is null)) return null;
        if (r.Keys.Select(k => (k.Conversation, k.Number)).Distinct().Count() != r.Keys.Length || pins.Select(p => p.About).Distinct().Count() != pins.Length) return null;
        return new Fresh(replaces, account, wrapped, data, encryption, encryptionCertificate, device.Id, deviceKey, certificate, package,
            [.. r.Keys.Select(k => k.Conversation)], [.. r.Keys.Select(k => k.Number)], rows!,
            [.. r.Unreadable.Select(u => (u.Conversation, u.Number))], [.. pins.Select(p => (p.About, p.Sealed!))]);
    }
}
