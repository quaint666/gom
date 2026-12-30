using static Gom.Web.ApiErrors;
using System.Globalization;
using Gom.Web.Auth;
using Gom.Web.Chat;
using Gom.Web.Chat.Live;
using Gom.Web.Data;
using Gom.Web.Social;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Gom.Web.Uploads;

/// <summary>Profile and group pictures: setting and removing them, and fetching them small or large.</summary>
public static class AvatarEndpoints
{
    /// <summary>The side of the square kept: sharp at 72 CSS pixels on a screen of three pixels to one, the largest a picture is drawn.</summary>
    public const int Edge = 256;
    /// <summary>The side of the larger square kept beside it, for a picture looked at on its own.</summary>
    public const int LargeEdge = 1080;
    private const int Quality = 82;

    public static void MapAvatars(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api").RequireAuthorization();
        api.MapPut("/me/avatar", Set);
        api.MapDelete("/me/avatar", Remove);
        api.MapGet("/avatars/{avatarId:guid}", (Guid avatarId, HttpContext http, GomDbContext db, IBlobStore store, CancellationToken ct) =>
            Fetch(avatarId, large: false, http, db, store, ct, moving: http.Request.Query.ContainsKey("moving")));
        api.MapGet("/avatars/{avatarId:guid}/large", (Guid avatarId, HttpContext http, GomDbContext db, IBlobStore store, CancellationToken ct) =>
            Fetch(avatarId, large: true, http, db, store, ct, still: http.Request.Query.ContainsKey("still")));
        api.MapPut("/conversations/{id:guid}/avatar", SetGroup);
        api.MapDelete("/conversations/{id:guid}/avatar", RemoveGroup);
    }

    /// <summary>A picture as it is kept: the small still square shown nearly everywhere, and the larger one (or the moving picture as sent).</summary>
    private sealed record Made(byte[] Small, byte[] Large);

    /// <summary>
    /// The square asked for in the address (<c>?x=&amp;y=&amp;size=</c>, see <see cref="CropArea"/>), none when nothing is asked (the
    /// middle is kept), or not valid: all three or none, each a part of the picture.
    /// </summary>
    internal static bool ReadCrop(IQueryCollection query, out CropArea? crop)
    {
        crop = null;
        if (!query.ContainsKey("x") && !query.ContainsKey("y") && !query.ContainsKey("size")) return true;
        static double? Part(IQueryCollection q, string name) =>
            double.TryParse(q[name], NumberStyles.Float, CultureInfo.InvariantCulture, out var v) && v is >= 0 and <= 1 ? v : null;
        if (Part(query, "x") is not { } x || Part(query, "y") is not { } y || Part(query, "size") is not { } size || size == 0) return false;
        crop = new CropArea(x, y, size);
        return true;
    }

    /// <summary>A picture as sent, the part of it asked for, and the memory held for its bytes until this is disposed of.</summary>
    internal sealed record Received(byte[] Bytes, CropArea? Crop, IDisposable Hold);

    /// <summary>
    /// Takes in the picture sent as the body, no larger than <paramref name="most"/>: for profile, group and cover pictures alike. The
    /// answer is what was received, or the refusal to send back.
    /// </summary>
    internal static async Task<(Received? Body, IResult? Problem)> Receive(HttpContext http, Guid me, long most, UploadOptions o, UploadLimiter limiter,
        UploadMemory memory, CancellationToken ct)
    {
        if (!ReadCrop(http.Request.Query, out var crop)) return (null, Error(StatusCodes.Status400BadRequest, "invalid_crop"));
        var slow = limiter.TryTake(me);
        if (slow is not null)
        {
            http.Response.Headers.RetryAfter = ((int)Math.Ceiling(slow.Value.TotalSeconds)).ToString();
            return (null, Error(StatusCodes.Status429TooManyRequests, "too_many_uploads"));
        }
        if (http.Request.ContentLength > most) return (null, Error(StatusCodes.Status413PayloadTooLarge, "picture_too_large"));
        http.Features.Get<IHttpMaxRequestBodySizeFeature>()?.MaxRequestBodySize = most;
        var hold = await memory.Bodies.EnterAsync(Math.Min(http.Request.ContentLength ?? most, memory.Bodies.Total), TimeSpan.FromSeconds(o.ImageWaitSeconds));
        if (hold is null) return (null, Error(StatusCodes.Status503ServiceUnavailable, "busy"));
        var kept = false;
        try
        {
            var received = await AttachmentFiles.ReadLimited(http.Request.Body, most, ct);
            if (received is null) return (null, Error(StatusCodes.Status413PayloadTooLarge, "picture_too_large"));
            if (received.Length == 0) return (null, Error(StatusCodes.Status400BadRequest, "empty_upload"));
            kept = true;
            return (new Received(received, crop, hold), null);
        }
        finally { if (!kept) hold.Dispose(); }
    }

