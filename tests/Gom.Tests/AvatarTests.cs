using System.Net;
using System.Text.Json;
using Gom.Web.Data;
using Gom.Web.Uploads;
using SkiaSharp;

namespace Gom.Tests;

/// <summary>Profile pictures: a square from the middle of a photo, seen only by those who may see who you are.</summary>
public class AvatarTests(AppFixture app) : IClassFixture<AppFixture>
{
    private static readonly HttpMethod Get = HttpMethod.Get, Put = HttpMethod.Put, Post = HttpMethod.Post, Delete = HttpMethod.Delete;

    private static byte[] Photo(int width = 600, int height = 400) => TestImages.Encode(TestImages.Busy(width, height), SKEncodedImageFormat.Jpeg);

    private async Task<Guid> SetAvatar(string cookie, byte[] bytes)
    {
        using var r = await app.CallBytes(Put, "/api/me/avatar", bytes, cookie, "image/jpeg");
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return (await AppFixture.Json(r)).GetProperty("avatar").GetGuid();
    }

    private async Task<HttpResponseMessage> Fetch(string cookie, Guid avatar) => await app.Call(Get, $"/api/avatars/{avatar}", cookie: cookie);

    [Fact]
    [Trait("Requirement", "MED-13")]
    public async Task A_photo_becomes_a_256_pixel_square_webp_that_can_be_kept_for_good_and_me_says_which()
    {
        var (_, ca) = await app.Member();
        var avatar = await SetAvatar(ca, Photo(600, 400));

        using var r = await Fetch(ca, avatar);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal("image/webp", r.Content.Headers.ContentType?.MediaType);
        Assert.Contains("immutable", r.Headers.CacheControl?.ToString());
        Assert.True(r.Headers.CacheControl?.Private);
        using var picture = SKBitmap.Decode(await r.Content.ReadAsByteArrayAsync(TestContext.Current.CancellationToken));
        Assert.Equal((256, 256), (picture.Width, picture.Height));

        using var me = await app.Call(Get, "/api/me", cookie: ca);
        Assert.Equal(avatar, (await AppFixture.Json(me)).GetProperty("avatar").GetGuid());
    }

    private async Task<SKBitmap> Picture(string cookie, string path)
    {
        using var r = await app.Call(Get, path, cookie: cookie);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal("image/webp", r.Content.Headers.ContentType?.MediaType);
        return SKBitmap.Decode(await r.Content.ReadAsByteArrayAsync(TestContext.Current.CancellationToken));
    }

    /// <summary>Red on the left half, green on the right.</summary>
    private static byte[] TwoHalves()
    {
        using var wide = new SKBitmap(800, 400);
        using (var canvas = new SKCanvas(wide)) { canvas.Clear(SKColors.Red); canvas.DrawRect(400, 0, 400, 400, new SKPaint { Color = SKColors.Lime }); }
        return TestImages.Encode(wide, SKEncodedImageFormat.Png);
    }

    [Fact]
    [Trait("Requirement", "MED-13")]
    public async Task A_larger_square_is_kept_beside_the_small_one()
    {
        var (_, ca) = await app.Member();
        var id = await SetAvatar(ca, Photo(900, 700));
        using var large = await Picture(ca, $"/api/avatars/{id}/large");
        Assert.Equal((700, 700), (large.Width, large.Height));
        using var small = await Picture(ca, $"/api/avatars/{id}");
        Assert.Equal((256, 256), (small.Width, small.Height));
    }

    [Fact]
    [Trait("Requirement", "MED-13")]
    public async Task A_square_cut_from_a_big_photo_keeps_the_pixels_the_photo_has()
    {
        var (_, ca) = await app.Member();
        // Long enough that a whole picture would be decoded at half size; its square is 270 pixels as sent.
        using var strip = new SKBitmap(3600, 270);
        strip.Erase(SKColors.Teal);
        var id = await SetAvatar(ca, TestImages.Encode(strip, SKEncodedImageFormat.Jpeg));
        using var large = await Picture(ca, $"/api/avatars/{id}/large");
        Assert.Equal((270, 270), (large.Width, large.Height));
    }

