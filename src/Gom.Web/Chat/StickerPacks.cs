using static Gom.Web.ApiErrors;
using Gom.Web.Auth;
using Gom.Web.Data;
using Gom.Web.Uploads;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Gom.Web.Chat;

/// <summary>
/// Sticker packs anyone makes from their own pictures (H), no approval. A still picture is made a WebP at most <see cref="Edge"/> pixels on its
/// longer side, keeping its transparency; a moving GIF or WebP is checked frame by frame and kept as sent. A sticker's code in a message is "c-"
/// and its id; one taken out of its pack, or a pack its maker deleted, still draws where it was sent. A pack is found by being sent one of its
/// stickers: the server shows it (and lets it be saved) only to someone who can see that message. A person's picker is the packs they made, the
/// ones they saved and, after Gom's own, the owner's standard ones they did not hide. The owner sees every pack and its maker (not who saved or
/// sent it), may remove one entirely (its pictures then stop being served) and may make one standard.
/// </summary>
public static class StickerPacks
{
    public sealed record PackRequest(string? Name);
    public sealed record StandardRequest(bool Standard);

    public const int NameChars = 40;
    public const int PerPack = 100;
    /// <summary>Packs one person may have made (not counting any they saved).</summary>
    public const int PerPerson = 10;
    public const long MaxBytes = 1024 * 1024;
    /// <summary>Sharp at 120 CSS pixels (a sticker in a message) on a screen of two pixels to one.</summary>
    public const int Edge = 240;
    private const int Quality = 85;
    private const string Prefix = "c-";

    public static string CodeOf(Guid id) => Prefix + id.ToString("N");

    /// <summary>The sticker's id in a code made by <see cref="CodeOf"/>; null for anything else.</summary>
    public static Guid? IdOf(string? code) =>
        code is not null && code.StartsWith(Prefix, StringComparison.Ordinal) && Guid.TryParseExact(code.AsSpan(Prefix.Length), "N", out var id) ? id : null;

    private static bool IsOwner(HttpContext http) => http.User.FindFirst(GomClaims.IsOwner)?.Value == "true";

    /// <summary>The owner as one who may change what is everyone's: with two-step on (OWN-11).</summary>
    private static bool ActsAsOwner(HttpContext http) => IsOwner(http) && http.User.HasClaim(c => c.Type == GomClaims.TwoStep);

    /// <summary>The packs still in use (not deleted by their maker, not removed by the owner).</summary>
    private static IQueryable<StickerPack> Live(GomDbContext db) => db.StickerPacks.Where(p => p.DeletedAt == null && p.RemovedAt == null);

    /// <summary>The packs this person made (the owner's too, those made before anyone could).</summary>
    private static IQueryable<StickerPack> MadeBy(GomDbContext db, Guid me, bool owner) => Live(db).Where(p => p.MakerId == me || (owner && p.MakerId == null));

    /// <summary>The packs in this person's picker: made by them, saved by them, or standard.</summary>
    private static IQueryable<StickerPack> For(GomDbContext db, Guid me, bool owner) =>
        Live(db).Where(p => p.Standard || p.MakerId == me || (owner && p.MakerId == null) || db.StickerPackSaved.Any(x => x.PackId == p.Id && x.UserId == me));

    /// <summary>
    /// Gom's own, a sticker of a pack in this person's picker, or one somebody else sent them in a message they can still see (so it
    /// can be passed on), unless the owner removed its pack.
    /// </summary>
    public static async Task<bool> MaySend(GomDbContext db, string code, Guid me, bool owner, CancellationToken ct) =>
        Stickers.Allowed.Contains(code)
        || (IdOf(code) is { } id && (await db.CustomStickers.AnyAsync(s => s.Id == id && s.DeletedAt == null && For(db, me, owner).Any(p => p.Id == s.PackId), ct)
            || await Received(db, id, me, ct)));

