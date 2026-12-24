using SkiaSharp;

namespace Gom.Web.Uploads;

/// <summary>What came out of a picture: the stored version, the small version, and the size of the stored one.</summary>
public sealed record ProcessedImage(byte[] Main, byte[] Thumb, int Width, int Height);

/// <summary>Either the processed picture or the reason it could not be.</summary>
public sealed record ImageResult(ProcessedImage? Image, ImageProblem? Problem);

/// <summary>A profile picture as WebP bytes, or why there is none.</summary>
public sealed record AvatarResult(byte[]? Bytes, ImageProblem? Problem, byte[]? Large = null);

/// <summary>The square of a picture to keep: its left and top as parts of the upright picture's width and height, its side as a part of the shorter one.</summary>
public sealed record CropArea(double X, double Y, double Size);

public enum ImageProblem { NotAnImage, TooManyPixels, Unreadable }

/// <summary>
/// Makes a received picture safe and small. It is decoded, turned upright (phones store the turn in the metadata),
/// scaled down, and written again as WebP, so nothing of the original metadata (location, camera, time) is kept.
/// </summary>
public static class ImageProcessor
{
    // Bytes, not a text literal: a text literal would write 0x89 as two bytes.
    private static ReadOnlySpan<byte> PngSignature => [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];

    /// <summary>The formats that are pictures. Anything else is a file.</summary>
    public static bool LooksLikeImage(ReadOnlySpan<byte> head) =>
        head.Length >= 3 && head[0] == 0xFF && head[1] == 0xD8 && head[2] == 0xFF                                            // JPEG
        || head.Length >= 8 && head[..8].SequenceEqual(PngSignature)                                                // PNG
        || head.Length >= 12 && head[..4].SequenceEqual("RIFF"u8) && head.Slice(8, 4).SequenceEqual("WEBP"u8)               // WebP
        || LooksLikeGif(head);                                                                                              // GIF (a still one; a moving one never gets here)

    /// <summary>A GIF, still or moving. A still one is made into WebP like any picture; a moving one is kept as sent.</summary>
    public static bool LooksLikeGif(ReadOnlySpan<byte> head) =>
        head.Length >= 6 && (head[..6].SequenceEqual("GIF87a"u8) || head[..6].SequenceEqual("GIF89a"u8));

    /// <summary>
    /// Whether a picture this server kept moves, from its first 21 bytes: a GIF (a still one is drawn again as a WebP), or a WebP
    /// that says it has frames.
    /// </summary>
    public static bool SaysItMoves(ReadOnlySpan<byte> head) =>
        LooksLikeGif(head) || head.Length >= 21 && head[..4].SequenceEqual("RIFF"u8) && head.Slice(8, 8).SequenceEqual("WEBPVP8X"u8) && (head[20] & 0x02) != 0;

    /// <summary>A moving picture's size, its number of frames, whether it is a GIF (else WebP), and about how much memory checking it holds.</summary>
    public sealed record AnimatedPlan(int Width, int Height, int Frames, bool Gif, long Cost);

    /// <summary>Not moving (then it is handled as any picture or file), or moving with its plan, or moving but refused.</summary>
    public sealed record AnimatedPlanResult(bool Animated, AnimatedPlan? Plan, ImageProblem? Problem);

    /// <summary>The still first frame of a moving picture, as WebP for its small version, or why it was refused.</summary>
    public sealed record AnimatedResult(byte[]? Still, ImageProblem? Problem);

