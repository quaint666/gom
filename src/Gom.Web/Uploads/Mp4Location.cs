using System.Buffers.Binary;
using System.Text;

namespace Gom.Web.Uploads;

/// <summary>
/// Takes out of an MP4 video everything that could say where it was taken (SEC-26): the boxes of information about it ("udta",
/// "meta", "uuid", and anything else that is not the film), and every track that is neither pictures nor sound (a GPS track), its
/// samples too. What is taken out is renamed "free" and filled with zeros where it lies, so nothing moves and the video plays as before.
/// </summary>
public static class Mp4Location
{
    /// <summary>A video recorded in pieces has a few boxes for each piece.</summary>
    private const int MaxBoxes = 200_000;

    /// <summary>What a whole file is made of; any other box beside these is taken out.</summary>
    private static readonly string[] Film = ["ftyp", "styp", "moov", "moof", "mdat", "mfra", "sidx", "pdin"];

    /// <summary>Boxes that say things about the file, wherever they are in the outline.</summary>
    private static readonly string[] About = ["udta", "meta", "uuid", "free", "skip"];

    /// <summary>The boxes looked into for those.</summary>
    private static readonly string[] Outline = ["moov", "trak", "mdia", "minf", "moof", "traf"];

    /// <summary>
    /// False when the file is a video this cannot be done to, which is then not to be kept. A file with no picture track (sound alone,
    /// a HEIC photo, not an MP4 at all) is left as it is.
    /// </summary>
    public static bool Strip(Stream file)
    {
        try
        {
            var reader = new Mp4.Reader(file, MaxBoxes);
            var (top, broken) = TopBoxes(reader, file.Length);
            var tracks = top.Where(b => b.Type == "moov")
                .SelectMany(m => reader.Children(m.Body, m.End, 1).Where(b => b.Type == "trak").ToList())
                .Select(t => (Box: t, Handler: reader.Handler(t))).ToList();
            if (!tracks.Any(t => t.Handler == "vide")) return true;

            var others = tracks.Where(t => t.Handler is not ("vide" or "soun" or "auxv")).Select(t => t.Box).ToList();
            // A video recorded in pieces lists its samples piece by piece, which is not read here.
            if (others.Count > 0 && top.Any(b => b.Type == "moof")) return false;
            // Whatever follows the pictures and cannot be read is filled with zeros; before them, it cannot be told apart from them.
            if (broken is { } tail && !top.Any(b => b.Type == "mdat")) return false;

            foreach (var track in others)
            {
                EmptySamples(reader, file, track);
                Blank(file, track);
            }
            foreach (var box in top)
            {
                if (!Film.Contains(box.Type)) Blank(file, box);
                else if (Outline.Contains(box.Type)) StripInside(reader, file, box, 1);
            }
            if (broken is { } from) Zero(file, from, file.Length);
            return true;
        }
        catch (Exception e) when (e is EndOfStreamException or InvalidDataException or IOException or OverflowException or ArgumentOutOfRangeException)
        {
            return false;
        }
    }

    /// <summary>The file's own boxes, and where they stop making sense (null: nowhere; a cut-off "mdat" is only pictures and sound).</summary>
    private static (List<Mp4.Box> Boxes, long? Broken) TopBoxes(Mp4.Reader reader, long length)
    {
        var boxes = new List<Mp4.Box>();
        long at = 0;
        while (at < length)
        {
            if (boxes.Count >= MaxBoxes) throw new InvalidDataException("Too many boxes.");
            if (at + 8 > length) return (boxes, at);
            var header = reader.ReadAt(at, 8);
            long size = BinaryPrimitives.ReadUInt32BigEndian(header);
            var type = Encoding.ASCII.GetString(header, 4, 4);
            var body = at + 8;
            if (size == 1 && at + 16 <= length) { size = BinaryPrimitives.ReadInt64BigEndian(reader.ReadAt(at + 8, 8)); body = at + 16; }
            else if (size == 0) size = length - at;
            if (size < body - at || size > length - at)
            {
                if (type != "mdat") return (boxes, at);
                boxes.Add(new Mp4.Box(type, at, body, length));
                break;
            }
            boxes.Add(new Mp4.Box(type, at, body, at + size));
            at += size;
        }
        return (boxes, null);
    }

