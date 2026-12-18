using System.Buffers.Binary;

namespace Gom.Web.Uploads;

/// <summary>
/// A moving picture is kept as it was sent (nothing here can write one again), so what a camera or an editor put beside its frames
/// (where, when, with what) is taken out of the bytes: only the parts that draw it are copied (SEC-5). The frames are not touched.
/// </summary>
public static class MovingMetadata
{
    /// <summary>The GIF or WebP without the rest, or null when its parts cannot be walked (the picture is then refused).</summary>
    public static byte[]? Strip(byte[] bytes) => ImageProcessor.LooksLikeGif(bytes) ? Gif(bytes) : WebP(bytes);

    /// <summary>
    /// Kept: the header and colours, each frame and how it is shown, the loop count and the colour profile. Dropped: comments, plain
    /// text, every other application block (XMP among them) and whatever follows the end.
    /// </summary>
    private static byte[]? Gif(ReadOnlySpan<byte> b)
    {
        if (b.Length < 13) return null;
        var at = 13 + ColourTable(b[10]);
        if (at > b.Length) return null;
        var kept = new MemoryStream(b.Length);
        kept.Write(b[..at]);
        while (at < b.Length && b[at] != 0x3B)
        {
            var start = at;
            bool keep;
            if (b[at] == 0x2C)   // a frame: where it goes, its own colours, then its pixels
            {
                if (at + 10 > b.Length) return null;
                at += 10 + ColourTable(b[at + 9]) + 1;
                keep = true;
            }
            else if (b[at] == 0x21 && at + 2 < b.Length)   // an extension, told apart by its label
            {
                keep = b[at + 1] == 0xF9 || b[at + 1] == 0xFF && b[at + 2] == 11 && at + 14 <= b.Length
                    && (b.Slice(at + 3, 11).SequenceEqual("NETSCAPE2.0"u8) || b.Slice(at + 3, 11).SequenceEqual("ANIMEXTS1.0"u8) || b.Slice(at + 3, 11).SequenceEqual("ICCRGBG1012"u8));
                at += 2;
            }
            else return null;

            // Both end with blocks that say their length, up to an empty one.
            while (at < b.Length && b[at] != 0) at += 1 + b[at];
            if (at >= b.Length) return null;
            at++;
            if (keep) kept.Write(b[start..at]);
        }
        kept.WriteByte(0x3B);
        return kept.ToArray();
    }

    private static int ColourTable(byte packed) => (packed & 0x80) != 0 ? 3 * (2 << (packed & 7)) : 0;

    /// <summary>
    /// Kept: the chunks that draw it and its colour profile, inside each frame too. Dropped: EXIF, XMP and any chunk the format does
    /// not name, and the header stops saying there is EXIF or XMP.
    /// </summary>
    private static byte[]? WebP(ReadOnlySpan<byte> b)
    {
        if (b.Length < 12) return null;
        var kept = new MemoryStream(b.Length);
        kept.Write(b[..12]);
        if (!Chunks(b[12..], kept, inFrame: false)) return null;
        var all = kept.ToArray();
        BinaryPrimitives.WriteInt32LittleEndian(all.AsSpan(4), all.Length - 8);
        return all;
    }

    private static bool Chunks(ReadOnlySpan<byte> b, MemoryStream kept, bool inFrame)
    {
        const int FrameHeader = 16, Exif = 0x08, Xmp = 0x04;
        while (b.Length >= 8)
        {
            var name = b[..4];
            var size = BinaryPrimitives.ReadUInt32LittleEndian(b[4..]);
            if (size > (uint)(b.Length - 8)) return false;
            var data = b.Slice(8, (int)size);
            b = b[Math.Min(b.Length, 8 + data.Length + (data.Length & 1))..];

            if (name.SequenceEqual("ANMF"u8) && !inFrame)
            {
                if (data.Length < FrameHeader) return false;
                using var frame = new MemoryStream(data.Length);
                frame.Write(data[..FrameHeader]);
                if (!Chunks(data[FrameHeader..], frame, inFrame: true)) return false;
                Write(kept, name, frame.ToArray());
            }
            else if (name.SequenceEqual("VP8X"u8) && !inFrame)
            {
                if (data.Length < 1) return false;
                var header = data.ToArray();
                header[0] &= unchecked((byte)~(Exif | Xmp));
                Write(kept, name, header);
            }
            else if (name.SequenceEqual("VP8 "u8) || name.SequenceEqual("VP8L"u8) || name.SequenceEqual("ALPH"u8)
                || !inFrame && (name.SequenceEqual("ANIM"u8) || name.SequenceEqual("ICCP"u8)))
                Write(kept, name, data);
        }
        return true;
    }

    private static void Write(MemoryStream to, ReadOnlySpan<byte> name, ReadOnlySpan<byte> data)
    {
        Span<byte> size = stackalloc byte[4];
        BinaryPrimitives.WriteInt32LittleEndian(size, data.Length);
        to.Write(name);
        to.Write(size);
        to.Write(data);
        if ((data.Length & 1) != 0) to.WriteByte(0);
    }
}