    /// <summary>
    /// Whether this is a moving picture (a GIF or a WebP with more than one frame) and, if so, whether it is within the limits, judged
    /// from its headers before any pixel is made: a picture's size, the number of frames, and the pixels of all frames together.
    /// </summary>
    public static AnimatedPlanResult PlanAnimated(byte[] bytes, UploadOptions o)
    {
        if (!LooksLikeGif(bytes) && !(bytes.Length >= 12 && bytes.AsSpan(0, 4).SequenceEqual("RIFF"u8) && bytes.AsSpan(8, 4).SequenceEqual("WEBP"u8)))
            return new AnimatedPlanResult(false, null, null);
        try
        {
            using var codec = SKCodec.Create(new MemoryStream(bytes, writable: false));
            if (codec is null || codec.EncodedFormat is not (SKEncodedImageFormat.Gif or SKEncodedImageFormat.Webp))
                return new AnimatedPlanResult(false, null, null);
            var frames = codec.FrameCount;
            if (frames <= 1) return new AnimatedPlanResult(false, null, null);
            long pixels = (long)codec.Info.Width * codec.Info.Height;
            if (pixels > o.MaxPixels || frames > o.MaxFrames || pixels * frames > o.MaxAnimatedPixels)
                return new AnimatedPlanResult(true, null, ImageProblem.TooManyPixels);
            // One frame at a time, in one bitmap, and the still copy made from the first.
            return new AnimatedPlanResult(true, new AnimatedPlan(codec.Info.Width, codec.Info.Height, frames,
                codec.EncodedFormat == SKEncodedImageFormat.Gif, pixels * 4 * 2 + Overhead), null);
        }
        catch (Exception e) when (e is ArgumentException or InvalidOperationException or IOException or NullReferenceException)
        {
            // A GIF that cannot be read is a broken picture; any other header goes on to be judged as a still picture or a file.
            return LooksLikeGif(bytes) ? new AnimatedPlanResult(true, null, ImageProblem.Unreadable) : new AnimatedPlanResult(false, null, null);
        }
    }

    /// <summary>
    /// Decodes every frame once, in order, into one bitmap (a frame drawn on the one before passes that one as already there), so a
    /// moving picture cut short or broken anywhere is refused, as a still one is. The first frame becomes the small version.
    /// </summary>
    public static AnimatedResult CheckAnimated(byte[] bytes, AnimatedPlan plan, UploadOptions o)
    {
        try
        {
            using var codec = SKCodec.Create(new MemoryStream(bytes, writable: false));
            if (codec is null || codec.FrameCount != plan.Frames) return new AnimatedResult(null, ImageProblem.Unreadable);
            var info = new SKImageInfo(plan.Width, plan.Height, SKColorType.Rgba8888, SKAlphaType.Premul);
            using var frame = new SKBitmap(info);
            var frames = codec.FrameInfo;
            byte[]? still = null;
            // A frame that is undone after it was shown is drawn beside the picture, so the picture stays what later frames are drawn on.
            // Left to work that out itself, the codec decodes the whole chain again for each frame: minutes for a crafted GIF (MED-4).
            using var aside = new SKBitmap(info);
            var held = -1;   // the frame the bitmap holds
            for (var i = 0; i < plan.Frames; i++)
            {
                var required = frames[i].RequiredFrame;
                // Any frame from the needed one on will do as the one already there, if it was not undone.
                var prior = required >= 0 && held >= required ? held : -1;
                var undone = i > 0 && frames[i].DisposalMethod == SKCodecAnimationDisposalMethod.RestorePrevious;
                var target = undone ? aside : frame;
                if (undone && prior >= 0) frame.GetPixelSpan().CopyTo(aside.GetPixelSpan());
                if (codec.GetPixels(info, target.GetPixels(), new SKCodecOptions(i, prior)) != SKCodecResult.Success) return new AnimatedResult(null, ImageProblem.Unreadable);
                if (!undone) held = i;
                if (i == 0)
                {
                    using var small = Scale(frame, o.ThumbEdge);
                    still = Encode(small, o.ThumbQuality);
                    if (still is null) return new AnimatedResult(null, ImageProblem.Unreadable);
                }
            }
            return new AnimatedResult(still, null);
        }
        catch (Exception e) when (e is ArgumentException or InvalidOperationException or IOException or NullReferenceException)
        {
            return new AnimatedResult(null, ImageProblem.Unreadable);
        }
    }

    /// <summary>How a picture will be handled, worked out from its header alone (no pixel is made yet).</summary>
    /// <param name="DecodeWidth">The size it is decoded at: a big JPEG or WebP is decoded already scaled down (a half, a quarter or an eighth), which takes far less memory and time.</param>
    /// <param name="Cost">About how many bytes of memory processing will hold at its peak.</param>
    public sealed record ImagePlan(int DecodeWidth, int DecodeHeight, SKEncodedOrigin Origin, long Cost);

    public sealed record PlanResult(ImagePlan? Plan, ImageProblem? Problem);

    /// <summary>Memory beyond the decoded pixels: the scaled copy, the small version, the encoders and their output.</summary>
    private const long Overhead = 16L * 1024 * 1024;

    public static PlanResult Plan(byte[] bytes, UploadOptions o) => Plan(bytes, o, (_, _) => o.ImageMaxEdge);

