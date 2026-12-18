using System.Buffers.Binary;
using System.Net;
using System.Text;
using SkiaSharp;

namespace Gom.Tests;

/// <summary>
/// A moving picture is not written again, so what a camera or an editor put beside its frames (where, when, with what) has to be taken
/// out of it: from a chat attachment, a profile picture and a sticker alike.
/// </summary>
public class MovingPictureMetadataTests(AppFixture app) : IClassFixture<AppFixture>
{
    private const string Secret = "GPS 10.000,106.000 camera X";
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    /// <summary>A moving GIF with a comment, an XMP block and words after its end.</summary>
    private static byte[] TaggedGif()
    {
        var gif = AnimatedPictureTests.Gif(40, 30, 3);
        var text = Encoding.ASCII.GetBytes(Secret);
        const int blocks = 6 + 7 + 6;   // header, screen, two colours
        byte[] comment = [0x21, 0xFE, (byte)text.Length, .. text, 0];
        byte[] xmp = [0x21, 0xFF, 0x0B, .. "XMP DataXMP"u8, (byte)text.Length, .. text, 0];
        return [.. gif[..blocks], .. comment, .. xmp, .. gif[blocks..], .. text];
    }

    private static byte[] Chunk(string name, byte[] data)
    {
        var size = new byte[4];
        BinaryPrimitives.WriteInt32LittleEndian(size, data.Length);
        return [.. Encoding.ASCII.GetBytes(name), .. size, .. data, .. new byte[data.Length & 1]];
    }

    private static byte[] Three(int n) => [(byte)n, (byte)(n >> 8), (byte)(n >> 16)];

    /// <summary>A WebP of two frames with an EXIF chunk, an XMP chunk, a chunk of its own inside a frame and one outside.</summary>
    private static byte[] TaggedWebp()
    {
        const int width = 8, height = 6;
        var text = Encoding.ASCII.GetBytes(Secret);
        var frames = new List<byte>();
        foreach (var color in new[] { SKColors.Red, SKColors.Blue })
        {
            using var bitmap = new SKBitmap(width, height);
            bitmap.Erase(color);
            using var encoded = bitmap.PeekPixels().Encode(new SKWebpEncoderOptions(SKWebpEncoderCompression.Lossless, 100));
            var still = encoded!.ToArray();
            var at = 12;
            while (Encoding.ASCII.GetString(still, at, 4) != "VP8L") at += 8 + BinaryPrimitives.ReadInt32LittleEndian(still.AsSpan(at + 4)) + (BinaryPrimitives.ReadInt32LittleEndian(still.AsSpan(at + 4)) & 1);
            var image = Chunk("VP8L", still.AsSpan(at + 8, BinaryPrimitives.ReadInt32LittleEndian(still.AsSpan(at + 4))).ToArray());
            frames.AddRange(Chunk("ANMF", [.. Three(0), .. Three(0), .. Three(width - 1), .. Three(height - 1), .. Three(100), 0, .. image, .. Chunk("junk", text)]));
        }
        byte[] body = [.. "WEBP"u8, .. Chunk("VP8X", [0x1E, 0, 0, 0, .. Three(width - 1), .. Three(height - 1)]), .. Chunk("ANIM", [0, 0, 0, 0, 0, 0]),
            .. frames, .. Chunk("EXIF", text), .. Chunk("XMP ", text), .. Chunk("junk", text)];
        return Chunk("RIFF", body);
    }

    public static TheoryData<string> Kinds => ["gif", "webp"];
    private static byte[] Tagged(string kind) => kind == "gif" ? TaggedGif() : TaggedWebp();

    private static void AssertClean(byte[] kept, byte[] sent)
    {
        Assert.DoesNotContain(Secret, Encoding.Latin1.GetString(kept));
        using var before = SKCodec.Create(new MemoryStream(sent))!;
        using var after = SKCodec.Create(new MemoryStream(kept))!;
        Assert.Equal(before.FrameCount, after.FrameCount);
        Assert.Equal((before.Info.Width, before.Info.Height), (after.Info.Width, after.Info.Height));
        Assert.Equal(before.FrameInfo.Select(f => f.Duration), after.FrameInfo.Select(f => f.Duration));
    }

    private async Task<byte[]> Fetch(string path, string cookie)
    {
        using var r = await app.Call(HttpMethod.Get, path, cookie: cookie);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return await r.Content.ReadAsByteArrayAsync(Ct);
    }

    [Theory]
    [MemberData(nameof(Kinds))]
    [Trait("Requirement", "SEC-5")]
    [Trait("Requirement", "MED-8")]
    public async Task A_moving_picture_in_a_chat_is_kept_without_what_was_written_beside_its_frames(string kind)
    {
        var (a, ca) = await app.Member(); var (b, _) = await app.Member();
        await app.Befriend(a, b);
        var chat = await app.OpenChat(ca, b.GomId);
        var sent = Tagged(kind);
        using var r = await app.CallBytes(HttpMethod.Post, $"/api/conversations/{chat}/attachments?name=a.{kind}", sent, ca);
        Assert.Equal(HttpStatusCode.Created, r.StatusCode);
        var json = await AppFixture.Json(r);
        Assert.True(json.GetProperty("animated").GetBoolean());

        var kept = await Fetch($"/api/attachments/{json.GetProperty("id").GetGuid()}", ca);

        AssertClean(kept, sent);
        Assert.Equal(kept.Length, json.GetProperty("size").GetInt64());
    }

    [Theory]
    [MemberData(nameof(Kinds))]
    [Trait("Requirement", "SEC-5")]
    [Trait("Requirement", "MED-13")]
    public async Task A_moving_profile_picture_is_kept_without_it(string kind)
    {
        var (_, cookie) = await app.Member();
        var sent = Tagged(kind);
        using var r = await app.CallBytes(HttpMethod.Put, "/api/me/avatar", sent, cookie);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);

        AssertClean(await Fetch($"/api/avatars/{(await AppFixture.Json(r)).GetProperty("avatar").GetGuid()}/large", cookie), sent);
    }

    [Theory]
    [MemberData(nameof(Kinds))]
    [Trait("Requirement", "SEC-5")]
    public async Task A_moving_sticker_is_kept_without_it(string kind)
    {
        var (_, cookie) = await app.Member();
        using var made = await app.Call(HttpMethod.Post, "/api/sticker-packs", new { name = "Mèo" }, cookie);
        var pack = (await AppFixture.Json(made)).GetProperty("id").GetGuid();
        var sent = Tagged(kind);
        using var r = await app.CallBytes(HttpMethod.Post, $"/api/sticker-packs/{pack}/stickers", sent, cookie);
        Assert.True(r.IsSuccessStatusCode, $"{(int)r.StatusCode} {await r.Content.ReadAsStringAsync(Ct)}");
        var id = (await AppFixture.Json(r)).GetProperty("id").GetGuid();

        AssertClean(await Fetch($"/api/stickers/{id}", cookie), sent);
    }
}
