namespace Gom.Web.Uploads;

/// <summary>
/// A video that is not an MP4, told by its first bytes. Its location cannot be taken out here (SEC-30), so it is not kept: the page
/// sends such a video as a new MP4 holding its pictures and sound alone (Scripts/video.ts).
/// </summary>
public static class OtherVideo
{
    public static bool Is(ReadOnlySpan<byte> bytes) =>
        StartsWith(bytes, [0x1A, 0x45, 0xDF, 0xA3])                                                     // WebM, Matroska
        || StartsWith(bytes, "RIFF"u8) && At(bytes, 8, "AVI "u8)                                       // AVI
        || StartsWith(bytes, "FLV\u0001"u8)                                                            // FLV
        || StartsWith(bytes, [0x30, 0x26, 0xB2, 0x75, 0x8E, 0x66, 0xCF, 0x11])                        // WMV (and WMA: the same container)
        || StartsWith(bytes, [0x00, 0x00, 0x01, 0xBA]) || StartsWith(bytes, [0x00, 0x00, 0x01, 0xB3])  // MPEG
        || Packets(bytes, 0, 188) || Packets(bytes, 4, 192)                                            // MPEG transport stream, as a camera writes it too
        || OggPictures(bytes)                                                                          // Ogg with pictures
        // A QuickTime file that does not begin with "ftyp", as older ones do. No text starts with a byte this low.
        || bytes.Length >= 8 && bytes[0] < 0x08 && (At(bytes, 4, "moov"u8) || At(bytes, 4, "mdat"u8) || At(bytes, 4, "wide"u8)
            || At(bytes, 4, "free"u8) || At(bytes, 4, "skip"u8) || At(bytes, 4, "pnot"u8));

    private static bool StartsWith(ReadOnlySpan<byte> bytes, ReadOnlySpan<byte> start) => bytes.StartsWith(start);

    private static bool At(ReadOnlySpan<byte> bytes, int at, ReadOnlySpan<byte> text) => bytes.Length >= at && bytes[at..].StartsWith(text);

    /// <summary>
    /// Whether one of an Ogg file's opening pages begins a stream of pictures (Theora, VP8, Dirac, OGM). Every stream's first
    /// page comes before anything else, in any order among them: a skeleton or the sound may lead.
    /// </summary>
    private static bool OggPictures(ReadOnlySpan<byte> page)
    {
        while (page.Length > 27 && StartsWith(page, "OggS"u8) && (page[5] & 2) != 0)
        {
            var body = Math.Min(27 + page[26], page.Length);
            if (At(page, body, [0x80, .. "theora"u8]) || At(page, body, "OVP80"u8) || At(page, body, "BBCD\0"u8) || At(page, body, [1, .. "video"u8]))
                return true;
            var size = body;
            foreach (var lace in page[27..body]) size += lace;
            page = page[Math.Min(size, page.Length)..];
        }
        return false;
    }

    /// <summary>Three packets in a row, each with the byte a transport stream's begins with.</summary>
    private static bool Packets(ReadOnlySpan<byte> bytes, int first, int size) =>
        bytes.Length > first + 2 * size && bytes[first] == 0x47 && bytes[first + size] == 0x47 && bytes[first + 2 * size] == 0x47;
}
