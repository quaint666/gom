using Gom.Web.Auth;
using Gom.Web.Chat;
using Gom.Web.Data;
using Gom.Web.Social;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using static Gom.Web.ApiErrors;

namespace Gom.Web.Uploads;

/// <summary>Uploading a picture, a video or a file to a conversation, and fetching it again. Putting it in a message is a separate step.</summary>
public static class AttachmentEndpoints
{
    /// <summary>Which picture or file to copy into another conversation.</summary>
    public sealed record CopyRequest(Guid? From);

    /// <summary>
    /// One picture or file in the side panel's list, with the message it belongs to: who sent it and its words, which the picture
    /// viewer shows under the picture.
    /// </summary>
    public sealed record MediaItem(AttachmentDto Attachment, Guid MessageId, long Seq, DateTimeOffset CreatedAt, PersonDto Sender, string Body);

    /// <summary>
    /// An encrypted message that pictures or files in the list belong to: their keys and names are sealed inside it, so a device
    /// needs all of it to open them. Once for each message, however many it carries.
    /// </summary>
    public sealed record MediaMessage(Guid Id, Guid ClientId, SealedDto Sealed);

    /// <summary>How many messages' worth of pictures (or files) one page of the media list holds.</summary>
    private const int MediaPage = 24;

    /// <summary>The most messages with pictures one jump back loads at once (about what 40 pages reached before).</summary>
    private const int MediaJumpMost = 1000;

    /// <summary>What the browser shows in a conversation's picture grid: pictures and videos together, as a phone's gallery does.</summary>
    private static readonly AttachmentKind[] Gallery = [AttachmentKind.Image, AttachmentKind.Video];

    public static void MapAttachments(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api").RequireAuthorization();
        api.MapPost("/conversations/{id:guid}/attachments", Upload);
        api.MapPost("/conversations/{id:guid}/attachments/copy", Copy);
        api.MapPut("/attachments/{id:guid}/poster", Poster);
        api.MapGet("/conversations/{id:guid}/media", Media);
        api.MapGet("/attachments/{id:guid}", (Guid id, bool? play, HttpContext http, GomDbContext db, IBlobStore store, CancellationToken ct) => Fetch(id, thumb: false, http, db, store, ct, play == true));
        api.MapGet("/attachments/{id:guid}/thumb", (Guid id, HttpContext http, GomDbContext db, IBlobStore store, CancellationToken ct) => Fetch(id, thumb: true, http, db, store, ct, play: false));
    }

    /// <summary>
    /// The pictures and videos ("image") or the files ("file") of a conversation, newest message first, a page of messages at a time; ask for the
    /// next page with before = the seq of the last item. Only what this person may fetch: said after they joined, not taken back, not
    /// hidden by them, and in a message (an upload not yet sent is not listed).
    /// </summary>
    private static async Task<IResult> Media(Guid id, string? kind, long? before, Guid? to, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        AttachmentKind[] wanted;
        if (kind == "image") wanted = Gallery;
        else if (kind == "file") wanted = [AttachmentKind.File];
        else return Error(StatusCodes.Status400BadRequest, "invalid_kind");

        var me = GomClaims.User(http.User);
        var access = await Access.Of(db, id, me, ct);
        if (access is null) return Results.NotFound();

        var visible =
            from a in db.Attachments.AsNoTracking()
            where a.ConversationId == id && wanted.Contains(a.Kind) && a.RemovedAt == null
            join m in db.Messages on a.MessageId equals m.Id
            where m.Seq > access.SeesAfter && m.DeletedAt == null && m.Notice == null && (before == null || m.Seq < before)
                && !db.Hides.Any(h => h.UserId == me && h.MessageId == m.Id)
            join u in db.Users on m.SenderId equals u.Id
            select new { Attachment = a, m.Seq, m.CreatedAt, m.Body, SenderId = u.Id, u.DisplayName };

        // A page is a number of messages, so one message's pictures are never split between two pages.
        var seqs = await visible.Select(x => x.Seq).Distinct().OrderByDescending(s => s).Take(MediaPage + 1).ToListAsync(ct);
        var hasMore = seqs.Count > MediaPage;
        var page = seqs.Take(MediaPage).ToList();
        // The viewer opened on an older picture: every message from its one on, in one page (at most MediaJumpMost of them).
        if (to is { } target && await visible.Where(x => x.Attachment.Id == target).Select(x => (long?)x.Seq).FirstOrDefaultAsync(ct) is { } from)
        {
            var back = await visible.Select(x => x.Seq).Where(s => s >= from).Distinct().OrderByDescending(s => s).Take(MediaJumpMost + 1).ToListAsync(ct);
            if (back.Count > page.Count && back.Count <= MediaJumpMost)
            {
                page = back;
                hasMore = await visible.AnyAsync(x => x.Seq < from, ct);
            }
        }
        var rows = await visible.Where(x => page.Contains(x.Seq)).OrderByDescending(x => x.Seq).ThenBy(x => x.Attachment.Position).ThenBy(x => x.Attachment.CreatedAt).ToListAsync(ct);
        var encrypted = rows.Where(r => r.Attachment.Sealed).Select(r => r.Attachment.MessageId!.Value).Distinct().ToList();
        var messages = encrypted.Count == 0 ? null : (await db.Messages.AsNoTracking().Where(m => encrypted.Contains(m.Id) && m.Ciphertext != null).ToListAsync(ct))
            .Select(m => new MediaMessage(m.Id, m.ClientId, SealedDto.From(m.KeyNumber, m.DeviceId, m.Ciphertext, m.Signature, m.ReplyToId, m.Revision)!));
        return Results.Ok(new { items = rows.Select(r => new MediaItem(AttachmentDto.From(r.Attachment), r.Attachment.MessageId!.Value, r.Seq, r.CreatedAt, new PersonDto(r.SenderId, r.DisplayName), r.Body)), hasMore, messages });
    }

