using Gom.Web.Data;

namespace Gom.Web.Uploads;

/// <summary>
/// What an upload turned into, as the browser sees it. <see cref="Removed"/>: the owner trimmed it; only a placeholder is shown.
/// <see cref="Animated"/>: a moving picture, whose own address is the moving one and whose small version is still.
/// <see cref="DurationMs"/>: how long a video plays.
/// </summary>
public sealed record AttachmentDto(Guid Id, string Kind, string Name, long Size, int? Width, int? Height, bool Removed = false, bool Animated = false, int? DurationMs = null, bool Audio = false)
{
    public static AttachmentDto From(Attachment a) => new(a.Id, KindName(a.Kind), a.Name, a.Size, a.Width, a.Height, a.RemovedAt != null, a.Animated, a.DurationMs, IsAudio(a));

    /// <summary>A file the server found to be sound (<see cref="Uploads.Audio"/>): it may play in the page.</summary>
    public static bool IsAudio(Attachment a) => a.Kind == AttachmentKind.File && a.ContentType.StartsWith("audio/", StringComparison.Ordinal);

    /// <summary>The kind as the browser names it.</summary>
    public static string KindName(AttachmentKind kind) => kind switch { AttachmentKind.Image => "image", AttachmentKind.Video => "video", _ => "file" };
}