    private static async Task<bool> Received(GomDbContext db, Guid sticker, Guid me, CancellationToken ct)
    {
        var code = CodeOf(sticker);
        return await db.CustomStickers.AnyAsync(s => s.Id == sticker && db.StickerPacks.Any(p => p.Id == s.PackId && p.RemovedAt == null), ct)
            && await (from m in db.Messages
                      join c in db.Members on m.ConversationId equals c.ConversationId
                      where c.UserId == me && m.Sticker == code && m.SenderId != me && m.DeletedAt == null && m.Seq > c.JoinedSeq && m.Seq > c.ClearedSeq
                          && !db.Hides.Any(h => h.UserId == me && h.MessageId == m.Id)
                      select m.Id).AnyAsync(ct);
    }

    public static void MapStickerPacks(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api").RequireAuthorization();
        api.MapGet("/sticker-packs", List);
        api.MapPost("/sticker-packs", Create);
        api.MapPut("/sticker-packs/{id:guid}", Rename);
        api.MapDelete("/sticker-packs/{id:guid}", DeletePack);
        api.MapPost("/sticker-packs/{id:guid}/stickers", Add);
        api.MapPut("/sticker-packs/{id:guid}/saved", Save);
        api.MapDelete("/sticker-packs/{id:guid}/saved", Unsave);
        api.MapPut("/sticker-packs/{id:guid}/hidden", Hide);
        api.MapDelete("/sticker-packs/{id:guid}/hidden", Unhide);
        api.MapGet("/stickers/{id:guid}", Fetch);
        api.MapGet("/stickers/{id:guid}/pack", PackOf);
        api.MapDelete("/stickers/{id:guid}", DeleteSticker);
        var owner = app.MapGroup("/api/owner").RequireAuthorization("Owner");
        owner.MapGet("/sticker-packs", ListAll);
        owner.MapDelete("/sticker-packs/{id:guid}", Remove);
        owner.MapPut("/sticker-packs/{id:guid}/standard", SetStandard);
    }

    private sealed record Row(Guid Id, string Name, bool Standard, Guid? MakerId, string? Maker, DateTimeOffset At, bool Saved, bool Hidden);

    private static IEnumerable<object> Shape(IEnumerable<Row> rows, ILookup<Guid, CustomSticker> stickers, Guid me, bool owner) => rows.Select(p => new
    {
        id = p.Id, name = p.Name, standard = p.Standard, mine = p.MakerId == me || (owner && p.MakerId is null), saved = p.Saved, hidden = p.Hidden, maker = p.Maker,
        stickers = stickers[p.Id].Select(s => new { id = s.Id, code = CodeOf(s.Id) }),
    });

    /// <summary>
    /// The packs in this person's picker, in the order it shows them: those they made or saved, newest first, then the standard ones, oldest
    /// first (a hidden standard one is listed, marked, so it can be shown again).
    /// </summary>
    private static async Task<IResult> List(HttpContext http, GomDbContext db, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var owner = IsOwner(http);
        var rows = await (from p in For(db, me, owner)
                          join u in db.Users on p.MakerId equals (Guid?)u.Id into makers
                          from u in makers.DefaultIfEmpty()
                          select new Row(p.Id, p.Name, p.Standard, p.MakerId, u.DisplayName, p.CreatedAt,
                              db.StickerPackSaved.Any(x => x.PackId == p.Id && x.UserId == me),
                              db.StickerPackHidden.Any(x => x.PackId == p.Id && x.UserId == me))).ToListAsync(ct);
        var savedAt = await db.StickerPackSaved.Where(x => x.UserId == me).ToDictionaryAsync(x => x.PackId, x => x.SavedAt, ct);
        bool Own(Row p) => p.MakerId == me || (owner && p.MakerId is null) || p.Saved;
        var ordered = rows.Where(Own).OrderByDescending((p) => savedAt.TryGetValue(p.Id, out var at) && at > p.At ? at : p.At)
            .Concat(rows.Where((p) => !Own(p)).OrderBy((p) => p.At)).ToList();
        var ids = ordered.Select(p => p.Id).ToList();
        var stickers = (await db.CustomStickers.Where(s => s.DeletedAt == null && ids.Contains(s.PackId)).OrderBy(s => s.Position).ToListAsync(ct)).ToLookup(s => s.PackId);
        return Results.Ok(Shape(ordered, stickers, me, owner));
    }

