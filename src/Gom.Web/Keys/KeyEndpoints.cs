using System.Text.Json.Serialization;
using Gom.Web.Auth;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Npgsql;
using static Gom.Web.ApiErrors;

namespace Gom.Web.Keys;

/// <summary>
/// The server's share of a person's keys (docs/encryption.md §3 to §6): public keys, devices, and a backup it cannot open. It checks
/// sizes and whose they are, never the signatures: that is the devices' work, since a server that could be trusted to check them would
/// need no checking. A request with a field named nowhere here is refused, so nothing secret can arrive unnoticed.
/// Each write holds the person's lock and looks again at their session (<see cref="Begin"/>), so two setups, resets or devices at
/// once, or a sign-out or account deletion in between, cannot leave keys or a device behind.
/// </summary>
public static class KeyEndpoints
{
    private const int KeyBytes = 32, CertificateBytes = 64, WrappedKeyBytes = 60, MinData = 28, MaxData = 1 << 20;

    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    public sealed record DeviceRequest(Guid Id, string? PublicKey, string? Certificate);
    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    public sealed record SetUpRequest(string? AccountKey, string? WrappedKey, string? Data, DeviceRequest? Device);
    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    public sealed record StartOverRequest(string? Password, string? AccountKey, string? WrappedKey, string? Data, DeviceRequest? Device);
    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    public sealed record JoinDeviceRequest(string? AccountKey, string? PublicKey, string? Certificate);
    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    public sealed record NewBackupRequest(string? Password, string? AccountKey, string? WrappedKey, string? Data, int Version);

    /// <summary>A setup's bytes, once every one of them has the size it must have.</summary>
    private sealed record Fresh(byte[] AccountKey, byte[] WrappedKey, byte[] Data, Guid DeviceId, byte[] DeviceKey, byte[] Certificate);

    public static void MapKeys(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/keys", Read).RequireAuthorization();
        app.MapPut("/api/keys", SetUp).RequireAuthorization();
        app.MapPost("/api/keys/reset", StartOver).RequireAuthorization();
        app.MapPut("/api/keys/devices/{id:guid}", Join).RequireAuthorization();
        app.MapPut("/api/keys/backup", NewBackup).RequireAuthorization();
    }

    private static async Task<IResult> Read(Guid? device, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var accountKey = await db.AccountKeys.Where(k => k.UserId == me).Select(k => k.PublicKey).SingleOrDefaultAsync(ct);
        var backup = await db.KeyBackups.Where(b => b.UserId == me)
            .Select(b => new { wrappedKey = b.WrappedKey, data = b.Data, version = b.Version, updatedAt = b.UpdatedAt }).SingleOrDefaultAsync(ct);
        var mine = await db.Devices.Where(d => d.Id == device && d.UserId == me).Select(d => new { d.RemovedAt, d.SessionId }).SingleOrDefaultAsync(ct);
        // "unbound": this session has to take it (Join), or ending the session would not remove it.
        var state = mine is null ? "unknown" : mine.RemovedAt is not null ? "removed" : mine.SessionId == GomClaims.Session(http.User) ? "known" : "unbound";
        return Results.Ok(new { accountKey, backup, device = state });
    }

    private static async Task<IResult> SetUp(SetUpRequest request, HttpContext http, GomDbContext db, TimeProvider clock, CancellationToken ct)
    {
        if (Parse(request.AccountKey, request.WrappedKey, request.Data, request.Device) is not { } fresh) return Error("invalid_key_data");
        var me = GomClaims.User(http.User);
        var session = GomClaims.Session(http.User);
        await using var tx = await Begin(db, me, session, ct);
        if (tx is null) return Results.Unauthorized();
        if (await db.AccountKeys.AnyAsync(k => k.UserId == me, ct))
        {
            var again = await Again(db, me, session, fresh, ct);
            await tx.CommitAsync(ct);
            return again;
        }
        if (await db.Devices.AnyAsync(d => d.Id == fresh.DeviceId, ct)) return Results.NotFound();
        Add(db, me, session, fresh, 1, clock.GetUtcNow());
        return await Save(db, tx, ct);
    }