    /// <summary>The answer to a picture that could not be read.</summary>
    internal static IResult Refused(ImageProblem? p) => Error(StatusCodes.Status422UnprocessableEntity, p == ImageProblem.TooManyPixels ? "image_dimensions" : "invalid_image");

    /// <summary>
    /// Reads a picture from the body and makes it a profile picture. A still one is cut to its square and drawn again, small and large.
    /// A moving one is checked frame by frame, kept as sent for the large one (it cannot be cut), with a still square of its first frame
    /// for the small. The answer is what to keep, or the refusal to send back.
    /// </summary>
    private static async Task<(Made? Picture, IResult? Problem)> Make(HttpContext http, Guid me, UploadOptions o, UploadLimiter limiter, ImageLimiter images,
        UploadMemory memory, CancellationToken ct)
    {
        var (body, no) = await Receive(http, me, Math.Max(o.MaxImageBytes, o.MaxAnimatedAvatarBytes), o, limiter, memory, ct);
        if (body is null) return (null, no);
        using var held = body.Hold;
        var (received, crop) = (body.Bytes, body.Crop);
        var wait = TimeSpan.FromSeconds(o.ImageWaitSeconds);

        var moving = ImageProcessor.PlanAnimated(received, o);
        ImageProcessor.ImagePlan plan;
        if (moving.Animated)
        {
            if (received.Length > o.MaxAnimatedAvatarBytes) return (null, Error(StatusCodes.Status413PayloadTooLarge, "animated_avatar_too_large"));
            if (moving.Problem is not null || moving.Plan is null) return (null, Refused(moving.Problem));
            // The first frame at its full size, within the memory checking every frame holds.
            plan = new ImageProcessor.ImagePlan(moving.Plan.Width, moving.Plan.Height, SkiaSharp.SKEncodedOrigin.TopLeft, moving.Plan.Cost);
        }
        else
        {
            if (received.Length > o.MaxImageBytes) return (null, Error(StatusCodes.Status413PayloadTooLarge, "picture_too_large"));
            var planned = ImageProcessor.PlanPart(received, o, 1, LargeEdge, crop);
            // Too much for the memory there is, decoded that large: as any photo then, a little less sharp.
            if (planned.Plan is { } sharp && !memory.Images.Fits(sharp.Cost)) planned = ImageProcessor.Plan(received, o);
            if (planned.Problem is { } early) return (null, Refused(early));
            plan = planned.Plan!;
        }
        if (!memory.Images.Fits(plan.Cost)) return (null, Error(StatusCodes.Status422UnprocessableEntity, "image_dimensions"));
        using var imageHold = await memory.Images.EnterAsync(plan.Cost, wait);
        if (imageHold is null) return (null, Error(StatusCodes.Status503ServiceUnavailable, "busy"));
        var made = await images.RunAsync(() =>
        {
            if (!moving.Animated) return ImageProcessor.Avatar(received, plan, Edge, Quality, crop, LargeEdge);
            var frames = ImageProcessor.CheckAnimated(received, moving.Plan!, o);
            return frames.Still is null ? new AvatarResult(null, frames.Problem) : ImageProcessor.Avatar(received, plan, Edge, Quality);
        });
        if (made is null) return (null, Error(StatusCodes.Status503ServiceUnavailable, "busy"));
        if (made.Bytes is not { } small) return (null, Refused(made.Problem));
        var large = moving.Animated ? MovingMetadata.Strip(received) : made.Large!;
        return large is null ? (null, Refused(ImageProblem.Unreadable)) : (new Made(small, large), null);
    }

    /// <summary>
    /// Writes a new picture's two files, then puts it in place with <paramref name="swap"/>, which gives back the one it replaced; that
    /// one's files go. A failure on the way leaves no file nobody points to.
    /// </summary>
    private static async Task<Guid> Store(IBlobStore store, Made picture, Func<Guid, Task<Guid?>> swap, CancellationToken ct)
    {
        var fresh = Guid.NewGuid();
        Guid? old;
        try
        {
            await store.WriteAsync(fresh.ToString(), picture.Small, ct);
            await store.WriteAsync(fresh + AttachmentFiles.Large, picture.Large, ct);
            old = await swap(fresh);
        }
        catch
        {
            AttachmentFiles.Forget(store, [fresh]);
            throw;
        }
        if (old is { } gone) AttachmentFiles.Forget(store, [gone]);
        return fresh;
    }