    /// <summary>
    /// The pack a sticker in a message belongs to, for someone who can see that message (a member, after they joined and cleared, the message not
    /// deleted): its name, its maker and its stickers, and whether they have saved it. Anyone else, or a pack that is gone, finds nothing.
    /// </summary>
    private static async Task<IResult> PackOf(Guid id, Guid message, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var pack = await PackSeenIn(db, id, message, me, ct);
        if (pack is null) return Results.NotFound();
        var owner = IsOwner(http);
        var maker = pack.MakerId is { } m ? await db.Users.Where(u => u.Id == m).Select(u => u.DisplayName).SingleOrDefaultAsync(ct) : null;
        var stickers = await db.CustomStickers.Where(s => s.DeletedAt == null && s.PackId == pack.Id).OrderBy(s => s.Position).ToListAsync(ct);
        return Results.Ok(new
        {
            id = pack.Id, name = pack.Name, standard = pack.Standard, maker, mine = pack.MakerId == me || (owner && pack.MakerId is null),
            saved = await db.StickerPackSaved.AnyAsync(x => x.PackId == pack.Id && x.UserId == me, ct),
            stickers = stickers.Select(s => new { id = s.Id, code = CodeOf(s.Id) }),
        });
    }

    /// <summary>The live pack of a sticker that is the one sticker of a message this person can see; null otherwise.</summary>
    private static async Task<StickerPack?> PackSeenIn(GomDbContext db, Guid sticker, Guid message, Guid me, CancellationToken ct)
    {
        var code = CodeOf(sticker);
        var seen = await (from m in db.Messages
                          join c in db.Members on m.ConversationId equals c.ConversationId
                          where m.Id == message && m.Sticker == code && m.DeletedAt == null && c.UserId == me
                              && m.Seq > c.JoinedSeq && m.Seq > c.ClearedSeq
                          select m.Id).AnyAsync(ct);
        if (!seen) return null;
        return await Live(db).Where(p => db.CustomStickers.Any(s => s.Id == sticker && s.PackId == p.Id)).SingleOrDefaultAsync(ct);
    }

    /// <summary>Saves a pack to this person's picker; for a pack found in a message they can see (<c>?message=</c>), and not their own or a standard one.</summary>
    private static async Task<IResult> Save(Guid id, Guid sticker, Guid message, HttpContext http, GomDbContext db, TimeProvider clock, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var pack = await PackSeenIn(db, sticker, message, me, ct);
        if (pack is null || pack.Id != id) return Results.NotFound();
        if (!await db.StickerPackSaved.AnyAsync(x => x.PackId == id && x.UserId == me, ct))
        {
            db.StickerPackSaved.Add(new StickerPackSaved { PackId = id, UserId = me, SavedAt = clock.GetUtcNow() });
            await db.SaveChangesAsync(ct);
        }
        return Results.NoContent();
    }

    private static async Task<IResult> Unsave(Guid id, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        await db.StickerPackSaved.Where(x => x.PackId == id && x.UserId == me).ExecuteDeleteAsync(ct);
        return Results.NoContent();
    }

    /// <summary>Hides a standard pack from this person's own picker.</summary>
    private static async Task<IResult> Hide(Guid id, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        if (!await Live(db).AnyAsync(p => p.Id == id && p.Standard, ct)) return Results.NotFound();
        if (!await db.StickerPackHidden.AnyAsync(x => x.PackId == id && x.UserId == me, ct))
        {
            db.StickerPackHidden.Add(new StickerPackHidden { PackId = id, UserId = me });
            await db.SaveChangesAsync(ct);
        }
        return Results.NoContent();
    }

    private static async Task<IResult> Unhide(Guid id, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        await db.StickerPackHidden.Where(x => x.PackId == id && x.UserId == me).ExecuteDeleteAsync(ct);
        return Results.NoContent();
    }