    [Fact]
    [Trait("Requirement", "MED-13")]
    public void The_large_square_is_at_most_1080_pixels()
    {
        var bytes = Photo(2000, 1500);
        var made = ImageProcessor.Avatar(bytes, ImageProcessor.Plan(bytes, new UploadOptions()).Plan!, 256, 82, null, AvatarEndpoints.LargeEdge);
        using var large = SKBitmap.Decode(made.Large!);
        Assert.Equal((1080, 1080), (large.Width, large.Height));
    }

    [Fact]
    [Trait("Requirement", "MED-13")]
    public async Task The_square_asked_for_is_the_one_kept()
    {
        var (_, ca) = await app.Member();
        // The right half of the picture: x from its middle, the whole height.
        using var r = await app.CallBytes(Put, "/api/me/avatar?x=0.5&y=0&size=1", TwoHalves(), ca, "image/png");
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        var id = (await AppFixture.Json(r)).GetProperty("avatar").GetGuid();
        using var large = await Picture(ca, $"/api/avatars/{id}/large");
        Assert.Equal((400, 400), (large.Width, large.Height));
        foreach (var x in new[] { 3, 200, 396 }) Assert.True(large.GetPixel(x, 200) is { Green: > 200, Red: < 60 }, $"{x} is {large.GetPixel(x, 200)}");
    }

    [Theory]
    [Trait("Requirement", "MED-13")]
    [InlineData("x=0.5&y=0")]                    // one missing
    [InlineData("x=-0.1&y=0&size=1")]
    [InlineData("x=0&y=1.5&size=1")]
    [InlineData("x=0&y=0&size=0")]
    [InlineData("x=0&y=0&size=1.01")]
    [InlineData("x=NaN&y=0&size=1")]
    [InlineData("x=a&y=0&size=1")]
    public async Task A_square_that_makes_no_sense_is_refused(string query)
    {
        var (_, ca) = await app.Member();
        using var r = await app.CallBytes(Put, "/api/me/avatar?" + query, Photo(), ca, "image/jpeg");
        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
        Assert.Equal("invalid_crop", (await AppFixture.Json(r)).GetProperty("error").GetString());
    }

    [Fact]
    // no requirement: a picture stored by an earlier release
    public async Task A_picture_from_before_the_large_ones_serves_its_small_one_for_both()
    {
        var (_, ca) = await app.Member();
        var id = await SetAvatar(ca, Photo());
        foreach (var file in Directory.EnumerateFiles(app.UploadsDir, id + ".l", SearchOption.AllDirectories)) File.Delete(file);
        using var large = await Picture(ca, $"/api/avatars/{id}/large");
        Assert.Equal((256, 256), (large.Width, large.Height));
    }