    /// <summary>
    /// Takes a picture as the body and makes it this person's picture (<see cref="Make"/>). The old one's files
    /// go. The answer is the new picture's id, which is also part of its address.
    /// </summary>
    private static async Task<IResult> Set(HttpContext http, GomDbContext db, IBlobStore store, IOptions<UploadOptions> options,
        UploadLimiter limiter, ImageLimiter images, UploadMemory memory, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var (picture, problem) = await Make(http, me, options.Value, limiter, images, memory, ct);
        if (problem is not null) return problem;
        var fresh = await Store(store, picture!, (fresh) => Swap(db, me, fresh, ct), ct);
        return Results.Ok(new { avatar = fresh });
    }

    /// <summary>Back to the initials; the picture's files go.</summary>
    private static async Task<IResult> Remove(HttpContext http, GomDbContext db, IBlobStore store, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        if (await Swap(db, me, null, ct) is { } gone) AttachmentFiles.Forget(store, [gone]);
        return Results.NoContent();
    }

    /// <summary>
    /// Puts the new picture in place and gives back the one it replaced, in one statement, so two changes at once cannot both think
    /// they replaced the same picture (and leave a file nobody points to).
    /// </summary>
    private static async Task<Guid?> Swap(GomDbContext db, Guid me, Guid? fresh, CancellationToken ct)
    {
        var old = await db.Database.SqlQuery<Guid?>($"UPDATE users SET avatar_id = {fresh} WHERE id = {me} RETURNING OLD.avatar_id AS \"Value\"").ToListAsync(ct);
        return old.SingleOrDefault();
    }

    /// <summary>
    /// A group's picture, set by its leader or a deputy (as renaming it is): everyone in it sees it, with a line saying who changed it.
    /// </summary>
    private static async Task<IResult> SetGroup(Guid id, HttpContext http, GomDbContext db, IBlobStore store, IOptions<UploadOptions> options,
        UploadLimiter limiter, ImageLimiter images, UploadMemory memory, TimeProvider clock, LiveDelivery live, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        if (await MayPicture(db, id, me, ct) is { } refused) return refused;
        var (picture, problem) = await Make(http, me, options.Value, limiter, images, memory, ct);
        if (problem is not null) return problem;
        var put = default(GroupPictured);
        var fresh = await Store(store, picture!, async fresh => (put = await PutGroupPicture(db, id, me, fresh, clock, ct)).Old, ct);
        if (put!.Refused is { } late)
        {
            AttachmentFiles.Forget(store, [fresh]);
            return late;
        }
        await Publish(db, id, put.Notice!, live, ct);
        return Results.Ok(new { avatar = fresh });
    }

    /// <summary>A group back to its initials; the picture's file goes, and a line says who did it.</summary>
    private static async Task<IResult> RemoveGroup(Guid id, HttpContext http, GomDbContext db, IBlobStore store, TimeProvider clock, LiveDelivery live, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        if (await MayPicture(db, id, me, ct) is { } refused) return refused;
        var put = await PutGroupPicture(db, id, me, null, clock, ct);
        if (put.Refused is { } late) return late;
        if (put.Old is not { } gone) return Results.NoContent();   // it had none: nothing changed, nothing said
        AttachmentFiles.Forget(store, [gone]);
        await Publish(db, id, put.Notice!, live, ct);
        return Results.NoContent();
    }

    /// <summary>Only a group's leader or a deputy changes its picture; to anyone not in it, the group does not exist.</summary>
    private static async Task<IResult?> MayPicture(GomDbContext db, Guid id, Guid me, CancellationToken ct)
    {
        var access = await Access.Of(db, id, me, ct);
        if (access is null) return Results.NotFound();
        if (access.Kind != ConversationKind.Group) return Error(StatusCodes.Status400BadRequest, "not_a_group");
        return access.Role == GroupRole.Member ? Error(StatusCodes.Status403Forbidden, "not_allowed") : null;
    }

    /// <summary>What putting a group's picture in place did: the refusal, or the picture it replaced and the line that says so.</summary>
    private sealed record GroupPictured(IResult? Refused, Guid? Old = null, Message? Notice = null);

