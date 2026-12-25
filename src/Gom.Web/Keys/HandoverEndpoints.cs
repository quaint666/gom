using System.Text.Json.Serialization;
using Gom.Web.Auth;
using Gom.Web.Chat;
using Gom.Web.Chat.Live;
using Gom.Web.Data;
using Gom.Web.Social;
using Microsoft.EntityFrameworkCore;
using static Gom.Web.ApiErrors;

namespace Gom.Web.Keys;

/// <summary>
/// Passing earlier keys to a member who set up later (docs/encryption.md §7): their account publishes an encryption key, the other
/// member's device seals content keys to it, and only they are given them. The server reads and checks none of it beyond sizes and
/// whose it is. Rows are added and never changed, so nothing already handed over can be overwritten.
/// </summary>
public static class HandoverEndpoints
{
    /// <summary>An X25519 encapsulated key, a 32 byte key sealed with AES-256-GCM, and its tag.</summary>
    private const int SealedBytes = 80, SignatureBytes = 64, CertificateBytes = 64, MaxAtOnce = 100;

    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    public sealed record EncryptionKeyRequest(string? AccountKey, string? PublicKey, string? Certificate);
    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    public sealed record Handed(int Number, string? Sealed, string? Signature);
    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    public sealed record HandRequest(Guid To, string? AccountKey, Handed[]? Keys);

    public static void MapHandovers(this IEndpointRouteBuilder app)
    {
        app.MapPut("/api/keys/encryption", Publish).RequireAuthorization();
        app.MapGet("/api/keys/handover/{id:guid}", Read).RequireAuthorization();
        app.MapGet("/api/keys/handover", ReadAll).RequireAuthorization();
        app.MapPost("/api/keys/handover/{id:guid}", Hand).RequireAuthorization();
    }

    /// <summary>For each of these people, the chat's key numbers that neither their backup nor a handover has for them.</summary>
    internal static async Task<Dictionary<Guid, int[]>> Lacking(GomDbContext db, Guid conversation, int newest, IReadOnlyList<AccountKey> accounts, CancellationToken ct)
    {
        var lacking = new Dictionary<Guid, int[]>();
        foreach (var account in accounts)
        {
            var has = await db.ContentKeys.Where(k => k.UserId == account.UserId && k.Generation == account.Generation && k.ConversationId == conversation).Select(k => k.Number)
                .Union(db.KeyHandovers.Where(k => k.UserId == account.UserId && k.Generation == account.Generation && k.ConversationId == conversation).Select(k => k.Number))
                .ToListAsync(ct);
            lacking[account.UserId] = [.. Enumerable.Range(1, newest).Except(has)];
        }
        return lacking;
    }

    private static async Task<IResult> Publish(EncryptionKeyRequest request, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        if (KeyEndpoints.Bytes(request.AccountKey, KeyEndpoints.KeyBytes) is not { } account || KeyEndpoints.Bytes(request.PublicKey, KeyEndpoints.KeyBytes) is not { } key
            || KeyEndpoints.Bytes(request.Certificate, CertificateBytes) is not { } certificate) return Error("invalid_key_data");
        var me = GomClaims.User(http.User);
        var session = GomClaims.Session(http.User);
        await using var tx = await KeyEndpoints.Begin(db, me, session, ct);
        if (tx is null) return Results.Unauthorized();
        var held = await db.AccountKeys.SingleOrDefaultAsync(k => k.UserId == me, ct);
        if (held is null || !held.PublicKey.SequenceEqual(account)) return Error(StatusCodes.Status409Conflict, "keys_changed");
        if (await KeyEndpoints.MyDevice(db, me, session, ct) is null) return Error(StatusCodes.Status409Conflict, "no_keys");
        (held.EncryptionKey, held.EncryptionCertificate) = (key, certificate);
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return Results.NoContent();
    }

    /// <summary>What was handed to the caller in one chat, under the keys they have now.</summary>
    private static async Task<IResult> Read(Guid id, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var rows = await db.KeyHandovers
            .Where(k => k.UserId == me && k.ConversationId == id && db.AccountKeys.Any(a => a.UserId == me && a.Generation == k.Generation))
            .Join(db.Devices, k => k.DeviceId, d => d.Id, (k, d) => new { from = d.UserId, device = k.DeviceId, number = k.Number, @sealed = k.Sealed, signature = k.Signature })
            .ToListAsync(ct);
        return Results.Ok(new { keys = rows.OrderBy(r => r.number) });
    }