    /// <summary>
    /// The answer when the person has keys already: fine if this is that same setup, every byte of it (an answer lost on the way),
    /// with its device still in use; else no, so nobody keeps a recovery key that opens nothing.
    /// </summary>
    private static async Task<IResult> Again(GomDbContext db, Guid me, Guid session, Fresh fresh, CancellationToken ct)
    {
        var account = await db.AccountKeys.SingleAsync(k => k.UserId == me, ct);
        var backup = await db.KeyBackups.SingleAsync(b => b.UserId == me, ct);
        var device = await db.Devices.SingleOrDefaultAsync(d => d.Id == fresh.DeviceId && d.UserId == me, ct);
        if (device is null || !account.PublicKey.SequenceEqual(fresh.AccountKey) || !backup.WrappedKey.SequenceEqual(fresh.WrappedKey)
            || !backup.Data.SequenceEqual(fresh.Data) || !device.PublicKey.SequenceEqual(fresh.DeviceKey) || !device.Certificate.SequenceEqual(fresh.Certificate))
            return Error(StatusCodes.Status409Conflict, "keys_exist");
        if (device.RemovedAt is not null) return Error(StatusCodes.Status409Conflict, "device_removed");
        device.SessionId = session;
        await db.SaveChangesAsync(ct);
        return Results.NoContent();
    }

    private static async Task<IResult> StartOver(StartOverRequest request, HttpContext http, GomDbContext db, PasswordService passwords,
        HashLimiter limiter, SignInThrottle throttle, TimeProvider clock, CancellationToken ct)
    {
        if (string.IsNullOrEmpty(request.Password)) return Error("missing_fields");
        if (Parse(request.AccountKey, request.WrappedKey, request.Data, request.Device) is not { } fresh) return Error("invalid_key_data");
        if (await MyPassword.Check(http, db, passwords, limiter, throttle, clock, request.Password, ct) is { } refused) return refused;
        var me = GomClaims.User(http.User);
        var session = GomClaims.Session(http.User);
        await using var tx = await Begin(db, me, session, ct);
        if (tx is null) return Results.Unauthorized();
        if (await db.Devices.AnyAsync(d => d.Id == fresh.DeviceId && d.UserId != me, ct)) return Results.NotFound();
        var version = await db.KeyBackups.Where(b => b.UserId == me).Select(b => b.Version).SingleOrDefaultAsync(ct);
        await db.Devices.Where(d => d.UserId == me).ExecuteDeleteAsync(ct);
        await db.KeyBackups.Where(b => b.UserId == me).ExecuteDeleteAsync(ct);
        await db.AccountKeys.Where(k => k.UserId == me).ExecuteDeleteAsync(ct);
        Add(db, me, session, fresh, version + 1, clock.GetUtcNow());
        return await Save(db, tx, ct);
    }

    private static async Task<IResult> Join(Guid id, JoinDeviceRequest request, HttpContext http, GomDbContext db, TimeProvider clock, CancellationToken ct)
    {
        if (Bytes(request.AccountKey, KeyBytes) is not { } account || Bytes(request.PublicKey, KeyBytes) is not { } key || Bytes(request.Certificate, CertificateBytes) is not { } certificate) return Error("invalid_key_data");
        var me = GomClaims.User(http.User);
        var session = GomClaims.Session(http.User);
        await using var tx = await Begin(db, me, session, ct);
        if (tx is null) return Results.Unauthorized();
        var held = await db.AccountKeys.Where(k => k.UserId == me).Select(k => k.PublicKey).SingleOrDefaultAsync(ct);
        if (held is null) return Error(StatusCodes.Status409Conflict, "no_keys");
        // Certified under keys that have been replaced since: the certificate would lead nowhere.
        if (!held.SequenceEqual(account)) return Error(StatusCodes.Status409Conflict, "keys_changed");
        var device = await db.Devices.SingleOrDefaultAsync(d => d.Id == id, ct);
        if (device is null)
            db.Devices.Add(new Device { Id = id, UserId = me, SessionId = session, PublicKey = key, Certificate = certificate, CreatedAt = clock.GetUtcNow() });
        else if (device.UserId != me) return Results.NotFound();
        else if (device.RemovedAt is not null) return Error(StatusCodes.Status409Conflict, "device_removed");
        else (device.SessionId, device.PublicKey, device.Certificate) = (session, key, certificate);
        return await Save(db, tx, ct);
    }