    /// <summary>
    /// The plan for cutting a part of a picture (<see cref="Cover"/>, <see cref="Avatar"/>): it is decoded large enough that the part still has
    /// <paramref name="outWidth"/> pixels across, where the original has them. A part zoomed in on needs more than a whole picture.
    /// </summary>
    public static PlanResult PlanPart(byte[] bytes, UploadOptions o, double shape, int outWidth, CropArea? crop) => Plan(bytes, o, (width, height) =>
    {
        var across = (crop?.Size ?? 1) * Math.Min(width, height * shape);
        return (int)Math.Ceiling(Math.Min(1, outWidth / Math.Max(1, across)) * Math.Max(width, height));
    });

    /// <summary><paramref name="longest"/>: from the upright picture's size, how long its longer side must stay when decoded.</summary>
    private static PlanResult Plan(byte[] bytes, UploadOptions o, Func<int, int, int> longest)
    {
        // By its first bytes, before the library sees it: it also reads formats Gom does not take, and none of that code is needed.
        if (!LooksLikeImage(bytes)) return new PlanResult(null, ImageProblem.NotAnImage);
        try
        {
            using var codec = SKCodec.Create(new MemoryStream(bytes, writable: false));
            if (codec is null || codec.EncodedFormat is not (SKEncodedImageFormat.Jpeg or SKEncodedImageFormat.Png or SKEncodedImageFormat.Webp or SKEncodedImageFormat.Gif))
                return new PlanResult(null, ImageProblem.NotAnImage);
            // Judged from the header, before any pixel is made: a few kilobytes can describe a picture of many gigabytes.
            if ((long)codec.Info.Width * codec.Info.Height > o.MaxPixels) return new PlanResult(null, ImageProblem.TooManyPixels);

            // The smallest scale that still has at least the stored size on its longer side (a codec that cannot scale says its own size).
            var width = codec.Info.Width; var height = codec.Info.Height;
            var turned = codec.EncodedOrigin is SKEncodedOrigin.LeftTop or SKEncodedOrigin.RightTop or SKEncodedOrigin.RightBottom or SKEncodedOrigin.LeftBottom;
            var least = turned ? longest(height, width) : longest(width, height);
            foreach (var scale in new[] { 0.125f, 0.25f, 0.5f })
            {
                var size = codec.GetScaledDimensions(scale);
                if (size.Width > 0 && size.Height > 0 && Math.Max(size.Width, size.Height) >= least && size.Width * size.Height < width * height)
                {
                    width = size.Width; height = size.Height;
                    break;
                }
            }
            var upright = codec.EncodedOrigin is SKEncodedOrigin.TopLeft or SKEncodedOrigin.Default;
            var decoded = (long)width * height * 4;
            return new PlanResult(new ImagePlan(width, height, codec.EncodedOrigin, decoded * (upright ? 1 : 2) + Overhead), null);
        }
        catch (Exception e) when (e is ArgumentException or InvalidOperationException or IOException or NullReferenceException)
        {
            return new PlanResult(null, ImageProblem.Unreadable);
        }
    }

    /// <summary>Plans and processes in one go (for callers that need no waiting for memory).</summary>
    public static ImageResult Process(byte[] bytes, UploadOptions o)
    {
        var planned = Plan(bytes, o);
        return planned.Plan is null ? new ImageResult(null, planned.Problem) : Process(bytes, planned.Plan, o);
    }

    /// <summary>The picture decoded and turned upright, or the problem. All of it or nothing: a picture cut short is refused, not shown half grey.</summary>
    private static (SKBitmap? Upright, ImageProblem? Problem) Decode(byte[] bytes, ImagePlan plan)
    {
        using var codec = SKCodec.Create(new MemoryStream(bytes, writable: false));
        if (codec is null) return (null, ImageProblem.NotAnImage);
        var info = codec.Info.WithSize(plan.DecodeWidth, plan.DecodeHeight);
        var decoded = new SKBitmap(info);
        if (codec.GetPixels(info, decoded.GetPixels()) != SKCodecResult.Success) { decoded.Dispose(); return (null, ImageProblem.Unreadable); }
        // An upright picture is used as it is; one that needs turning makes a turned copy (the plan counted it).
        if (codec.EncodedOrigin is SKEncodedOrigin.TopLeft or SKEncodedOrigin.Default) return (decoded, null);
        using (decoded) return (Orient(decoded, codec.EncodedOrigin), null);
    }