    private static void StripInside(Mp4.Reader reader, Stream file, Mp4.Box parent, int depth)
    {
        foreach (var box in reader.Children(parent.Body, parent.End, depth).ToList())
        {
            if (About.Contains(box.Type)) Blank(file, box);
            else if (Outline.Contains(box.Type)) StripInside(reader, file, box, depth + 1);
        }
    }

    /// <summary>Zeros over a track's samples, found by its tables: how big each is, how many to a chunk, and where each chunk starts.</summary>
    private static void EmptySamples(Mp4.Reader reader, Stream file, Mp4.Box trak)
    {
        Mp4.Box? Child(Mp4.Box? parent, string type, int depth) =>
            parent is null ? null : reader.Children(parent.Body, parent.End, depth).FirstOrDefault(b => b.Type == type);
        var stbl = Child(Child(Child(trak, "mdia", 2), "minf", 3), "stbl", 4);
        if (stbl is null) return;   // no tables: no samples a player could find
        var tables = reader.Children(stbl.Body, stbl.End, 5).ToList();
        byte[] Table(Mp4.Box? box)
        {
            if (box is null || box.End - box.Body is < 8 or > int.MaxValue) throw new InvalidDataException("A track with no table of its samples.");
            return reader.ReadAt(box.Body, (int)(box.End - box.Body));
        }
        static uint At(byte[] table, long index) => BinaryPrimitives.ReadUInt32BigEndian(table.AsSpan(checked((int)index)));

        var sizes = Table(tables.FirstOrDefault(b => b.Type == "stsz"));   // the compact "stz2" is not read: such a video is refused
        var wide = tables.FirstOrDefault(b => b.Type == "co64");
        var offsets = Table(wide ?? tables.FirstOrDefault(b => b.Type == "stco"));
        var runs = Table(tables.FirstOrDefault(b => b.Type == "stsc"));
        uint same = At(sizes, 4), samples = At(sizes, 8), chunks = At(offsets, 4), entries = At(runs, 4);

        long sample = 0, run = 0, left = file.Length;
        for (long chunk = 0; chunk < chunks && sample < samples; chunk++)
        {
            while (run + 1 < entries && At(runs, 8 + (run + 1) * 12) <= chunk + 1) run++;
            var here = Math.Min(At(runs, 8 + run * 12 + 4), samples - sample);
            long bytes = 0;
            if (same != 0) bytes = checked(here * (long)same);
            else for (var i = 0L; i < here; i++) bytes += At(sizes, 12 + (sample + i) * 4);
            sample += here;

            var start = wide is null ? At(offsets, 8 + chunk * 4) : checked((long)BinaryPrimitives.ReadUInt64BigEndian(offsets.AsSpan(checked((int)(8 + chunk * 8)))));
            var end = Math.Min(file.Length, checked(start + bytes));
            if (end <= start) continue;
            // Chunks that lie over each other would have this write the file many times over.
            if ((left -= end - start) < 0) throw new InvalidDataException("A track holds more than the file.");
            Zero(file, start, end);
        }
    }

    private static void Blank(Stream file, Mp4.Box box)
    {
        file.Position = box.At + 4;
        file.Write("free"u8);
        Zero(file, box.Body, box.End);
    }

    private static void Zero(Stream file, long from, long to)
    {
        var zeros = new byte[(int)Math.Min(81_920, Math.Max(0, to - from))];
        file.Position = from;
        for (var left = to - from; left > 0; left -= zeros.Length) file.Write(zeros, 0, (int)Math.Min(left, zeros.Length));
    }
}