    /// <summary>
    /// Forwarding a picture or a file: makes a copy of one this person may fetch, as a new upload of theirs to this conversation (not yet
    /// in a message). It is a real copy, not a shared file, so taking the original back, or ending its group, cannot take it away.
    /// </summary>
    private static async Task<IResult> Copy(Guid id, CopyRequest request, HttpContext http, GomDbContext db, TimeProvider clock, IBlobStore store,
        IOptions<UploadOptions> options, UploadLimiter limiter, IOptions<Keys.EncryptionOptions> encryption, CancellationToken ct)
    {
        if (request.From is not { } from) return Error(StatusCodes.Status400BadRequest, "invalid_attachment");

        var me = GomClaims.User(http.User);
        var access = await Access.Of(db, id, me, ct);
        if (access is null) return Results.NotFound();
        if (Announcements.PostRefusal(access.Kind, http.User) is { } refusal) return Error(StatusCodes.Status403Forbidden, refusal);
        if (access.Kind == ConversationKind.Direct && !await Friendships.StillFriends(db, id, me, ct)) return Error(StatusCodes.Status403Forbidden, "not_friends");

        // Until a file can be encrypted on the device, none goes into an encrypted chat.
        if (await Keys.ChatKeyEndpoints.Encrypted(db, encryption.Value, id, ct)) return Error(StatusCodes.Status409Conflict, "chat_encrypted");

        var slow = limiter.TryTake(me);
        if (slow is not null)
        {
            http.Response.Headers.RetryAfter = ((int)Math.Ceiling(slow.Value.TotalSeconds)).ToString();
            return Error(StatusCodes.Status429TooManyRequests, "too_many_uploads");
        }

        // Only what is in a message this person may fetch: "not yours to see" and "not there" look the same.
        var source = await db.Attachments.AsNoTracking().SingleOrDefaultAsync(x => x.Id == from, ct);
        if (source is null || source.MessageId is null || source.RemovedAt is not null || source.Kind is not (AttachmentKind.Image or AttachmentKind.File or AttachmentKind.Video) || !await MayFetch(db, source, me, ct)) return Results.NotFound();
        // A sealed one opens only with what its own message holds: a device passing it on seals it again and uploads that.
        if (source.Sealed) return Error(StatusCodes.Status400BadRequest, "invalid_attachment");
        if (await OverDaily(db, me, source.Size, options.Value, clock, ct)) return Error(StatusCodes.Status429TooManyRequests, "daily_upload_limit");

        var copy = new Attachment
        {
            Id = Guid.NewGuid(), ConversationId = id, UploaderId = me, Kind = source.Kind, Name = source.Name, ContentType = source.ContentType,
            Size = source.Size, Width = source.Width, Height = source.Height, Animated = source.Animated, DurationMs = source.DurationMs, CreatedAt = clock.GetUtcNow(),
        };
        try
        {
            // A video's still picture is copied when it has one (a sender's browser may not have made one).
            var copied = await store.CopyAsync(source.Id.ToString(), copy.Id.ToString(), ct)
                && (source.Kind != AttachmentKind.Image || await store.CopyAsync(source.Id + ".t", copy.Id + ".t", ct));
            if (copied && source.Kind == AttachmentKind.Video) await store.CopyAsync(source.Id + ".t", copy.Id + ".t", ct);
            if (!copied) { store.Delete(copy.Id.ToString()); store.Delete(copy.Id + ".t"); return Results.NotFound(); }   // the original went while this ran
            if (!await SaveWithinDaily(db, copy, options.Value, clock, ct))
            {
                store.Delete(copy.Id.ToString()); store.Delete(copy.Id + ".t");
                return Error(StatusCodes.Status429TooManyRequests, "daily_upload_limit");
            }
        }
        catch
        {
            store.Delete(copy.Id.ToString()); store.Delete(copy.Id + ".t");
            throw;
        }
        return Results.Json(AttachmentDto.From(copy), statusCode: StatusCodes.Status201Created);
    }