    /// <summary>A sticker's picture, also one taken out of its pack (it may be in messages); not one of a pack the owner removed. It never changes under its id.</summary>
    private static async Task<IResult> Fetch(Guid id, HttpContext http, GomDbContext db, IBlobStore store, CancellationToken ct)
    {
        var type = await (from s in db.CustomStickers join p in db.StickerPacks on s.PackId equals p.Id where s.Id == id && p.RemovedAt == null select s.ContentType).SingleOrDefaultAsync(ct);
        var stream = type is null ? null : store.OpenRead(id.ToString());
        if (stream is null) return Results.NotFound();
        http.Response.Headers.CacheControl = "private, max-age=31536000, immutable";
        return Results.Stream(stream, type);
    }

    private static async Task<IResult> Create(PackRequest request, HttpContext http, GomDbContext db, TimeProvider clock, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var name = request.Name?.Trim() ?? "";
        if (name.Length == 0 || name.Length > NameChars || name.Any(char.IsControl)) return Error(StatusCodes.Status400BadRequest, "invalid_title");
        var pack = new StickerPack { Id = Guid.NewGuid(), Name = name, MakerId = me, CreatedAt = clock.GetUtcNow() };
        // Counted with the person locked, so two made at once cannot both be the last one that fits.
        await using (var tx = await db.Database.BeginTransactionAsync(ct))
        {
            await Locks.Person(db, me, ct);
            if (await MadeBy(db, me, IsOwner(http)).CountAsync(ct) >= PerPerson) return Error(StatusCodes.Status400BadRequest, "too_many_packs");
            db.StickerPacks.Add(pack);
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
        }
        return Results.Ok(new { id = pack.Id, name = pack.Name, stickers = Array.Empty<object>() });
    }

    private static async Task<IResult> Rename(Guid id, PackRequest request, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        var name = request.Name?.Trim() ?? "";
        if (name.Length == 0 || name.Length > NameChars || name.Any(char.IsControl)) return Error(StatusCodes.Status400BadRequest, "invalid_title");
        var changed = await MadeBy(db, GomClaims.User(http.User), ActsAsOwner(http)).Where(p => p.Id == id).ExecuteUpdateAsync(s => s.SetProperty(p => p.Name, name), ct);
        return changed == 0 ? Results.NotFound() : Results.NoContent();
    }

    /// <summary>The maker takes a pack out of everyone's picker; stickers already sent still show.</summary>
    private static async Task<IResult> DeletePack(Guid id, HttpContext http, GomDbContext db, TimeProvider clock, CancellationToken ct)
    {
        var now = clock.GetUtcNow();
        var changed = await MadeBy(db, GomClaims.User(http.User), ActsAsOwner(http)).Where(p => p.Id == id).ExecuteUpdateAsync(s => s.SetProperty(p => p.DeletedAt, now), ct);
        return changed == 0 ? Results.NotFound() : Results.NoContent();
    }

    private static async Task<IResult> DeleteSticker(Guid id, HttpContext http, GomDbContext db, TimeProvider clock, CancellationToken ct)
    {
        var now = clock.GetUtcNow();
        var mine = MadeBy(db, GomClaims.User(http.User), ActsAsOwner(http));
        var changed = await db.CustomStickers.Where(s => s.Id == id && s.DeletedAt == null && mine.Any(p => p.Id == s.PackId)).ExecuteUpdateAsync(s => s.SetProperty(x => x.DeletedAt, now), ct);
        return changed == 0 ? Results.NotFound() : Results.NoContent();
    }

