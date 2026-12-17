using System.Net;
using Gom.Web.Uploads;
using SkiaSharp;

namespace Gom.Tests;

/// <summary>Cover pictures: a wide strip of a still photo, seen by those who may see who you are.</summary>
public class CoverTests(AppFixture app) : IClassFixture<AppFixture>
{
    private static readonly HttpMethod Get = HttpMethod.Get, Put = HttpMethod.Put, Delete = HttpMethod.Delete;
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static byte[] Photo(int width, int height) => TestImages.Encode(TestImages.Busy(width, height), SKEncodedImageFormat.Jpeg);

    private string PathOf(string name) => Path.Combine(app.UploadsDir, name[..2], name);

    private async Task<Guid> SetCover(string cookie, byte[] bytes, string query = "")
    {
        using var r = await app.CallBytes(Put, "/api/me/cover" + query, bytes, cookie, "image/jpeg");
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return (await AppFixture.Json(r)).GetProperty("cover").GetGuid();
    }

    private async Task<SKBitmap> Cover(string cookie, Guid id)
    {
        using var r = await app.Call(Get, $"/api/covers/{id}", cookie: cookie);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal("image/webp", r.Content.Headers.ContentType?.MediaType);
        Assert.Contains("immutable", r.Headers.CacheControl?.ToString());
        Assert.True(r.Headers.CacheControl?.Private);
        return SKBitmap.Decode(await r.Content.ReadAsByteArrayAsync(Ct));
    }

    private static async Task<string?> ErrorOf(HttpResponseMessage r) => (await AppFixture.Json(r)).GetProperty("error").GetString();

    [Theory]
    [Trait("Requirement", "MED-13")]
    [InlineData(2400, 1800, 1600, 600)]   // taller than a cover: the middle strip, made smaller
    [InlineData(4000, 600, 1600, 600)]    // wider: the middle of the width
    [InlineData(800, 600, 800, 300)]      // small: never made bigger
    public void A_photo_becomes_a_wide_strip_of_at_most_1600_by_600(int width, int height, int toWidth, int toHeight)
    {
        var bytes = Photo(width, height);   // with the real limits: the test server's are small
        Assert.Equal((toWidth, toHeight), Cut(bytes, null));
    }

    private static (int, int) Cut(byte[] bytes, CropArea? crop)
    {
        var plan = ImageProcessor.PlanPart(bytes, new UploadOptions(), (double)CoverEndpoints.Width / CoverEndpoints.Height, CoverEndpoints.Width, crop).Plan!;
        using var cover = SKBitmap.Decode(ImageProcessor.Cover(bytes, plan, CoverEndpoints.Width, CoverEndpoints.Height, 82, crop).Bytes!);
        return (cover.Width, cover.Height);
    }

    [Fact]
    [Trait("Requirement", "MED-13")]
    public void A_strip_zoomed_in_on_keeps_the_pixels_the_photo_has() =>
        Assert.Equal((1600, 600), Cut(Photo(4000, 3000), new CropArea(0, 0, 0.4)));

    [Fact]
    [Trait("Requirement", "MED-13")]
    public async Task A_cover_set_is_kept_and_served_as_a_webp_that_can_be_kept_for_good()
    {
        var (_, ca) = await app.Member();
        using var cover = await Cover(ca, await SetCover(ca, Photo(800, 600)));
        Assert.Equal((800, 300), (cover.Width, cover.Height));
    }

    /// <summary>Red on the top half, green on the bottom.</summary>
    private static byte[] TwoHalves()
    {
        using var tall = new SKBitmap(800, 800);
        using (var canvas = new SKCanvas(tall)) { canvas.Clear(SKColors.Red); canvas.DrawRect(0, 400, 800, 400, new SKPaint { Color = SKColors.Lime }); }
        return TestImages.Encode(tall, SKEncodedImageFormat.Png);
    }

    [Theory]
    [Trait("Requirement", "MED-13")]
    [InlineData("?x=0&y=0&size=1", 800, 300, true)]
    [InlineData("?x=0&y=0.625&size=1", 800, 300, false)]
    [InlineData("?x=0&y=0.75&size=0.5", 400, 150, false)]
    public async Task The_strip_asked_for_is_the_one_kept(string query, int width, int height, bool red)
    {
        var (_, ca) = await app.Member();
        using var cover = await Cover(ca, await SetCover(ca, TwoHalves(), query));
        Assert.Equal((width, height), (cover.Width, cover.Height));
        var middle = cover.GetPixel(cover.Width / 2, cover.Height / 2);
        Assert.Equal(red, middle.Red > middle.Green);
    }