    /// <summary>
    /// Whether this person may fetch it: they are in its conversation; before it is in a message only its uploader; once it is, only if
    /// the message was said after they joined and they have not hidden it.
    /// </summary>
    private static async Task<bool> MayFetch(GomDbContext db, Attachment a, Guid me, CancellationToken ct)
    {
        var access = await Access.Of(db, a.ConversationId, me, ct);
        if (access is null || a.MessageId is null && a.UploaderId != me) return false;
        return a.MessageId is not { } messageId
            || await db.Messages.AnyAsync(m => m.Id == messageId && m.Seq > access.SeesAfter && !db.Hides.Any(h => h.UserId == me && h.MessageId == m.Id), ct);
    }

    /// <param name="sealed">Sealed on the sender's device (<see cref="SealedUploads"/>), with its <paramref name="kind"/> and no name.</param>
    private static async Task<IResult> Upload(Guid id, string? name, bool? @sealed, string? kind, HttpContext http, GomDbContext db, TimeProvider clock, IBlobStore store,
        IOptions<UploadOptions> options, UploadLimiter limiter, ImageLimiter images, UploadMemory memory, IOptions<Keys.EncryptionOptions> encryption, CancellationToken ct)
    {
        var o = options.Value;

        var me = GomClaims.User(http.User);
        var access = await Access.Of(db, id, me, ct);
        if (access is null) return Results.NotFound();
        if (Announcements.PostRefusal(access.Kind, http.User) is { } refusal) return Error(StatusCodes.Status403Forbidden, refusal);
        if (access.Kind == ConversationKind.Direct && !await Friendships.StillFriends(db, id, me, ct)) return Error(StatusCodes.Status403Forbidden, "not_friends");

        // An encrypted chat takes only sealed uploads, and no other chat takes one.
        var encrypted = await Keys.ChatKeyEndpoints.Encrypted(db, encryption.Value, id, ct);
        if (encrypted && @sealed != true) return Error(StatusCodes.Status409Conflict, "chat_encrypted");
        if (!encrypted && @sealed == true) return Error(StatusCodes.Status400BadRequest, "invalid_attachment");

        var slow = limiter.TryTake(me);
        if (slow is not null)
        {
            http.Response.Headers.RetryAfter = ((int)Math.Ceiling(slow.Value.TotalSeconds)).ToString();
            return Error(StatusCodes.Status429TooManyRequests, "too_many_uploads");
        }

        // Already at the day's limit: turned away before a byte is read. Whether this upload fits is known once it is made smaller.
        if (await OverDaily(db, me, 1, o, clock, ct)) return Error(StatusCodes.Status429TooManyRequests, "daily_upload_limit");

        if (encrypted) return await SealedUploads.Upload(id, me, kind, http, db, clock, store, o, ct);

        // Turned away before a byte is read when the size is announced, and cut off while reading when it is not.
        var most = Math.Max(o.MaxVideoBytes, Math.Max(o.MaxFileBytes, o.MaxImageBytes));
        if (http.Request.ContentLength > most) return Error(StatusCodes.Status413PayloadTooLarge, "too_large");
        http.Features.Get<IHttpMaxRequestBodySizeFeature>()?.MaxRequestBodySize = most;

        // An MP4 goes to disk as it arrives; everything else is read into memory to be looked at.
        var head = await ReadHead(http.Request.Body, Mp4.HeadBytes, ct);
        if (Mp4.LooksLikeMp4(head)) return await UploadVideo(id, me, name, head, http, db, clock, store, o, ct);
        var buffered = Math.Max(o.MaxFileBytes, o.MaxImageBytes);
        if (http.Request.ContentLength > buffered) return Error(StatusCodes.Status413PayloadTooLarge, "too_large");

        // The bytes being received are held in memory: wait for room, so a few big uploads cannot use up the whole container.
        var wait = TimeSpan.FromSeconds(o.ImageWaitSeconds);
        using var bodyHold = await memory.Bodies.EnterAsync(Math.Min(http.Request.ContentLength ?? buffered, memory.Bodies.Total), wait);
        if (bodyHold is null) return Error(StatusCodes.Status503ServiceUnavailable, "busy");
        var received = await AttachmentFiles.ReadLimited(http.Request.Body, buffered, ct, head);
        if (received is null) return Error(StatusCodes.Status413PayloadTooLarge, "too_large");
        if (received.Length == 0) return Error(StatusCodes.Status400BadRequest, "empty_upload");

        var attachmentId = Guid.NewGuid();
        var clean = FileNames.Clean(name);
        var now = clock.GetUtcNow();
        var attachment = new Attachment { Id = attachmentId, ConversationId = id, UploaderId = me, CreatedAt = now };
        byte[] main; byte[]? thumb = null;

        var moving = ImageProcessor.PlanAnimated(received, o);
        if (moving.Animated)
        {
            // Kept as it was sent but for its metadata (nothing here can write a moving picture again): every frame is decoded once to prove it is whole and
            // within its limits, and the first frame, still, is its small version.
            if (received.Length > o.MaxAnimatedBytes) return Error(StatusCodes.Status413PayloadTooLarge, "animated_too_large");
            if (moving.Problem is { } early) return Error(StatusCodes.Status422UnprocessableEntity, early == ImageProblem.TooManyPixels ? "image_dimensions" : "invalid_image");
            var plan = moving.Plan!;
            if (!memory.Images.Fits(plan.Cost)) return Error(StatusCodes.Status422UnprocessableEntity, "image_dimensions");
            using var imageHold = await memory.Images.EnterAsync(plan.Cost, wait);
            if (imageHold is null) return Error(StatusCodes.Status503ServiceUnavailable, "busy");
            var result = await images.RunAsync(() => ImageProcessor.CheckAnimated(received, plan, o));
            if (result is null) return Error(StatusCodes.Status503ServiceUnavailable, "busy");
            if (result.Still is not { } still) return Error(StatusCodes.Status422UnprocessableEntity, "invalid_image");
            if (MovingMetadata.Strip(received) is not { } clear) return Error(StatusCodes.Status422UnprocessableEntity, "invalid_image");
            main = clear; thumb = still;
            attachment.Kind = AttachmentKind.Image;
            attachment.Animated = true;
            attachment.Name = clean;
            attachment.ContentType = plan.Gif ? "image/gif" : "image/webp";
            attachment.Width = plan.Width; attachment.Height = plan.Height;
        }
        else if (ImageProcessor.LooksLikeImage(received))
        {
            if (received.Length > o.MaxImageBytes) return Error(StatusCodes.Status413PayloadTooLarge, "too_large");
            var planned = ImageProcessor.Plan(received, o);
            if (planned.Problem is { } early) return Error(StatusCodes.Status422UnprocessableEntity, early == ImageProblem.TooManyPixels ? "image_dimensions" : "invalid_image");
            var plan = planned.Plan!;
            // A picture that would need more memory than there is for pictures is turned away in words, not allowed to bring the site down.
            if (!memory.Images.Fits(plan.Cost)) return Error(StatusCodes.Status422UnprocessableEntity, "image_dimensions");
            using var imageHold = await memory.Images.EnterAsync(plan.Cost, wait);
            if (imageHold is null) return Error(StatusCodes.Status503ServiceUnavailable, "busy");
            var result = await images.RunAsync(() => ImageProcessor.Process(received, plan, o));
            if (result is null) return Error(StatusCodes.Status503ServiceUnavailable, "busy");
            if (result.Problem is { } problem)
                return Error(StatusCodes.Status422UnprocessableEntity, problem == ImageProblem.TooManyPixels ? "image_dimensions" : "invalid_image");
            var image = result.Image!;
            main = image.Main; thumb = image.Thumb;
            attachment.Kind = AttachmentKind.Image;
            attachment.Name = FileNames.AsWebp(clean);
            attachment.ContentType = "image/webp";
            attachment.Width = image.Width; attachment.Height = image.Height;
        }
        else
        {
            if (OtherVideo.Is(received)) return Error(StatusCodes.Status422UnprocessableEntity, "location_stays");
            main = received;
            attachment.Kind = AttachmentKind.File;
            attachment.Name = clean;
            // Whatever the sender called it, it is a download; sound, found from its own first bytes, may also play in the page.
            attachment.ContentType = Audio.TypeOf(received) ?? "application/octet-stream";
        }
        attachment.Size = main.Length;

        await store.WriteAsync(attachmentId.ToString(), main, ct);
        try
        {
            if (thumb is not null) await store.WriteAsync(attachmentId + ".t", thumb, ct);
            if (!await SaveWithinDaily(db, attachment, o, clock, ct))
            {
                store.Delete(attachmentId.ToString()); store.Delete(attachmentId + ".t");
                return Error(StatusCodes.Status429TooManyRequests, "daily_upload_limit");
            }
        }
        catch
        {
            // Nothing is kept of an upload that did not make it into the database.
            store.Delete(attachmentId.ToString()); store.Delete(attachmentId + ".t");
            throw;
        }
        return Results.Json(AttachmentDto.From(attachment), statusCode: StatusCodes.Status201Created);
    }