    public static ImageResult Process(byte[] bytes, ImagePlan plan, UploadOptions o)
    {
        try
        {
            var (decoded, problem) = Decode(bytes, plan);
            if (decoded is null) return new ImageResult(null, problem);
            using var upright = decoded;

            using var main = Scale(upright, o.ImageMaxEdge);
            using var thumb = Scale(main, o.ThumbEdge);
            var mainBytes = Encode(main, o.ImageQuality);
            var thumbBytes = Encode(thumb, o.ThumbQuality);
            if (mainBytes is null || thumbBytes is null) return new ImageResult(null, ImageProblem.Unreadable);
            return new ImageResult(new ProcessedImage(mainBytes, thumbBytes, main.Width, main.Height), null);
        }
        catch (Exception e) when (e is ArgumentException or InvalidOperationException or IOException or NullReferenceException)
        {
            return new ImageResult(null, ImageProblem.Unreadable);
        }
    }

    /// <summary>
    /// A profile picture: a square of the picture (turned upright), the one asked for or else the largest from its middle, as WebP, no
    /// larger than <paramref name="edge"/> on a side, and with <paramref name="largeEdge"/> a second, larger one. Like every still
    /// picture here it is drawn again, so nothing of the original file (its location, its camera) is kept.
    /// </summary>
    public static AvatarResult Avatar(byte[] bytes, ImagePlan plan, int edge, int quality, CropArea? crop = null, int largeEdge = 0)
    {
        try
        {
            var (decoded, problem) = Decode(bytes, plan);
            if (decoded is null) return new AvatarResult(null, problem);
            using var upright = decoded;
            using var square = new SKBitmap();
            if (!upright.ExtractSubset(square, Part(upright.Width, upright.Height, 1, crop))) return new AvatarResult(null, ImageProblem.Unreadable);
            using var small = Scale(square, edge);
            var encoded = Encode(small, quality);
            if (encoded is null) return new AvatarResult(null, ImageProblem.Unreadable);
            if (largeEdge == 0) return new AvatarResult(encoded, null);
            using var large = Scale(square, largeEdge);
            var encodedLarge = Encode(large, quality);
            return encodedLarge is null ? new AvatarResult(null, ImageProblem.Unreadable) : new AvatarResult(encoded, null, encodedLarge);
        }
        catch (Exception e) when (e is ArgumentException or InvalidOperationException or IOException or NullReferenceException)
        {
            return new AvatarResult(null, ImageProblem.Unreadable);
        }
    }

    /// <summary>
    /// A cover picture: the strip of the wanted shape asked for (else the largest, from the middle), made no larger than
    /// <paramref name="width"/> by <paramref name="height"/>.
    /// </summary>
    public static AvatarResult Cover(byte[] bytes, ImagePlan plan, int width, int height, int quality, CropArea? crop = null)
    {
        try
        {
            var (decoded, problem) = Decode(bytes, plan);
            if (decoded is null) return new AvatarResult(null, problem);
            using var upright = decoded;
            using var strip = new SKBitmap();
            if (!upright.ExtractSubset(strip, Part(upright.Width, upright.Height, (double)width / height, crop))) return new AvatarResult(null, ImageProblem.Unreadable);
            using var scaled = Scale(strip, width);
            var encoded = Encode(scaled, quality);
            return encoded is null ? new AvatarResult(null, ImageProblem.Unreadable) : new AvatarResult(encoded, null);
        }
        catch (Exception e) when (e is ArgumentException or InvalidOperationException or IOException or NullReferenceException)
        {
            return new AvatarResult(null, ImageProblem.Unreadable);
        }
    }

    /// <summary>The part of a picture to keep, of a shape given as width over height: its size is a part of the largest such part that fits.</summary>
    private static SKRectI Part(int width, int height, double shape, CropArea? crop)
    {
        var most = Math.Min(width, height * shape);
        var wide = Math.Clamp((int)Math.Round((crop?.Size ?? 1) * most), 1, width);
        var tall = Math.Clamp((int)Math.Round(wide / shape), 1, height);
        var x = crop is null ? (width - wide) / 2 : Math.Clamp((int)Math.Round(crop.X * width), 0, width - wide);
        var y = crop is null ? (height - tall) / 2 : Math.Clamp((int)Math.Round(crop.Y * height), 0, height - tall);
        return SKRectI.Create(x, y, wide, tall);
    }

