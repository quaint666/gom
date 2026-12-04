using Gom.Web.Auth;
using Gom.Web.Chat;
using Gom.Web.Data;
using Gom.Web.Social;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Gom.Web.Uploads;

/// <summary>Cover pictures, the strip behind a profile picture: setting and removing one's own, and fetching them. Still pictures only.</summary>
public static class CoverEndpoints
{
    /// <summary>The largest strip kept: sharp across a card on a screen of three pixels to one. Its shape is the shape of every cover.</summary>
    public const int Width = 1600, Height = 600;
    private const int Quality = 82;

    private static IResult Error(int status, string code) => Results.Json(new { error = code }, statusCode: status);

    public static void MapCovers(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api").RequireAuthorization();
        api.MapPut("/me/cover", Set);
        api.MapDelete("/me/cover", Remove);
        api.MapGet("/covers/{coverId:guid}", Fetch);
    }

    /// <summary>
    /// Takes a picture as the body, cuts the strip asked for (<see cref="AvatarEndpoints.ReadCrop"/>; its side is a part of the largest
    /// strip that fits), draws it again and makes it this person's cover. The old one's file goes. The answer is the new one's id.
    /// </summary>
    private static async Task<IResult> Set(HttpContext http, GomDbContext db, IServiceProvider services, IOptions<UploadOptions> options,
        UploadLimiter limiter, ImageLimiter images, UploadMemory memory, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var o = options.Value;
        var (body, no) = await AvatarEndpoints.Receive(http, me, o.MaxImageBytes, o, limiter, memory, ct);
        if (body is null) return no!;
        using var held = body.Hold;
        if (ImageProcessor.PlanAnimated(body.Bytes, o).Animated) return Error(StatusCodes.Status422UnprocessableEntity, "animated_cover");
        var planned = ImageProcessor.PlanPart(body.Bytes, o, (double)Width / Height, Width, body.Crop);
        // Too much for the memory there is, decoded that large: as any photo then, a little less sharp.
        if (planned.Plan is { } large && !memory.Images.Fits(large.Cost)) planned = ImageProcessor.Plan(body.Bytes, o);
        if (planned.Problem is { } early) return AvatarEndpoints.Refused(early);
        var plan = planned.Plan!;
        if (!memory.Images.Fits(plan.Cost)) return Error(StatusCodes.Status422UnprocessableEntity, "image_dimensions");
        using var imageHold = await memory.Images.EnterAsync(plan.Cost, TimeSpan.FromSeconds(o.ImageWaitSeconds));
        if (imageHold is null) return Error(StatusCodes.Status503ServiceUnavailable, "busy");
        var made = await images.RunAsync(() => ImageProcessor.Cover(body.Bytes, plan, Width, Height, Quality, body.Crop));
        if (made is null) return Error(StatusCodes.Status503ServiceUnavailable, "busy");
        if (made.Bytes is not { } cover) return AvatarEndpoints.Refused(made.Problem);

        var store = services.GetRequiredService<IBlobStore>();
        var fresh = Guid.NewGuid();
        Guid? old;
        try
        {
            await store.WriteAsync(fresh + AttachmentFiles.Cover, cover, ct);
            old = await Swap(db, me, fresh, ct);
        }
        catch
        {
            AttachmentFiles.Forget(store, [fresh]);
            throw;
        }
        if (old is { } gone) AttachmentFiles.Forget(store, [gone]);
        return Results.Ok(new { cover = fresh });
    }

    /// <summary>Back to the plain band; the cover's file goes.</summary>
    private static async Task<IResult> Remove(HttpContext http, GomDbContext db, IServiceProvider services, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        if (await Swap(db, me, null, ct) is { } gone) AttachmentFiles.Forget(services.GetRequiredService<IBlobStore>(), [gone]);
        return Results.NoContent();
    }

    /// <summary>Puts the new cover in place and gives back the one it replaced, in one statement (as for a profile picture).</summary>
    private static async Task<Guid?> Swap(GomDbContext db, Guid me, Guid? fresh, CancellationToken ct)
    {
        var old = await db.Database.SqlQuery<Guid?>($"UPDATE users SET cover_id = {fresh} WHERE id = {me} RETURNING OLD.cover_id AS \"Value\"").ToListAsync(ct);
        return old.SingleOrDefault();
    }

    /// <summary>A cover by its id, for those who may see who its owner is. Only a current one is served, so its address may be kept for good.</summary>
    private static async Task<IResult> Fetch(Guid coverId, HttpContext http, GomDbContext db, IServiceProvider services, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var owner = await db.Users.Where(u => u.CoverId == coverId).Select(u => (Guid?)u.Id).SingleOrDefaultAsync(ct);
        if (owner is not { } userId || !await PeopleEndpoints.MayKnow(db, me, userId, ct)) return Results.NotFound();
        var stream = services.GetService<IBlobStore>()?.OpenRead(coverId + AttachmentFiles.Cover);
        if (stream is null) return Results.NotFound();
        http.Response.Headers.CacheControl = "private, max-age=31536000, immutable";
        return Results.Stream(stream, "image/webp");
    }
}