    /// <summary>
    /// Whether <paramref name="adding"/> more bytes would take this person past the day's limit: everything they uploaded in the last
    /// 24 hours that is still kept, sent or not, and every sticker they added in that time, deleted ones too (their files stay).
    /// Asked early to spare the work; asked again with the person locked before anything is kept.
    /// </summary>
    internal static async Task<bool> OverDaily(GomDbContext db, Guid me, long adding, UploadOptions o, TimeProvider clock, CancellationToken ct)
    {
        if (o.DailyBytes <= 0) return false;
        var since = clock.GetUtcNow().AddHours(-24);
        var used = await db.Attachments.Where(a => a.UploaderId == me && a.CreatedAt > since).SumAsync(a => (long?)a.Size, ct) ?? 0;
        // A pack with no maker is the owner's, from before anyone could make one.
        var owner = await db.Users.AnyAsync(u => u.Id == me && u.IsOwner, ct);
        used += await db.CustomStickers.Where(s => s.CreatedAt > since && db.StickerPacks.Any(p => p.Id == s.PackId && (p.MakerId == me || (owner && p.MakerId == null))))
            .SumAsync(s => (long?)s.Size, ct) ?? 0;
        return used + adding > o.DailyBytes;
    }

    /// <summary>
    /// Keeps the upload's row if it fits in the person's day, counted with them locked, so uploads finishing together cannot all fit
    /// into the same room. False when it does not fit; its files are then the caller's to delete.
    /// </summary>
    internal static async Task<bool> SaveWithinDaily(GomDbContext db, Attachment attachment, UploadOptions o, TimeProvider clock, CancellationToken ct)
    {
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await Locks.Person(db, attachment.UploaderId, ct);
        if (await OverDaily(db, attachment.UploaderId, attachment.Size, o, clock, ct)) return false;
        db.Attachments.Add(attachment);
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return true;
    }

