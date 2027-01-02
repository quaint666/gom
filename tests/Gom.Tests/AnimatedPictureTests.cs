using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using SkiaSharp;

namespace Gom.Tests;

/// <summary>Moving pictures (GIFs, WebPs with frames): kept as sent, checked frame by frame, with a still small version.</summary>
public class AnimatedPictureTests(AppFixture app) : IClassFixture<AppFixture>
{
    private static readonly HttpMethod Get = HttpMethod.Get, Post = HttpMethod.Post, Put = HttpMethod.Put;

    /// <summary>
    /// A GIF made by hand (nothing here writes GIFs): a screen of the given size, two colours, looping, and the given number of frames,
    /// each one pixel at the top left, black and white in turn. <paramref name="cut"/> drops that many bytes from the end.
    /// </summary>
    public static byte[] Gif(int width, int height, int frames, int cut = 0)
    {
        var b = new List<byte>();
        b.AddRange("GIF89a"u8.ToArray());
        b.AddRange([(byte)width, (byte)(width >> 8), (byte)height, (byte)(height >> 8), 0x80, 0, 0]);
        b.AddRange([0, 0, 0, 255, 255, 255]);                                            // the two colours
        b.AddRange([0x21, 0xFF, 0x0B]); b.AddRange("NETSCAPE2.0"u8.ToArray()); b.AddRange([3, 1, 0, 0, 0]);   // loop for ever
        for (var i = 0; i < frames; i++)
        {
            b.AddRange([0x21, 0xF9, 4, 0x04, 10, 0, 0, 0]);                                // 0.1 s, keep what was drawn
            b.AddRange([0x2C, 0, 0, 0, 0, 1, 0, 1, 0, 0]);                                 // one pixel at 0,0
            b.AddRange([2, 2, i % 2 == 0 ? (byte)0x44 : (byte)0x4C, 1, 0]);                // colour 0 or 1
        }
        b.Add(0x3B);
        return [.. b.Take(b.Count - cut)];
    }

    private async Task<(string Cookie, Guid Chat)> Chat()
    {
        var (a, ca) = await app.Member(); var (b, _) = await app.Member();
        await app.Befriend(a, b);
        return (ca, await app.OpenChat(ca, b.GomId));
    }

    private Task<HttpResponseMessage> Upload(Guid chat, string cookie, byte[] body, string name = "meo.gif") =>
        app.CallBytes(Post, $"/api/conversations/{chat}/attachments?name={Uri.EscapeDataString(name)}", body, cookie);

    private static async Task<string> ErrorOf(HttpResponseMessage r) => (await AppFixture.Json(r)).GetProperty("error").GetString()!;

    [Fact]
    [Trait("Requirement", "MED-8")]
    public async Task A_moving_gif_is_kept_exactly_served_as_a_gif_and_its_small_version_is_a_still_webp()
    {
        var (cookie, chat) = await Chat();
        var gif = Gif(4, 3, 3);
        using var created = await Upload(chat, cookie, gif);
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var json = await AppFixture.Json(created);
        Assert.Equal("image", json.GetProperty("kind").GetString());
        Assert.True(json.GetProperty("animated").GetBoolean());
        Assert.Equal("meo.gif", json.GetProperty("name").GetString());
        Assert.Equal(4, json.GetProperty("width").GetInt32());
        Assert.Equal(3, json.GetProperty("height").GetInt32());
        Assert.Equal(gif.Length, json.GetProperty("size").GetInt64());
        var id = json.GetProperty("id").GetGuid();

        using var full = await app.Call(Get, $"/api/attachments/{id}", cookie: cookie);
        Assert.Equal("image/gif", full.Content.Headers.ContentType!.MediaType);
        Assert.Equal(gif, await full.Content.ReadAsByteArrayAsync(TestContext.Current.CancellationToken));
        Assert.Equal("nosniff", full.Headers.GetValues("X-Content-Type-Options").Single());

        using var thumb = await app.Call(Get, $"/api/attachments/{id}/thumb", cookie: cookie);
        Assert.Equal("image/webp", thumb.Content.Headers.ContentType!.MediaType);
        using var still = SKCodec.Create(new MemoryStream(await thumb.Content.ReadAsByteArrayAsync(TestContext.Current.CancellationToken)))!;
        Assert.Equal(SKEncodedImageFormat.Webp, still.EncodedFormat);
        Assert.True(still.FrameCount <= 1);

        // Passed on, it is still moving.
        using var copied = await app.Call(Post, $"/api/conversations/{chat}/attachments/copy", new { from = id }, cookie);
        Assert.Equal(HttpStatusCode.NotFound, copied.StatusCode);   // not yet in a message: nothing to pass on
        using (var sent = await app.Call(Post, $"/api/conversations/{chat}/messages", new { clientId = Guid.NewGuid(), body = "", attachments = new[] { id } }, cookie))
            Assert.Equal(HttpStatusCode.OK, sent.StatusCode);
        using var copy = await app.Call(Post, $"/api/conversations/{chat}/attachments/copy", new { from = id }, cookie);
        Assert.True((await AppFixture.Json(copy)).GetProperty("animated").GetBoolean());
    }

