using Gom.Web.Auth;
using Gom.Web.Chat;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Web.Keys;

/// <summary>
/// The public keys of people who have left a group, for checking what they said there and nothing else: never to seal to, add or
/// list (E2E-36). Only those of whom the caller can see a sealed message or reaction, and only the devices that signed one. A
/// device asks when it meets a sender who is not among the members, which is seldom, so that the chat's history is not gone
/// through at every read of its keys.
/// </summary>
public static class FormerMembers
{
    public static void MapFormerMembers(this IEndpointRouteBuilder app) => app.MapGet("/api/keys/chats/{id:guid}/former", Read).RequireAuthorization();

    private static async Task<IResult> Read(Guid id, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        if (await Access.Of(db, id, me, ct) is not { Kind: ConversationKind.Direct or ConversationKind.Group }) return Results.NotFound();
        var mine = await db.Members.Where(m => m.ConversationId == id && m.UserId == me).Select(m => new { m.JoinedSeq, m.ClearedSeq }).SingleAsync(ct);
        var after = Math.Max(mine.JoinedSeq, mine.ClearedSeq);
        var members = db.Members.Where(m => m.ConversationId == id).Select(m => m.UserId);
        var seen = db.Messages.Where(m => m.ConversationId == id && m.Seq > after);
        var signed = await seen.Where(m => m.Ciphertext != null && m.DeviceId != null && !members.Contains(m.SenderId))
            .Select(m => new { User = m.SenderId, Device = m.DeviceId!.Value })
            .Union(db.SealedReactions.Where(r => !members.Contains(r.UserId) && seen.Any(m => m.Id == r.MessageId))
                .Select(r => new { User = r.UserId, Device = r.DeviceId }))
            .ToListAsync(ct);
        var people = signed.Select(s => s.User).Distinct().ToList();
        var used = signed.Select(s => s.Device).Distinct().ToList();
        var accounts = await db.AccountKeys.Where(k => people.Contains(k.UserId)).ToListAsync(ct);
        var retired = await db.RetiredAccountKeys.Where(k => people.Contains(k.UserId)).OrderBy(k => k.Generation).ToListAsync(ct);
        var devices = await db.Devices.Where(d => used.Contains(d.Id) && people.Contains(d.UserId)).OrderBy(d => d.CreatedAt).ToListAsync(ct);
        return Results.Ok(new
        {
            former = people.Select(person => new
            {
                id = person,
                accountKey = accounts.SingleOrDefault(k => k.UserId == person)?.PublicKey,
                generation = accounts.SingleOrDefault(k => k.UserId == person)?.Generation,
                retiredKeys = retired.Where(k => k.UserId == person).Select(k => new { generation = k.Generation, publicKey = k.PublicKey }),
                devices = devices.Where(d => d.UserId == person).Select(d => new { id = d.Id, publicKey = d.PublicKey, certificate = d.Certificate, generation = d.Generation }),
            }),
        });
    }
}