    /// <summary>
    /// A video: written to disk as it arrives, then read for its size and length. An MP4 with no pictures in it (sound alone) is kept
    /// as a file when it is small enough for one. The day's limit is checked once its size is known.
    /// </summary>
    private static async Task<IResult> UploadVideo(Guid id, Guid me, string? name, byte[] head, HttpContext http, GomDbContext db, TimeProvider clock,
        IBlobStore store, UploadOptions o, CancellationToken ct)
    {
        var attachment = new Attachment { Id = Guid.NewGuid(), ConversationId = id, UploaderId = me, Name = FileNames.Clean(name), CreatedAt = clock.GetUtcNow() };
        var key = attachment.Id.ToString();
        try
        {
            var size = await store.WriteStreamAsync(key, head, http.Request.Body, Math.Max(o.MaxVideoBytes, o.MaxFileBytes), ct);
            if (size is not { } bytes) return Error(StatusCodes.Status413PayloadTooLarge, "too_large");

            // Where it was taken comes out before anyone can fetch it (SEC-26); a video it cannot be taken out of is not kept.
            await using (var file = store.OpenEdit(key))
                if (file is not null && !Mp4Location.Strip(file)) { store.Delete(key); return Error(StatusCodes.Status422UnprocessableEntity, "invalid_attachment"); }

            VideoInfo? video;
            var sound = false;
            await using (var file = store.OpenRead(key))
            {
                video = file is null ? null : Mp4.Read(file);
                if (file is not null && video is null) sound = Mp4.IsSound(file);
            }
            if (video is not null)
            {
                if (bytes > o.MaxVideoBytes) { store.Delete(key); return Error(StatusCodes.Status413PayloadTooLarge, "video_too_large"); }
                attachment.Kind = AttachmentKind.Video;
                attachment.ContentType = "video/mp4";
                attachment.Width = video.Width; attachment.Height = video.Height; attachment.DurationMs = video.DurationMs;
            }
            else
            {
                if (bytes > o.MaxFileBytes) { store.Delete(key); return Error(StatusCodes.Status413PayloadTooLarge, "too_large"); }
                attachment.Kind = AttachmentKind.File;
                attachment.ContentType = sound ? "audio/mp4" : "application/octet-stream";   // sound alone (an M4A) may play in the page
            }
            attachment.Size = bytes;
            if (!await SaveWithinDaily(db, attachment, o, clock, ct)) { store.Delete(key); return Error(StatusCodes.Status429TooManyRequests, "daily_upload_limit"); }
        }
        catch
        {
            store.Delete(key);   // nothing is kept of an upload that did not make it into the database
            throw;
        }
        return Results.Json(AttachmentDto.From(attachment), statusCode: StatusCodes.Status201Created);
    }