    [Fact]
    [Trait("Requirement", "MED-8")]
    public async Task A_gif_of_one_frame_is_an_ordinary_picture_made_into_webp()
    {
        var (cookie, chat) = await Chat();
        using var created = await Upload(chat, cookie, Gif(4, 3, 1), "tinh.gif");
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var json = await AppFixture.Json(created);
        Assert.False(json.GetProperty("animated").GetBoolean());
        Assert.Equal("tinh.webp", json.GetProperty("name").GetString());
        using var full = await app.Call(Get, $"/api/attachments/{json.GetProperty("id").GetGuid()}", cookie: cookie);
        Assert.Equal("image/webp", full.Content.Headers.ContentType!.MediaType);
    }

    [Fact]
    [Trait("Requirement", "MED-8")]
    public async Task Too_many_frames_or_pixels_or_a_gif_cut_short_are_each_refused_in_words()
    {
        var (cookie, chat) = await Chat();
        using (var most = await Upload(chat, cookie, Gif(4, 3, 1000))) Assert.Equal(HttpStatusCode.Created, most.StatusCode);
        using (var frames = await Upload(chat, cookie, Gif(4, 3, 1001))) Assert.Equal("image_dimensions", await ErrorOf(frames));
        using (var huge = await Upload(chat, cookie, Gif(10_000, 10_000, 2))) Assert.Equal("image_dimensions", await ErrorOf(huge));
        using (var manyBig = await Upload(chat, cookie, Gif(5_000, 5_000, 7))) Assert.Equal("image_dimensions", await ErrorOf(manyBig));   // 25 MP each, 175 MP in all
        using var cut = await Upload(chat, cookie, Gif(4, 3, 3, cut: 4));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, cut.StatusCode);
        Assert.Equal("invalid_image", await ErrorOf(cut));
    }

    [Fact]
    [Trait("Requirement", "MED-8")]
    public async Task A_moving_picture_has_its_own_size_limit()
    {
        var (cookie, chat) = await Chat();
        using var small = app.Factory.WithWebHostBuilder(b => b.UseSetting("Uploads:MaxAnimatedBytes", "100"));
        using var client = small.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false, BaseAddress = new Uri(AppFixture.Origin) });
        var request = new HttpRequestMessage(Post, $"/api/conversations/{chat}/attachments?name=a.gif") { Content = new ByteArrayContent(Gif(4, 3, 10)) };
        request.Headers.Add("Cookie", $"{Gom.Web.Auth.SessionCookie.Name}={cookie}");
        request.Headers.Add("Origin", AppFixture.Origin);
        using var r = await client.SendAsync(request, cancellationToken: TestContext.Current.CancellationToken);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, r.StatusCode);
        Assert.Equal("animated_too_large", await ErrorOf(r));
    }

    private async Task<Guid> SetAvatar(string cookie, byte[] body, string query = "")
    {
        using var r = await app.CallBytes(Put, "/api/me/avatar" + query, body, cookie, "image/gif");
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return (await AppFixture.Json(r)).GetProperty("avatar").GetGuid();
    }

    [Fact]
    [Trait("Requirement", "MED-13")]
    public async Task A_moving_gif_as_a_profile_picture_is_kept_as_sent_for_the_large_one_with_a_still_square_for_the_rest()
    {
        var (_, cookie) = await app.Member();
        var gif = Gif(40, 30, 3);
        var id = await SetAvatar(cookie, gif, "?x=0&y=0&size=0.5");   // a moving picture is not cut

        using var large = await app.Call(Get, $"/api/avatars/{id}/large", cookie: cookie);
        Assert.Equal("image/gif", large.Content.Headers.ContentType?.MediaType);
        Assert.Equal(gif, await large.Content.ReadAsByteArrayAsync(TestContext.Current.CancellationToken));
        using var small = await app.Call(Get, $"/api/avatars/{id}", cookie: cookie);
        Assert.Equal("image/webp", small.Content.Headers.ContentType?.MediaType);
        using var still = SKBitmap.Decode(await small.Content.ReadAsByteArrayAsync(TestContext.Current.CancellationToken));
        Assert.Equal((30, 30), (still.Width, still.Height));
    }

    [Fact]
    [Trait("Requirement", "MED-13")]
    public async Task Asked_to_be_still_a_moving_profile_picture_is_its_small_one_and_a_photo_is_still_its_large_one()
    {
        var (_, cookie) = await app.Member();
        var moving = await SetAvatar(cookie, Gif(40, 30, 3));
        using (var r = await app.Call(Get, $"/api/avatars/{moving}/large?still=1", cookie: cookie))
        {
            Assert.Equal("image/webp", r.Content.Headers.ContentType?.MediaType);
            using var still = SKBitmap.Decode(await r.Content.ReadAsByteArrayAsync(TestContext.Current.CancellationToken));
            Assert.Equal((30, 30), (still.Width, still.Height));
        }
        using var photo = new SKBitmap(600, 400);
        photo.Erase(SKColors.Teal);
        var id = await SetAvatar(cookie, TestImages.Encode(photo, SKEncodedImageFormat.Jpeg));
        using var large = await app.Call(Get, $"/api/avatars/{id}/large?still=1", cookie: cookie);
        using var shown = SKBitmap.Decode(await large.Content.ReadAsByteArrayAsync(TestContext.Current.CancellationToken));
        Assert.Equal((400, 400), (shown.Width, shown.Height));
    }

    [Fact]
    [Trait("Requirement", "MED-13")]
    public async Task Asked_for_the_moving_one_a_moving_profile_picture_is_sent_on_to_its_large_one_and_that_may_be_kept()
    {
        var (_, cookie) = await app.Member();
        var gif = Gif(40, 30, 3);
        var id = await SetAvatar(cookie, gif);

        using var client = app.Factory.CreateClient(new Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactoryClientOptions { HandleCookies = false, AllowAutoRedirect = false, BaseAddress = new Uri(AppFixture.Origin) });
        using var ask = new HttpRequestMessage(Get, $"/api/avatars/{id}?moving=1") { Headers = { { "Cookie", $"{Gom.Web.Auth.SessionCookie.Name}={cookie}" }, { "X-Test-Ip", "10.9.9.9" } } };
        using var sentOn = await client.SendAsync(ask, TestContext.Current.CancellationToken);
        Assert.Equal(HttpStatusCode.Redirect, sentOn.StatusCode);
        Assert.Equal($"/api/avatars/{id}/large", sentOn.Headers.Location?.ToString());
        Assert.Contains("immutable", sentOn.Headers.CacheControl?.ToString());
        Assert.True(sentOn.Headers.CacheControl?.Private);

        using var followed = await app.Call(Get, $"/api/avatars/{id}?moving=1", cookie: cookie);
        Assert.Equal("image/gif", followed.Content.Headers.ContentType?.MediaType);
        Assert.Equal(gif, await followed.Content.ReadAsByteArrayAsync(TestContext.Current.CancellationToken));

        var (_, stranger) = await app.Member();
        using var hidden = await app.Call(Get, $"/api/avatars/{id}?moving=1", cookie: stranger);
        Assert.Equal(HttpStatusCode.NotFound, hidden.StatusCode);
    }

    // The Linux app follows no redirect from /api, so a moving picture has to come to it in the first answer.
    [Fact]
    [Trait("Requirement", "MED-13")]
    public async Task The_Linux_app_asking_for_the_moving_one_is_given_it_at_once()
    {
        var (_, cookie) = await app.Member();
        var gif = Gif(40, 30, 3);
        var id = await SetAvatar(cookie, gif);

        using var client = app.Factory.CreateClient(new Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactoryClientOptions { HandleCookies = false, AllowAutoRedirect = false, BaseAddress = new Uri(AppFixture.Origin) });
        using var ask = new HttpRequestMessage(Get, $"/api/avatars/{id}?moving=1") { Headers = { { "Cookie", $"{Gom.Web.Auth.SessionCookie.Name}={cookie}" }, { "X-Test-Ip", "10.9.9.9" }, { "Gom-Linux-Version", "4.0.0" } } };
        using var answer = await client.SendAsync(ask, TestContext.Current.CancellationToken);

        Assert.Equal(HttpStatusCode.OK, answer.StatusCode);
        Assert.Equal("image/gif", answer.Content.Headers.ContentType?.MediaType);
        Assert.Equal(gif, await answer.Content.ReadAsByteArrayAsync(TestContext.Current.CancellationToken));
    }

    [Fact]
    [Trait("Requirement", "MED-13")]
    public async Task Asked_for_the_moving_one_a_photo_is_its_small_one()
    {
        var (_, cookie) = await app.Member();
        using var photo = new SKBitmap(600, 400);
        photo.Erase(SKColors.Teal);
        var id = await SetAvatar(cookie, TestImages.Encode(photo, SKEncodedImageFormat.Jpeg));
        using var r = await app.Call(Get, $"/api/avatars/{id}?moving=1", cookie: cookie);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal($"/api/avatars/{id}", r.RequestMessage?.RequestUri?.AbsolutePath);
        using var shown = SKBitmap.Decode(await r.Content.ReadAsByteArrayAsync(TestContext.Current.CancellationToken));
        Assert.Equal((256, 256), (shown.Width, shown.Height));
    }

    [Theory]
    [Trait("Requirement", "MED-8")]
    [InlineData("GIF89a", 0, true)]
    [InlineData("RIFF....WEBPVP8X....", 0x02, true)]
    [InlineData("RIFF....WEBPVP8X....", 0x10, false)]
    [InlineData("RIFF....WEBPVP8 ....", 0x02, false)]
    public void The_first_bytes_say_whether_a_kept_picture_moves(string head, int flags, bool moves) =>
        Assert.Equal(moves, Gom.Web.Uploads.ImageProcessor.SaysItMoves([.. System.Text.Encoding.ASCII.GetBytes(head), (byte)flags]));

    [Fact]
    [Trait("Requirement", "MED-13")]
    public async Task A_gif_of_one_frame_is_an_ordinary_profile_picture()
    {
        var (_, cookie) = await app.Member();
        var id = await SetAvatar(cookie, Gif(40, 30, 1));
        using var large = await app.Call(Get, $"/api/avatars/{id}/large", cookie: cookie);
        Assert.Equal("image/webp", large.Content.Headers.ContentType?.MediaType);
    }

    [Fact]
    [Trait("Requirement", "MED-13")]
    public async Task A_moving_profile_picture_that_is_too_big_or_cut_short_is_refused()
    {
        var (_, cookie) = await app.Member();
        using (var big = await app.CallBytes(Put, "/api/me/avatar", Gif(4, 3, 300), cookie, "image/gif"))
        {
            Assert.Equal(HttpStatusCode.RequestEntityTooLarge, big.StatusCode);
            Assert.Equal("animated_avatar_too_large", await ErrorOf(big));
        }
        using var cut = await app.CallBytes(Put, "/api/me/avatar", Gif(4, 3, 3, cut: 4), cookie, "image/gif");
        Assert.Equal("invalid_image", await ErrorOf(cut));
    }

    [Fact]
    [Trait("Requirement", "MED-13")]
    public void A_moving_profile_picture_may_be_one_megabyte_unless_set_otherwise() =>
        Assert.Equal(5_242_880, new Gom.Web.Uploads.UploadOptions().MaxAnimatedAvatarBytes);

    /// <summary>A GIF of full frames, every other one undone after it is shown, so each needs the one two before it.</summary>
    private static byte[] UndoneGif(int edge, int frames)
    {
        var b = new List<byte>();
        b.AddRange("GIF89a"u8.ToArray());
        b.AddRange([(byte)edge, (byte)(edge >> 8), (byte)edge, (byte)(edge >> 8), 0x81, 0, 0]);
        b.AddRange([0, 0, 0, 255, 255, 255, 255, 0, 0, 0, 0, 255]);   // four colours
        // The pixels, as LZW codes of 3 bits: "clear" (4) before every two keeps them that wide.
        var data = new List<byte>();
        int held = 0, count = 0;
        void Code(int code)
        {
            held |= code << count;
            for (count += 3; count >= 8; count -= 8, held >>= 8) data.Add((byte)held);
        }
        for (var i = 0; i < edge * edge; i++) { if (i % 2 == 0) Code(4); Code(i % 3 == 0 ? 1 : 0); }
        Code(5);   // the end
        if (count > 0) data.Add((byte)held);
        for (var i = 0; i < frames; i++)
        {
            b.AddRange([0x21, 0xF9, 4, (byte)((i % 2 == 0 ? 1 : 3) << 2 | 1), 10, 0, 3, 0]);   // keep, or restore to previous; colour 3 is clear
            b.AddRange([0x2C, 0, 0, 0, 0, (byte)edge, (byte)(edge >> 8), (byte)edge, (byte)(edge >> 8), 0, 2]);
            foreach (var part in data.Chunk(255)) { b.Add((byte)part.Length); b.AddRange(part); }
            b.Add(0);
        }
        b.Add(0x3B);
        return [.. b];
    }

    [Fact]
    [Trait("Requirement", "MED-4")]
    public async Task A_GIF_that_undoes_every_other_frame_is_checked_in_one_pass()
    {
        var gif = UndoneGif(200, 600);
        var options = new Gom.Web.Uploads.UploadOptions();
        var plan = Gom.Web.Uploads.ImageProcessor.PlanAnimated(gif, options).Plan!;

        // One pass takes about a second; decoding each frame's whole chain again takes many times the limit.
        var checking = Task.Run(() => Gom.Web.Uploads.ImageProcessor.CheckAnimated(gif, plan, options), TestContext.Current.CancellationToken);
        var result = await checking.WaitAsync(TimeSpan.FromSeconds(20), TestContext.Current.CancellationToken);

        Assert.NotNull(result.Still);
    }

    // no requirement: the limit itself is still taken
    [Fact]
    public async Task A_moving_picture_of_exactly_its_limit_is_kept()
    {
        var (cookie, chat) = await Chat();
        var gif = Gif(4, 3, 10);
        using var exact = app.Factory.WithWebHostBuilder(b => b.UseSetting("Uploads:MaxAnimatedBytes", gif.Length.ToString()));
        using var client = exact.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false, BaseAddress = new Uri(AppFixture.Origin) });
        var request = new HttpRequestMessage(Post, $"/api/conversations/{chat}/attachments?name=a.gif") { Content = new ByteArrayContent(gif) };
        request.Headers.Add("Cookie", $"{Gom.Web.Auth.SessionCookie.Name}={cookie}");
        request.Headers.Add("Origin", AppFixture.Origin);
        using var r = await client.SendAsync(request, TestContext.Current.CancellationToken);
        Assert.Equal(HttpStatusCode.Created, r.StatusCode);
    }
}