    [Fact]
    [Trait("Requirement", "MED-13")]
    public async Task A_strip_that_is_not_one_is_refused()
    {
        var (_, ca) = await app.Member();
        using var r = await app.CallBytes(Put, "/api/me/cover?x=0&y=0", Photo(800, 600), ca, "image/jpeg");
        Assert.Equal("invalid_crop", await ErrorOf(r));
    }

    [Fact]
    [Trait("Requirement", "MED-13")]
    public async Task A_moving_picture_is_not_a_cover_and_a_still_gif_is()
    {
        var (_, ca) = await app.Member();
        using (var moving = await app.CallBytes(Put, "/api/me/cover", AnimatedPictureTests.Gif(40, 30, 3), ca, "image/gif"))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, moving.StatusCode);
            Assert.Equal("animated_cover", await ErrorOf(moving));
        }
        using var still = await Cover(ca, await SetCover(ca, AnimatedPictureTests.Gif(40, 30, 1)));
        Assert.Equal((40, 15), (still.Width, still.Height));
    }

    [Fact]
    [Trait("Requirement", "MED-13")]
    public async Task Something_that_is_no_picture_is_refused()
    {
        var (_, ca) = await app.Member();
        using var r = await app.CallBytes(Put, "/api/me/cover", [1, 2, 3, 4], ca, "image/jpeg");
        Assert.Equal("invalid_image", await ErrorOf(r));
    }

    [Fact]
    [Trait("Requirement", "FRD-12")]
    public async Task The_cover_of_someone_whose_request_waits_for_my_answer_is_seen_on_their_card()
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member();
        var id = await SetCover(ca, Photo(800, 600));
        using (var ask = await app.Call(HttpMethod.Post, "/api/friends/requests", new { gomId = b.GomId }, ca)) Assert.Equal(HttpStatusCode.OK, ask.StatusCode);

        using (var card = await app.Call(Get, $"/api/people/{a.Id}", cookie: cb)) Assert.Equal(id, (await AppFixture.Json(card)).GetProperty("cover").GetGuid());
        using (var seen = await Cover(cb, id)) Assert.Equal(800, seen.Width);   // the card names it, so it must be there to fetch
    }

    [Fact]
    [Trait("Requirement", "MED-13")]
    public async Task Me_and_the_card_say_which_and_only_those_who_may_see_the_person_may_fetch_it()
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member(); var (_, stranger) = await app.Member();
        await app.Befriend(a, b);
        var id = await SetCover(ca, Photo(800, 600));

        using (var me = await app.Call(Get, "/api/me", cookie: ca)) Assert.Equal(id, (await AppFixture.Json(me)).GetProperty("cover").GetGuid());
        using (var card = await app.Call(Get, $"/api/people/{a.Id}", cookie: cb)) Assert.Equal(id, (await AppFixture.Json(card)).GetProperty("cover").GetGuid());
        using (var friend = await Cover(cb, id)) Assert.Equal(800, friend.Width);
        using (var other = await app.Call(Get, $"/api/covers/{id}", cookie: stranger)) Assert.Equal(HttpStatusCode.NotFound, other.StatusCode);
        using (var nobody = await app.Call(Get, $"/api/covers/{id}")) Assert.Equal(HttpStatusCode.Unauthorized, nobody.StatusCode);
        // A cover is not a profile picture: it has no address among them.
        using var asAvatar = await app.Call(Get, $"/api/avatars/{id}", cookie: ca);
        Assert.Equal(HttpStatusCode.NotFound, asAvatar.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "MED-13")]
    public async Task A_new_cover_replaces_the_old_ones_file_and_removing_it_leaves_none()
    {
        var (_, ca) = await app.Member();
        var first = await SetCover(ca, Photo(800, 600));
        Assert.True(File.Exists(PathOf(first + ".c")));
        var second = await SetCover(ca, Photo(800, 600));
        Assert.False(File.Exists(PathOf(first + ".c")));
        Assert.True(File.Exists(PathOf(second + ".c")));
        using (var gone = await app.Call(Get, $"/api/covers/{first}", cookie: ca)) Assert.Equal(HttpStatusCode.NotFound, gone.StatusCode);

        using (var removed = await app.Call(Delete, "/api/me/cover", cookie: ca)) Assert.Equal(HttpStatusCode.NoContent, removed.StatusCode);
        Assert.False(File.Exists(PathOf(second + ".c")));
        using var me = await app.Call(Get, "/api/me", cookie: ca);
        Assert.Equal(System.Text.Json.JsonValueKind.Null, (await AppFixture.Json(me)).GetProperty("cover").ValueKind);
    }

    [Fact]
    [Trait("Requirement", "SEC-2")]
    public async Task Another_sites_page_cannot_change_it()
    {
        var (_, ca) = await app.Member();
        using var r = await app.Call(Delete, "/api/me/cover", cookie: ca, origin: "https://evil.example");
        Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
    }
}