    /// <summary>Every pack, with its maker: the owner's view (not who saved or sent any of it).</summary>
    private static async Task<IResult> ListAll(GomDbContext db, CancellationToken ct)
    {
        var rows = await (from p in Live(db)
                          join u in db.Users on p.MakerId equals (Guid?)u.Id into makers
                          from u in makers.DefaultIfEmpty()
                          orderby p.CreatedAt
                          select new { p.Id, p.Name, p.Standard, MakerName = u.DisplayName, MakerGomId = u.GomId, p.CreatedAt }).ToListAsync(ct);
        var ids = rows.Select(r => r.Id).ToList();
        var counts = await db.CustomStickers.Where(s => s.DeletedAt == null && ids.Contains(s.PackId)).GroupBy(s => s.PackId).Select(g => new { Id = g.Key, N = g.Count() }).ToDictionaryAsync(g => g.Id, g => g.N, ct);
        var pictures = await db.CustomStickers.Where(s => s.DeletedAt == null && ids.Contains(s.PackId)).OrderBy(s => s.Position).Select(s => new { s.PackId, s.Id }).ToListAsync(ct);
        return Results.Ok(rows.Select(r => new
        {
            id = r.Id, name = r.Name, standard = r.Standard, maker = r.MakerName, makerGomId = r.MakerGomId, count = counts.GetValueOrDefault(r.Id),
            stickers = pictures.Where(x => x.PackId == r.Id).Select(x => new { id = x.Id, code = CodeOf(x.Id) }),
        }));
    }

    /// <summary>"Gỡ hẳn": out of everyone's picker, and its pictures stop being served, so sent ones say they were removed.</summary>
    private static async Task<IResult> Remove(Guid id, GomDbContext db, TimeProvider clock, CancellationToken ct)
    {
        var now = clock.GetUtcNow();
        var changed = await db.StickerPacks.Where(p => p.Id == id && p.RemovedAt == null).ExecuteUpdateAsync(s => s.SetProperty(p => p.RemovedAt, now), ct);
        return changed == 0 ? Results.NotFound() : Results.NoContent();
    }

    /// <summary>Only the owner's own packs can be made standard for everyone (H).</summary>
    private static async Task<IResult> SetStandard(Guid id, StandardRequest request, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        var changed = await MadeBy(db, GomClaims.User(http.User), owner: true).Where(p => p.Id == id).ExecuteUpdateAsync(s => s.SetProperty(p => p.Standard, request.Standard), ct);
        return changed == 0 ? Results.NotFound() : Results.NoContent();
    }