    private static async Task<IResult> NewBackup(NewBackupRequest request, HttpContext http, GomDbContext db, PasswordService passwords,
        HashLimiter limiter, SignInThrottle throttle, TimeProvider clock, CancellationToken ct)
    {
        if (string.IsNullOrEmpty(request.Password)) return Error("missing_fields");
        if (Bytes(request.AccountKey, KeyBytes) is not { } account || Bytes(request.WrappedKey, WrappedKeyBytes) is not { } wrapped || Bytes(request.Data, MinData, MaxData) is not { } data)
            return Error("invalid_key_data");
        if (await MyPassword.Check(http, db, passwords, limiter, throttle, clock, request.Password, ct) is { } refused) return refused;
        var me = GomClaims.User(http.User);
        var now = clock.GetUtcNow();
        await using var tx = await Begin(db, me, GomClaims.Session(http.User), ct);
        if (tx is null) return Results.Unauthorized();
        // Sealed for keys that have been replaced since: taken, it would leave a backup no recovery key opens.
        var held = await db.AccountKeys.Where(k => k.UserId == me).Select(k => k.PublicKey).SingleOrDefaultAsync(ct);
        if (held is null || !held.SequenceEqual(account)) return Error(StatusCodes.Status409Conflict, "keys_changed");
        var current = await db.KeyBackups.Where(b => b.UserId == me).Select(b => new { b.WrappedKey, b.Data }).SingleAsync(ct);
        // The same again: the first try was saved and its answer lost.
        if (current.WrappedKey.SequenceEqual(wrapped) && current.Data.SequenceEqual(data)) return Results.NoContent();
        var changed = await db.KeyBackups.Where(b => b.UserId == me && b.Version == request.Version).ExecuteUpdateAsync(s => s
            .SetProperty(b => b.WrappedKey, wrapped).SetProperty(b => b.Data, data)
            .SetProperty(b => b.Version, b => b.Version + 1).SetProperty(b => b.UpdatedAt, now), ct);
        await tx.CommitAsync(ct);
        return changed == 1 ? Results.NoContent() : Error(StatusCodes.Status409Conflict, "backup_changed");
    }

    /// <summary>
    /// The transaction a key write runs in, holding the person's lock. Null when the session ended or the account was deleted while
    /// the request was on its way (or waiting for the lock): then nothing is written.
    /// </summary>
    private static async Task<IDbContextTransaction?> Begin(GomDbContext db, Guid me, Guid session, CancellationToken ct)
    {
        var tx = await db.Database.BeginTransactionAsync(ct);
        await Locks.Person(db, me, ct);
        if (await db.Sessions.AnyAsync(s => s.Id == session && s.RevokedAt == null && db.Users.Any(u => u.Id == me && u.DeletedAt == null), ct)) return tx;
        await tx.DisposeAsync();
        return null;
    }

    /// <summary>Saves and commits. A device id someone else took in the same moment is answered as theirs: not found.</summary>
    private static async Task<IResult> Save(GomDbContext db, IDbContextTransaction tx, CancellationToken ct)
    {
        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException e) when (e.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
        {
            return Results.NotFound();
        }
        await tx.CommitAsync(ct);
        return Results.NoContent();
    }

    private static void Add(GomDbContext db, Guid me, Guid session, Fresh fresh, int version, DateTimeOffset now)
    {
        db.AccountKeys.Add(new AccountKey { UserId = me, PublicKey = fresh.AccountKey, CreatedAt = now });
        db.KeyBackups.Add(new KeyBackup { UserId = me, WrappedKey = fresh.WrappedKey, Data = fresh.Data, Version = version, UpdatedAt = now });
        db.Devices.Add(new Device { Id = fresh.DeviceId, UserId = me, SessionId = session, PublicKey = fresh.DeviceKey, Certificate = fresh.Certificate, CreatedAt = now });
    }

    private static Fresh? Parse(string? accountKey, string? wrappedKey, string? data, DeviceRequest? device) =>
        Bytes(accountKey, KeyBytes) is { } account && Bytes(wrappedKey, WrappedKeyBytes) is { } wrapped && Bytes(data, MinData, MaxData) is { } sealedData
        && device is not null && device.Id != Guid.Empty && Bytes(device.PublicKey, KeyBytes) is { } key && Bytes(device.Certificate, CertificateBytes) is { } certificate
            ? new Fresh(account, wrapped, sealedData, device.Id, key, certificate)
            : null;

    private static byte[]? Bytes(string? text, int length) => Bytes(text, length, length);

    /// <summary>Base64 of between <paramref name="min"/> and <paramref name="max"/> bytes, or null.</summary>
    private static byte[]? Bytes(string? text, int min, int max)
    {
        if (text is null || text.Length > (max + 2) / 3 * 4) return null;
        var buffer = new byte[text.Length / 4 * 3 + 3];
        return Convert.TryFromBase64String(text, buffer, out var written) && written >= min && written <= max ? buffer[..written] : null;
    }
}
