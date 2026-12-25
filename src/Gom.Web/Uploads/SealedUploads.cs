using Gom.Web.Data;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.EntityFrameworkCore;
using static Gom.Web.ApiErrors;

namespace Gom.Web.Uploads;

/// <summary>
/// Uploads sealed on the sender's device (docs/encryption.md §7). The server cannot open them, so it keeps no name, type, shape or
/// length of one: only its kind, which limits and trims go by, and its bytes as they came.
/// </summary>
public static class SealedUploads
{
    /// <summary>A sealed file is its plain bytes in chunks of this size, each followed by its tag; nothing else.</summary>
    public const int ChunkBytes = 65536, TagBytes = 16;

    /// <summary>What one file adds to the sealed words of its message: its key, hash, name and shape, sealed again with the others.</summary>
    public const int MessageBytesPerFile = 1200;

    public const string ContentType = "application/octet-stream";

    /// <summary>The most bytes a sealed file of at most <paramref name="plain"/> bytes can take.</summary>
    public static long Most(long plain) => plain + TagBytes * ((plain + ChunkBytes - 1) / ChunkBytes);

    /// <summary>A kind as the page names it (<see cref="AttachmentDto.KindName"/>).</summary>
    private static AttachmentKind? Kind(string? name) =>
        Enum.GetValues<AttachmentKind>().Cast<AttachmentKind?>().FirstOrDefault(k => AttachmentDto.KindName(k!.Value) == name);

    /// <summary>
    /// The body, written to disk as it arrives. The caller has already checked who may upload here, the pace and that the day is not
    /// used up.
    /// </summary>
    internal static async Task<IResult> Upload(Guid conversation, Guid me, string? kindName, HttpContext http, GomDbContext db, TimeProvider clock,
        IBlobStore store, UploadOptions o, CancellationToken ct)
    {
        if (Kind(kindName) is not { } kind) return Error(StatusCodes.Status400BadRequest, "invalid_kind");
        var most = Most(kind switch { AttachmentKind.Image => o.MaxImageBytes, AttachmentKind.Video => o.MaxVideoBytes, _ => o.MaxFileBytes });
        var tooLarge = kind == AttachmentKind.Video ? "video_too_large" : "too_large";
        if (http.Request.ContentLength > most) return Error(StatusCodes.Status413PayloadTooLarge, tooLarge);
        http.Features.Get<IHttpMaxRequestBodySizeFeature>()?.MaxRequestBodySize = most;

        var attachment = new Attachment
        {
            Id = Guid.NewGuid(), ConversationId = conversation, UploaderId = me, Kind = kind, Name = "", ContentType = ContentType, Sealed = true,
            CreatedAt = clock.GetUtcNow(),
        };
        var key = attachment.Id.ToString();
        try
        {
            if (await store.WriteStreamAsync(key, ReadOnlyMemory<byte>.Empty, http.Request.Body, most, ct) is not { } size)
                return Error(StatusCodes.Status413PayloadTooLarge, tooLarge);
            // An empty file is refused before it is sealed, so there is always more than one tag.
            if (size <= TagBytes) { store.Delete(key); return Error(StatusCodes.Status400BadRequest, "empty_upload"); }
            attachment.Size = size;
            if (!await AttachmentEndpoints.SaveWithinDaily(db, attachment, o, clock, ct)) { store.Delete(key); return Error(StatusCodes.Status429TooManyRequests, "daily_upload_limit"); }
        }
        catch
        {
            store.Delete(key);
            throw;
        }
        return Results.Json(AttachmentDto.From(attachment), statusCode: StatusCodes.Status201Created);
    }

    /// <summary>
    /// The small version of a sealed picture or video, made and sealed by the sender's device. Kept unread, once: the same bytes again
    /// are taken as done (the answer was lost), others are refused. It is part of its upload, so it does not use up the pace; its
    /// bytes count in the upload's size and so in the day.
    /// </summary>
    internal static async Task<IResult> Poster(Attachment upload, HttpContext http, GomDbContext db, IBlobStore store, UploadOptions o,
        TimeProvider clock, CancellationToken ct)
    {
        var most = Most(o.MaxPosterBytes);
        if (http.Request.ContentLength > most) return Error(StatusCodes.Status413PayloadTooLarge, "too_large");
        http.Features.Get<IHttpMaxRequestBodySizeFeature>()?.MaxRequestBodySize = most;
        var received = await AttachmentFiles.ReadLimited(http.Request.Body, most, ct);
        if (received is null) return Error(StatusCodes.Status413PayloadTooLarge, "too_large");
        if (received.Length <= TagBytes) return Error(StatusCodes.Status400BadRequest, "empty_upload");

        var small = upload.Id + AttachmentFiles.Small;
        // Counted and written with the person locked, so of two sent at once one is the first.
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await Locks.Person(db, upload.UploaderId, ct);
        await using (var kept = store.OpenRead(small))
            if (kept is not null)
                return (await AttachmentFiles.ReadLimited(kept, most, ct))!.AsSpan().SequenceEqual(received)
                    ? Results.NoContent() : Error(StatusCodes.Status409Conflict, "invalid_attachment");
        if (await AttachmentEndpoints.OverDaily(db, upload.UploaderId, received.Length, o, clock, ct)) return Error(StatusCodes.Status429TooManyRequests, "daily_upload_limit");
        try
        {
            await store.WriteAsync(small, received, ct);
            // Not once a message has taken it: nobody may have fetched it yet, and then it never changes.
            var counted = await db.Attachments.Where(a => a.Id == upload.Id && a.MessageId == null)
                .ExecuteUpdateAsync(s => s.SetProperty(a => a.Size, a => a.Size + received.Length), ct);
            if (counted == 0) { store.Delete(small); return Results.NotFound(); }
            await tx.CommitAsync(ct);
        }
        catch
        {
            store.Delete(small);
            throw;
        }
        return Results.NoContent();
    }
}