    /// <summary>A picture as the body, added at the end of the pack. The answer is the new sticker and its code.</summary>
    private static async Task<IResult> Add(Guid id, HttpContext http, GomDbContext db, IBlobStore store, IOptions<UploadOptions> options,
        UploadLimiter limiter, ImageLimiter images, UploadMemory memory, TimeProvider clock, CancellationToken ct)
    {
        var o = options.Value;
        var me = GomClaims.User(http.User);
        if (!await MadeBy(db, me, ActsAsOwner(http)).AnyAsync(p => p.Id == id, ct)) return Results.NotFound();
        if (await db.CustomStickers.CountAsync(s => s.PackId == id && s.DeletedAt == null, ct) >= PerPack) return Error(StatusCodes.Status400BadRequest, "pack_full");

        // A sticker is an upload like any other: the same pace and the same day (MED-5).
        if (limiter.TryTake(me) is { } slow)
        {
            http.Response.Headers.RetryAfter = ((int)Math.Ceiling(slow.TotalSeconds)).ToString();
            return Error(StatusCodes.Status429TooManyRequests, "too_many_uploads");
        }
        if (await AttachmentEndpoints.OverDaily(db, me, 1, o, clock, ct)) return Error(StatusCodes.Status429TooManyRequests, "daily_upload_limit");

        if (http.Request.ContentLength > MaxBytes) return Error(StatusCodes.Status413PayloadTooLarge, "too_large");
        http.Features.Get<IHttpMaxRequestBodySizeFeature>()?.MaxRequestBodySize = MaxBytes;
        var wait = TimeSpan.FromSeconds(o.ImageWaitSeconds);
        using var bodyHold = await memory.Bodies.EnterAsync(Math.Min(http.Request.ContentLength ?? MaxBytes, memory.Bodies.Total), wait);
        if (bodyHold is null) return Error(StatusCodes.Status503ServiceUnavailable, "busy");
        var received = await AttachmentFiles.ReadLimited(http.Request.Body, MaxBytes, ct);
        if (received is null) return Error(StatusCodes.Status413PayloadTooLarge, "too_large");
        if (received.Length == 0) return Error(StatusCodes.Status400BadRequest, "empty_upload");

        byte[] bytes;
        string type;
        var moving = ImageProcessor.PlanAnimated(received, o);
        if (moving.Animated)
        {
            if (moving.Problem is { } p || moving.Plan is null) return Error(StatusCodes.Status422UnprocessableEntity, moving.Problem == ImageProblem.TooManyPixels ? "image_dimensions" : "invalid_image");
            if (!memory.Images.Fits(moving.Plan.Cost)) return Error(StatusCodes.Status422UnprocessableEntity, "image_dimensions");
            using var hold = await memory.Images.EnterAsync(moving.Plan.Cost, wait);
            if (hold is null) return Error(StatusCodes.Status503ServiceUnavailable, "busy");
            var checkedFrames = await images.RunAsync(() => ImageProcessor.CheckAnimated(received, moving.Plan, o));
            if (checkedFrames is null) return Error(StatusCodes.Status503ServiceUnavailable, "busy");
            if (checkedFrames.Still is null) return Error(StatusCodes.Status422UnprocessableEntity, "invalid_image");
            if (MovingMetadata.Strip(received) is not { } clear) return Error(StatusCodes.Status422UnprocessableEntity, "invalid_image");
            (bytes, type) = (clear, moving.Plan.Gif ? "image/gif" : "image/webp");
        }
        else
        {
            var planned = ImageProcessor.Plan(received, o);
            if (planned.Problem is { } early) return Error(StatusCodes.Status422UnprocessableEntity, early == ImageProblem.TooManyPixels ? "image_dimensions" : "invalid_image");
            var plan = planned.Plan!;
            if (!memory.Images.Fits(plan.Cost)) return Error(StatusCodes.Status422UnprocessableEntity, "image_dimensions");
            using var hold = await memory.Images.EnterAsync(plan.Cost, wait);
            if (hold is null) return Error(StatusCodes.Status503ServiceUnavailable, "busy");
            var made = await images.RunAsync(() => ImageProcessor.Sticker(received, plan, Edge, Quality));
            if (made is null) return Error(StatusCodes.Status503ServiceUnavailable, "busy");
            if (made.Bytes is not { } still) return Error(StatusCodes.Status422UnprocessableEntity, made.Problem == ImageProblem.TooManyPixels ? "image_dimensions" : "invalid_image");
            (bytes, type) = (still, "image/webp");
        }

        var sticker = new CustomSticker { Id = Guid.NewGuid(), PackId = id, ContentType = type, Size = bytes.Length, CreatedAt = clock.GetUtcNow() };
        await store.WriteAsync(sticker.Id.ToString(), bytes, ct);
        try
        {
            // Counted and placed with the pack locked, so two added at once cannot both be the last one that fits, or share a place;
            // the person first, so two packs filled at once cannot both take the last of the day.
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            await Locks.Person(db, me, ct);
            if (await AttachmentEndpoints.OverDaily(db, me, sticker.Size, o, clock, ct))
            {
                store.Delete(sticker.Id.ToString());
                return Error(StatusCodes.Status429TooManyRequests, "daily_upload_limit");
            }
            await Locks.Pack(db, id, ct);
            if (await db.CustomStickers.CountAsync(s => s.PackId == id && s.DeletedAt == null, ct) >= PerPack)
            {
                store.Delete(sticker.Id.ToString());
                return Error(StatusCodes.Status400BadRequest, "pack_full");
            }
            sticker.Position = (await db.CustomStickers.Where(s => s.PackId == id).MaxAsync(s => (int?)s.Position, ct) ?? -1) + 1;
            db.CustomStickers.Add(sticker);
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
        }
        catch
        {
            store.Delete(sticker.Id.ToString());
            throw;
        }
        return Results.Ok(new { id = sticker.Id, code = CodeOf(sticker.Id) });
    }
}