    /// <summary>
    /// The owner's sticker (Chat.StickerPacks): upright, no larger than <paramref name="edge"/> on its longer side, its transparency
    /// kept, as a WebP.
    /// </summary>
    public static AvatarResult Sticker(byte[] bytes, ImagePlan plan, int edge, int quality)
    {
        try
        {
            var (decoded, problem) = Decode(bytes, plan);
            if (decoded is null) return new AvatarResult(null, problem);
            using var upright = decoded;
            using var small = Scale(upright, edge);
            var encoded = Encode(small, quality);
            return encoded is null ? new AvatarResult(null, ImageProblem.Unreadable) : new AvatarResult(encoded, null);
        }
        catch (Exception e) when (e is ArgumentException or InvalidOperationException or IOException or NullReferenceException)
        {
            return new AvatarResult(null, ImageProblem.Unreadable);
        }
    }

    private static byte[]? Encode(SKBitmap bitmap, int quality)
    {
        using var image = SKImage.FromBitmap(bitmap);
        using var data = image.Encode(SKEncodedImageFormat.Webp, quality);
        return data?.ToArray();
    }

    /// <summary>A copy no larger than <paramref name="edge"/> on its longer side; the same picture (a copy) when it is already small enough.</summary>
    private static SKBitmap Scale(SKBitmap source, int edge)
    {
        var longer = Math.Max(source.Width, source.Height);
        if (longer <= edge) return source.Copy();
        var factor = (double)edge / longer;
        var info = new SKImageInfo(Math.Max(1, (int)Math.Round(source.Width * factor)), Math.Max(1, (int)Math.Round(source.Height * factor)), source.ColorType, source.AlphaType);
        return source.Resize(info, new SKSamplingOptions(SKCubicResampler.Mitchell)) ?? throw new InvalidOperationException("The picture could not be scaled.");
    }

    /// <summary>
    /// Turns the pixels so the picture is upright, following the eight orientations of the metadata standard.
    /// Public so the tests can check every one of them.
    /// </summary>
    public static SKBitmap Orient(SKBitmap source, SKEncodedOrigin origin)
    {
        if (origin is SKEncodedOrigin.TopLeft or SKEncodedOrigin.Default) return source.Copy();
        float w = source.Width, h = source.Height;
        var sideways = origin is SKEncodedOrigin.LeftTop or SKEncodedOrigin.RightTop or SKEncodedOrigin.RightBottom or SKEncodedOrigin.LeftBottom;
        // x' = a*x + b*y + tx, y' = c*x + d*y + ty
        var m = origin switch
        {
            SKEncodedOrigin.TopRight => new SKMatrix(-1, 0, w, 0, 1, 0, 0, 0, 1),        // mirrored left to right
            SKEncodedOrigin.BottomRight => new SKMatrix(-1, 0, w, 0, -1, h, 0, 0, 1),    // turned half way
            SKEncodedOrigin.BottomLeft => new SKMatrix(1, 0, 0, 0, -1, h, 0, 0, 1),      // mirrored top to bottom
            SKEncodedOrigin.LeftTop => new SKMatrix(0, 1, 0, 1, 0, 0, 0, 0, 1),          // mirrored along the main diagonal
            SKEncodedOrigin.RightTop => new SKMatrix(0, -1, h, 1, 0, 0, 0, 0, 1),        // turned a quarter clockwise
            SKEncodedOrigin.RightBottom => new SKMatrix(0, -1, h, -1, 0, w, 0, 0, 1),    // mirrored along the other diagonal
            SKEncodedOrigin.LeftBottom => new SKMatrix(0, 1, 0, -1, 0, w, 0, 0, 1),      // turned a quarter counter-clockwise
            _ => SKMatrix.Identity,
        };
        var target = new SKBitmap(new SKImageInfo(sideways ? source.Height : source.Width, sideways ? source.Width : source.Height, source.ColorType, source.AlphaType));
        using var canvas = new SKCanvas(target);
        canvas.Clear(SKColors.Transparent);
        canvas.SetMatrix(m);
        // Nearest: the pixels only move (a turn or a mirror), so none is blended with its neighbour.
        canvas.DrawBitmap(source, 0, 0, new SKSamplingOptions(SKFilterMode.Nearest), null);
        return target;
    }
}