    [Fact]
    [Trait("Requirement", "MED-13")]
    public async Task Someone_who_may_not_see_the_picture_does_not_see_the_large_one()
    {
        var (_, ca) = await app.Member(); var (_, cs) = await app.Member();
        var id = await SetAvatar(ca, Photo());
        using var r = await app.Call(Get, $"/api/avatars/{id}/large", cookie: cs);
        Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "MED-13")]
    public async Task A_small_photo_is_not_made_bigger()
    {
        var (_, ca) = await app.Member();
        using var r = await Fetch(ca, await SetAvatar(ca, Photo(120, 90)));
        using var picture = SKBitmap.Decode(await r.Content.ReadAsByteArrayAsync(TestContext.Current.CancellationToken));
        Assert.Equal((90, 90), (picture.Width, picture.Height));
    }

    [Fact]
    [Trait("Requirement", "MED-13")]
    public async Task A_new_picture_replaces_the_old_one_whose_address_and_file_then_go()
    {
        var (_, ca) = await app.Member();
        var first = await SetAvatar(ca, Photo());
        var second = await SetAvatar(ca, Photo(500, 500));
        Assert.NotEqual(first, second);
        using (var old = await Fetch(ca, first)) Assert.Equal(HttpStatusCode.NotFound, old.StatusCode);
        using (var now = await Fetch(ca, second)) Assert.Equal(HttpStatusCode.OK, now.StatusCode);
        Assert.Empty(Directory.EnumerateFiles(app.UploadsDir, first + "*", SearchOption.AllDirectories));
    }

    [Fact]
    [Trait("Requirement", "MED-13")]
    public async Task Removing_it_goes_back_to_the_initials()
    {
        var (_, ca) = await app.Member();
        var avatar = await SetAvatar(ca, Photo());
        using (var off = await app.Call(Delete, "/api/me/avatar", cookie: ca)) Assert.Equal(HttpStatusCode.NoContent, off.StatusCode);
        using (var me = await app.Call(Get, "/api/me", cookie: ca)) Assert.Equal(JsonValueKind.Null, (await AppFixture.Json(me)).GetProperty("avatar").ValueKind);
        using (var gone = await Fetch(ca, avatar)) Assert.Equal(HttpStatusCode.NotFound, gone.StatusCode);
        Assert.Empty(Directory.EnumerateFiles(app.UploadsDir, avatar + "*", SearchOption.AllDirectories));
    }

    [Fact]
    [Trait("Requirement", "MED-13")]
    public async Task Friends_and_people_in_a_shared_group_see_it_and_a_stranger_does_not()
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member(); var (c, cc) = await app.Member(); var (_, cs) = await app.Member();
        await app.Befriend(a, b); await app.Befriend(b, c);
        using (var g = await app.Call(Post, "/api/conversations/group", new { title = "Nhà", members = new[] { c.GomId } }, cb)) Assert.Equal(HttpStatusCode.OK, g.StatusCode);
        var avatar = await SetAvatar(cb, Photo());

        using (var friend = await Fetch(ca, avatar)) Assert.Equal(HttpStatusCode.OK, friend.StatusCode);
        using (var grouped = await Fetch(cc, avatar)) Assert.Equal(HttpStatusCode.OK, grouped.StatusCode);
        using (var stranger = await Fetch(cs, avatar)) Assert.Equal(HttpStatusCode.NotFound, stranger.StatusCode);
        using (var unknown = await Fetch(cs, Guid.NewGuid())) Assert.Equal(HttpStatusCode.NotFound, unknown.StatusCode);
        using (var signedOut = await app.Call(Get, $"/api/avatars/{avatar}")) Assert.Equal(HttpStatusCode.Unauthorized, signedOut.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "FRD-12")]
    public async Task Someone_whose_friend_request_waits_for_my_answer_is_seen_by_me_and_not_the_other_way_round()
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member(); var (_, cs) = await app.Member();
        var asker = await SetAvatar(ca, Photo()); var asked = await SetAvatar(cb, Photo());
        using (var ask = await app.Call(Post, "/api/friends/requests", new { gomId = b.GomId }, ca)) Assert.Equal(HttpStatusCode.OK, ask.StatusCode);

        using (var seen = await Fetch(cb, asker)) Assert.Equal(HttpStatusCode.OK, seen.StatusCode);       // the one asked sees who asks
        using (var notYet = await Fetch(ca, asked)) Assert.Equal(HttpStatusCode.NotFound, notYet.StatusCode);   // the one who asked does not see back
        using (var stranger = await Fetch(cs, asker)) Assert.Equal(HttpStatusCode.NotFound, stranger.StatusCode);
        using (var incoming = await app.Call(Get, "/api/friends", cookie: cb))
            Assert.Equal(asker, (await AppFixture.Json(incoming)).GetProperty("incoming")[0].GetProperty("avatar").GetGuid());
        using (var outgoing = await app.Call(Get, "/api/friends", cookie: ca))
            Assert.False((await AppFixture.Json(outgoing)).GetProperty("outgoing")[0].TryGetProperty("avatar", out _));   // a picture the page could not load

        using (var declined = await app.Call(Delete, $"/api/friends/requests/{a.GomId}", cookie: cb)) Assert.Equal(HttpStatusCode.NoContent, declined.StatusCode);
        using (var gone = await Fetch(cb, asker)) Assert.Equal(HttpStatusCode.NotFound, gone.StatusCode);   // answered: no longer waiting
    }

    [Fact]
    [Trait("Requirement", "FRD-12")]
    public async Task A_request_from_someone_I_blocked_shows_me_nothing_of_them()
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member();
        var asker = await SetAvatar(ca, Photo());
        using (var block = await app.Call(Post, $"/api/blocks/{a.GomId}", cookie: cb)) Assert.Equal(HttpStatusCode.NoContent, block.StatusCode);
        using (var ask = await app.Call(Post, "/api/friends/requests", new { gomId = b.GomId }, ca)) Assert.Equal(HttpStatusCode.OK, ask.StatusCode);   // they see it as waiting

        using (var hidden = await Fetch(cb, asker)) Assert.Equal(HttpStatusCode.NotFound, hidden.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "MED-13")]
    public async Task The_lists_that_show_people_say_which_picture()
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member();
        await app.Befriend(a, b);
        var avatar = await SetAvatar(cb, Photo());
        var chat = await app.OpenChat(ca, b.GomId);
        using (var g = await app.Call(Post, "/api/conversations/group", new { title = "Nhà", members = new[] { b.GomId } }, ca))
        {
            var group = (await AppFixture.Json(g)).GetProperty("id").GetGuid();
            using var members = await app.Call(Get, $"/api/conversations/{group}/members", cookie: ca);
            Assert.Contains((await AppFixture.Json(members)).EnumerateArray(), m => m.GetProperty("id").GetGuid() == b.Id && m.GetProperty("avatar").GetGuid() == avatar);
        }
        using (var list = await app.Call(Get, "/api/conversations", cookie: ca))
            Assert.Contains((await AppFixture.Json(list)).EnumerateArray(), x => x.GetProperty("id").GetGuid() == chat && x.GetProperty("peer").GetProperty("avatar").GetGuid() == avatar);
        using (var friends = await app.Call(Get, "/api/friends", cookie: ca))
            Assert.Equal(avatar, (await AppFixture.Json(friends)).GetProperty("friends")[0].GetProperty("avatar").GetGuid());
        using (var card = await app.Call(Get, $"/api/people/{b.Id}", cookie: ca))
            Assert.Equal(avatar, (await AppFixture.Json(card)).GetProperty("avatar").GetGuid());
    }

    [Fact]
    [Trait("Requirement", "MED-13")]
    public async Task What_is_not_a_picture_or_is_too_big_is_refused_and_nothing_changes()
    {
        var (_, ca) = await app.Member();
        using (var text = await app.CallBytes(Put, "/api/me/avatar", "xin chào"u8.ToArray(), ca)) Assert.Equal(HttpStatusCode.UnprocessableEntity, text.StatusCode);
        using (var empty = await app.CallBytes(Put, "/api/me/avatar", [], ca)) Assert.Equal(HttpStatusCode.BadRequest, empty.StatusCode);
        using (var big = await app.CallBytes(Put, "/api/me/avatar", new byte[300_000], ca))
        {
            Assert.Equal(HttpStatusCode.RequestEntityTooLarge, big.StatusCode);
            Assert.Contains("picture_too_large", await big.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
        }
        using var me = await app.Call(Get, "/api/me", cookie: ca);
        Assert.Equal(JsonValueKind.Null, (await AppFixture.Json(me)).GetProperty("avatar").ValueKind);
    }

    [Fact]
    [Trait("Requirement", "MED-13")]
    public void The_square_is_taken_from_the_middle()
    {
        // Red sides, a green middle third: the middle square is all green.
        using var wide = new SKBitmap(300, 100);
        using (var canvas = new SKCanvas(wide)) { canvas.Clear(SKColors.Red); canvas.DrawRect(100, 0, 100, 100, new SKPaint { Color = SKColors.Lime }); }
        var bytes = TestImages.Encode(wide, SKEncodedImageFormat.Png);
        var plan = ImageProcessor.Plan(bytes, new UploadOptions()).Plan!;
        var made = ImageProcessor.Avatar(bytes, plan, 256, 90);
        using var square = SKBitmap.Decode(made.Bytes!);
        Assert.Equal((100, 100), (square.Width, square.Height));
        foreach (var (x, y) in new[] { (2, 2), (97, 2), (50, 50), (2, 97), (97, 97) })
        {
            var p = square.GetPixel(x, y);
            Assert.True(p.Green > 200 && p.Red < 60, $"({x},{y}) is {p}");
        }
    }
}