    /// <summary>The same for every chat, a page at a time (as <see cref="ContentKeyEndpoints"/> pages them).</summary>
    private static async Task<IResult> ReadAll(Guid? after, int? number, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var mine = db.KeyHandovers.Where(k => k.UserId == me && db.AccountKeys.Any(a => a.UserId == me && a.Generation == k.Generation));
        if (after is { } chat)
        {
            var last = number ?? 0;
            mine = mine.Where(k => EF.Functions.GreaterThan(ValueTuple.Create(k.ConversationId, k.Number), ValueTuple.Create(chat, last)));
        }
        const int size = ContentKeyEndpoints.PageSize;
        var rows = await mine.OrderBy(k => k.ConversationId).ThenBy(k => k.Number).Take(size + 1)
            .Join(db.Devices, k => k.DeviceId, d => d.Id, (k, d) => new { conversation = k.ConversationId, from = d.UserId, device = k.DeviceId, number = k.Number, @sealed = k.Sealed, signature = k.Signature })
            .ToListAsync(ct);
        return Results.Ok(new { keys = rows.OrderBy(r => r.conversation).ThenBy(r => r.number).Take(size), more = rows.Count > size });
    }

    private static async Task<IResult> Hand(Guid id, HandRequest request, HttpContext http, GomDbContext db, LiveDelivery live, CancellationToken ct)
    {
        if (KeyEndpoints.Bytes(request.AccountKey, KeyEndpoints.KeyBytes) is not { } account || request.Keys is not { Length: > 0 and <= MaxAtOnce } keys)
            return Error("invalid_key_data");
        var rows = keys.Select(k => k is { Number: > 0 } && KeyEndpoints.Bytes(k.Sealed, SealedBytes) is { } box && KeyEndpoints.Bytes(k.Signature, SignatureBytes) is { } signature
            ? (k.Number, Sealed: box, Signature: signature) : default).ToArray();
        if (rows.Any(r => r.Sealed is null)) return Error("invalid_key_data");
        var me = GomClaims.User(http.User);
        var session = GomClaims.Session(http.User);
        await using var tx = await KeyEndpoints.Begin(db, me, session, ct);
        if (tx is null) return Results.Unauthorized();
        if (await Access.Of(db, id, me, ct) is not { Kind: ConversationKind.Direct }) return Results.NotFound();
        if (request.To == me || !await db.Members.AnyAsync(m => m.ConversationId == id && m.UserId == request.To, ct)) return Results.NotFound();
        if (!await Friendships.StillFriends(db, id, me, ct)) return Error(StatusCodes.Status403Forbidden, "not_friends");
        if (await KeyEndpoints.MyDevice(db, me, session, ct) is not { } mine) return Error(StatusCodes.Status409Conflict, "no_keys");
        // A replacement of the other's keys holds the chat too: what is handed is for keys that are still theirs (E2E-67).
        await Locks.Conversation(db, id, ct);
        var theirs = await db.AccountKeys.Where(k => k.UserId == request.To).Select(k => new { k.PublicKey, k.Generation, k.EncryptionKey }).SingleOrDefaultAsync(ct);
        // Sealed for keys they no longer have, or never published: nothing would open it.
        if (theirs?.EncryptionKey is null || !theirs.PublicKey.SequenceEqual(account)) return Error(StatusCodes.Status409Conflict, "keys_changed");
        var newest = await db.ChatKeys.Where(c => c.ConversationId == id).Select(c => c.Number).SingleOrDefaultAsync(ct);
        if (rows.Any(r => r.Number > newest)) return Error("invalid_key_data");
        foreach (var (number, box, signature) in rows)
            await db.Database.ExecuteSqlAsync($"INSERT INTO key_handovers (user_id, generation, conversation_id, number, device_id, sealed, signature) VALUES ({request.To}, {theirs.Generation}, {id}, {number}, {mine}, {box}, {signature}) ON CONFLICT DO NOTHING", ct);
        await tx.CommitAsync(ct);
        live.ChatKeysChanged([request.To], id);
        return Results.NoContent();
    }
}