    /// <summary>
    /// A video's still picture, made by the sender's browser, shown before it plays: only its uploader, only before it is in a message.
    /// It is made into a small WebP like any picture's small version; sent again, it replaces the first.
    /// </summary>
    private static async Task<IResult> Poster(Guid id, HttpContext http, GomDbContext db, IBlobStore store, IOptions<UploadOptions> options,
        UploadLimiter limiter, ImageLimiter images, UploadMemory memory, TimeProvider clock, CancellationToken ct)
    {
        var o = options.Value;
        var me = GomClaims.User(http.User);
        var upload = await db.Attachments.AsNoTracking().SingleOrDefaultAsync(a => a.Id == id, ct);
        var mine = upload is not null && upload.UploaderId == me && upload.MessageId is null && upload.RemovedAt is null;
        // A sealed one is kept as it is, and has a small version for a picture too.
        if (mine && upload!.Sealed)
            return upload.Kind == AttachmentKind.File ? Results.NotFound() : await SealedUploads.Poster(upload, http, db, store, o, clock, ct);
        // Decoded in the one picture slot like any photo, so it is slowed like any upload (MED-5).
        if (limiter.TryTake(me) is { } wait)
        {
            http.Response.Headers.RetryAfter = ((int)Math.Ceiling(wait.TotalSeconds)).ToString();
            return Error(StatusCodes.Status429TooManyRequests, "too_many_uploads");
        }
        if (!mine || upload!.Kind != AttachmentKind.Video) return Results.NotFound();

        if (http.Request.ContentLength > o.MaxPosterBytes) return Error(StatusCodes.Status413PayloadTooLarge, "too_large");
        http.Features.Get<IHttpMaxRequestBodySizeFeature>()?.MaxRequestBodySize = o.MaxPosterBytes;
        var received = await AttachmentFiles.ReadLimited(http.Request.Body, o.MaxPosterBytes, ct);
        if (received is null) return Error(StatusCodes.Status413PayloadTooLarge, "too_large");
        if (!ImageProcessor.LooksLikeImage(received) || ImageProcessor.PlanAnimated(received, o).Animated) return Error(StatusCodes.Status422UnprocessableEntity, "invalid_image");

        var planned = ImageProcessor.Plan(received, o);
        if (planned.Problem is { } early) return Error(StatusCodes.Status422UnprocessableEntity, early == ImageProblem.TooManyPixels ? "image_dimensions" : "invalid_image");
        var plan = planned.Plan!;
        if (!memory.Images.Fits(plan.Cost)) return Error(StatusCodes.Status422UnprocessableEntity, "image_dimensions");
        using var imageHold = await memory.Images.EnterAsync(plan.Cost, TimeSpan.FromSeconds(o.ImageWaitSeconds));
        if (imageHold is null) return Error(StatusCodes.Status503ServiceUnavailable, "busy");
        var result = await images.RunAsync(() => ImageProcessor.Process(received, plan, o));
        if (result is null) return Error(StatusCodes.Status503ServiceUnavailable, "busy");
        if (result.Problem is { } problem) return Error(StatusCodes.Status422UnprocessableEntity, problem == ImageProblem.TooManyPixels ? "image_dimensions" : "invalid_image");
        await store.WriteAsync(id + ".t", result.Image!.Thumb, ct);
        return Results.NoContent();
    }