    /// <summary>
    /// Puts the picture in place (null takes it away) and writes the line saying who did, under the group's lock, with the right to
    /// asked again: the person may have been demoted or removed while the picture was being made.
    /// </summary>
    private static async Task<GroupPictured> PutGroupPicture(GomDbContext db, Guid id, Guid me, Guid? fresh, TimeProvider clock, CancellationToken ct)
    {
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await Conversations.Lock(db, id, ct);
        if (await MayPicture(db, id, me, ct) is { } refused) return new(refused);
        var old = (await db.Database.SqlQuery<Guid?>($"UPDATE conversations SET avatar_id = {fresh} WHERE id = {id} RETURNING OLD.avatar_id AS \"Value\"").ToListAsync(ct)).SingleOrDefault();
        if (fresh is null && old is null) return new(null);
        var notice = await Notices.Write(db, id, me, NoticeKind.Pictured, null, "", clock.GetUtcNow(), ct);
        await tx.CommitAsync(ct);
        return new(null, old, notice);
    }

    /// <summary>Every member's list told to fetch again (the picture is drawn there), and the line sent.</summary>
    private static async Task Publish(GomDbContext db, Guid id, Message notice, LiveDelivery live, CancellationToken ct)
    {
        live.ConversationsChanged(await db.Members.Where(m => m.ConversationId == id).Select(m => m.UserId).ToListAsync(ct));
        await Notices.Publish(db, live, notice, ct);
    }

    /// <summary>
    /// A picture by its id: someone's, for those who may see who they are (themself, friends, anyone sharing a conversation), or a
    /// group's, for its members. Only a current picture is served: the id changes when the picture does, so its address may be kept
    /// for good. The large one of a picture set before there were large ones is the small one; so is the large one of a moving picture
    /// asked for still (a device that wants less motion, looking closely). The small one asked for moving, as the pages' round pictures
    /// ask, is sent on to the large one when that moves, so a moving picture is fetched under one address only. The Linux app follows
    /// no redirect from /api (docs/desktop.md), so to it the large one is answered at once.
    /// </summary>
    private static async Task<IResult> Fetch(Guid avatarId, bool large, HttpContext http, GomDbContext db, IBlobStore store, CancellationToken ct, bool still = false, bool moving = false)
    {
        var me = GomClaims.User(http.User);
        var owner = await db.Users.Where(u => u.AvatarId == avatarId).Select(u => (Guid?)u.Id).SingleOrDefaultAsync(ct);
        var mayGroup = owner is null && await db.Conversations.AnyAsync(c => c.AvatarId == avatarId && db.Members.Any(m => m.ConversationId == c.Id && m.UserId == me), ct);
        if (!mayGroup && (owner is not { } userId || !await PeopleEndpoints.MayKnow(db, me, userId, ct))) return Results.NotFound();
        if (moving && store.OpenRead(avatarId + AttachmentFiles.Large) is { } kept)
        {
            bool moves;
            await using (kept) moves = await Moves(kept, ct);
            if (moves && !http.Request.Headers.ContainsKey(AppReleases.LinuxHeader))
            {
                KeepForGood(http);
                return Results.Redirect($"/api/avatars/{avatarId}/large");
            }
            large |= moves;
        }
        var stream = (large ? store.OpenRead(avatarId + AttachmentFiles.Large) : null) ?? store.OpenRead(avatarId.ToString());
        if (stream is null) return Results.NotFound();
        // A large one may be a moving picture kept as sent.
        if (still && await Moves(stream, ct))
        {
            await stream.DisposeAsync();
            if ((stream = store.OpenRead(avatarId.ToString())) is null) return Results.NotFound();
        }
        // The first bytes say whether it is a GIF (else it is a WebP).
        var head = new byte[6];
        var read = await stream.ReadAtLeastAsync(head, head.Length, throwOnEndOfStream: false, ct);
        stream.Position = 0;
        KeepForGood(http);
        return Results.Stream(stream, ImageProcessor.LooksLikeGif(head.AsSpan(0, read)) ? "image/gif" : "image/webp");
    }

    /// <summary>Whether a kept picture moves, from its first bytes; the stream is then back at its start.</summary>
    private static async Task<bool> Moves(Stream stream, CancellationToken ct)
    {
        var head = new byte[21];
        var read = await stream.ReadAtLeastAsync(head, head.Length, throwOnEndOfStream: false, ct);
        stream.Position = 0;
        return ImageProcessor.SaysItMoves(head.AsSpan(0, read));
    }

    /// <summary>A picture's id changes when the picture does, so what its address answers may be kept for good.</summary>
    private static void KeepForGood(HttpContext http) => http.Response.Headers.CacheControl = "private, max-age=31536000, immutable";
}