    /// <summary>Up to <paramref name="count"/> bytes from the start of the body (fewer only when the body is shorter).</summary>
    private static async Task<byte[]> ReadHead(Stream body, int count, CancellationToken ct)
    {
        var head = new byte[count];
        var n = await body.ReadAtLeastAsync(head, count, throwOnEndOfStream: false, ct);
        return head[..n];
    }

    private static async Task<IResult> Fetch(Guid id, bool thumb, HttpContext http, GomDbContext db, IBlobStore store, CancellationToken ct, bool play)
    {
        var me = GomClaims.User(http.User);
        var a = await db.Attachments.AsNoTracking().SingleOrDefaultAsync(x => x.Id == id, ct);
        // "Not yours to see" and "not there" look the same. Before it is in a message, only the uploader sees it. A trimmed one is gone.
        if (a is null || a.RemovedAt is not null) return Results.NotFound();
        if (!await MayFetch(db, a, me, ct)) return Results.NotFound();
        var picture = a.Kind == AttachmentKind.Image;
        var video = a.Kind == AttachmentKind.Video;
        if (thumb && !picture && !video) return Results.NotFound();

        var stream = store.OpenRead(thumb ? id + ".t" : id.ToString());
        if (stream is null) return Results.NotFound();

        // A picture or a video may stay in the browser for a day (opening a conversation again must not fetch every picture again); it
        // never changes, so its id is its tag (a video's still picture can be sent again only before anyone else can see it). A video
        // plays in the page, a piece at a time. A file is not kept: the site-wide "no-store" applies.
        if (picture || video)
        {
            http.Response.Headers.CacheControl = "private, max-age=86400";
            return Results.Stream(stream, thumb && !a.Sealed ? "image/webp" : a.ContentType, entityTag: new Microsoft.Net.Http.Headers.EntityTagHeaderValue($"\"{id}{(thumb ? "t" : "")}\""), enableRangeProcessing: true);
        }
        // Sound asked for to play (?play=true): its own type, not as a download, a piece at a time so the page can skip about. Otherwise,
        // sound or not, a file is a download.
        if (play && AttachmentDto.IsAudio(a)) return Results.Stream(stream, a.ContentType, enableRangeProcessing: true);
        // A sealed file has no name here (the server was told none), and is a download all the same.
        return Results.Stream(stream, AttachmentDto.IsAudio(a) ? "application/octet-stream" : a.ContentType, fileDownloadName: a.Sealed ? a.Id.ToString() : a.Name, enableRangeProcessing: true);
    }
}
