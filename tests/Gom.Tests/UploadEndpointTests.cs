using System.Net;
using System.Net.Http.Json;
using Gom.Web.Data;
using Gom.Web.Uploads;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SkiaSharp;

namespace Gom.Tests;

/// <summary>Uploading pictures and files to a conversation, and fetching them.</summary>
public class UploadEndpointTests(AppFixture app) : IClassFixture<AppFixture>
{
    private static readonly HttpMethod Get = HttpMethod.Get, Post = HttpMethod.Post;

    private sealed record Pair(User A, string CA, User B, string CB, Guid Chat);

    private async Task<Pair> NewPair()
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member();
        await app.Befriend(a, b);
        return new Pair(a, ca, b, cb, await app.OpenChat(ca, b.GomId));
    }

    private Task<HttpResponseMessage> Upload(Guid chat, string cookie, byte[] body, string name = "x", long? declared = null) =>
        app.CallBytes(Post, $"/api/conversations/{chat}/attachments?name={Uri.EscapeDataString(name)}", body, cookie, declaredLength: declared);

    private async Task<Guid> Uploaded(Guid chat, string cookie, byte[] body, string name = "x")
    {
        using var r = await Upload(chat, cookie, body, name);
        Assert.Equal(HttpStatusCode.Created, r.StatusCode);
        return (await AppFixture.Json(r)).GetProperty("id").GetGuid();
    }

    private static async Task<string> ErrorOf(HttpResponseMessage r) => (await AppFixture.Json(r)).GetProperty("error").GetString()!;

    [Fact]
    [Trait("Requirement", "MED-2")]
    public async Task A_member_uploads_a_photo_and_gets_a_smaller_webp_and_a_small_version_back()
    {
        var p = await NewPair();
        var photo = TestImages.WithExif(TestImages.Jpeg(1000, 700), 1);
        using var created = await Upload(p.Chat, p.CA, photo, "Ảnh nghỉ hè.JPG");
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var json = await AppFixture.Json(created);
        Assert.Equal("image", json.GetProperty("kind").GetString());
        Assert.Equal("Ảnh nghỉ hè.webp", json.GetProperty("name").GetString());
        Assert.InRange(json.GetProperty("width").GetInt32(), 1, 1600);
        var id = json.GetProperty("id").GetGuid();

        using var full = await app.Call(Get, $"/api/attachments/{id}", cookie: p.CA);
        Assert.Equal(HttpStatusCode.OK, full.StatusCode);
        Assert.Equal("image/webp", full.Content.Headers.ContentType!.MediaType);
        var bytes = await full.Content.ReadAsByteArrayAsync(TestContext.Current.CancellationToken);
        Assert.Equal(SKEncodedImageFormat.Webp, SKCodec.Create(new MemoryStream(bytes))!.EncodedFormat);
        Assert.True(bytes.Length < photo.Length);
        Assert.Equal(bytes.Length, json.GetProperty("size").GetInt64());

        using var thumb = await app.Call(Get, $"/api/attachments/{id}/thumb", cookie: p.CA);
        Assert.Equal(HttpStatusCode.OK, thumb.StatusCode);
        Assert.Equal("image/webp", thumb.Content.Headers.ContentType!.MediaType);
    }

    [Fact]
    [Trait("Requirement", "SEC-5")]
    public async Task What_is_served_has_no_location_in_it_and_is_marked_private_and_not_to_be_sniffed()
    {
        var p = await NewPair();
        var id = await Uploaded(p.Chat, p.CA, TestImages.WithExif(TestImages.Jpeg(300, 200), 1));
        foreach (var path in new[] { $"/api/attachments/{id}", $"/api/attachments/{id}/thumb" })
        {
            using var r = await app.Call(Get, path, cookie: p.CA);
            var bytes = await r.Content.ReadAsByteArrayAsync(TestContext.Current.CancellationToken);
            Assert.False(TestImages.Contains(bytes, TestImages.GpsMarker));
            Assert.False(TestImages.Contains(bytes, "Exif"));
            Assert.True(r.Headers.CacheControl!.Private);
            Assert.Equal(TimeSpan.FromDays(1), r.Headers.CacheControl.MaxAge);
            Assert.Equal("nosniff", r.Headers.GetValues("X-Content-Type-Options").Single());
        }
    }

    [Fact]
    [Trait("Requirement", "MED-3")]
    [Trait("Requirement", "SEC-5")]
    public async Task A_file_is_kept_exactly_and_is_only_ever_a_download_whatever_it_is_called()
    {
        var p = await NewPair();
        var bytes = "<html><script>alert(1)</script></html>"u8.ToArray();
        using var created = await Upload(p.Chat, p.CA, bytes, "trang.html");
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var json = await AppFixture.Json(created);
        Assert.Equal("file", json.GetProperty("kind").GetString());
        Assert.Equal("trang.html", json.GetProperty("name").GetString());
        var id = json.GetProperty("id").GetGuid();

        using var got = await app.Call(Get, $"/api/attachments/{id}", cookie: p.CA);
        Assert.Equal(bytes, await got.Content.ReadAsByteArrayAsync(TestContext.Current.CancellationToken));
        Assert.Equal("application/octet-stream", got.Content.Headers.ContentType!.MediaType);
        Assert.Equal("attachment", got.Content.Headers.ContentDisposition!.DispositionType);
        Assert.Contains("trang.html", got.Content.Headers.ContentDisposition.FileNameStar ?? got.Content.Headers.ContentDisposition.FileName);
        Assert.Equal("nosniff", got.Headers.GetValues("X-Content-Type-Options").Single());
        Assert.Equal("no-store", got.Headers.CacheControl!.ToString());   // a file is not kept by the browser
    }

    [Fact]
    // no requirement: answering the browser's cache check on a picture
    public async Task A_picture_can_be_asked_for_again_cheaply_with_its_tag()
    {
        var p = await NewPair();
        var id = await Uploaded(p.Chat, p.CA, TestImages.Png(60, 60));
        using var first = await app.Call(Get, $"/api/attachments/{id}", cookie: p.CA);
        var tag = first.Headers.ETag!.ToString();
        using var client = app.Client();
        var again = new HttpRequestMessage(Get, $"/api/attachments/{id}");
        again.Headers.Add("Cookie", $"{Gom.Web.Auth.SessionCookie.Name}={p.CA}");
        again.Headers.TryAddWithoutValidation("If-None-Match", tag);
        using var second = await client.SendAsync(again, cancellationToken: TestContext.Current.CancellationToken);
        Assert.Equal(HttpStatusCode.NotModified, second.StatusCode);
        // The small version is a different thing with a different tag.
        using var thumb = await app.Call(Get, $"/api/attachments/{id}/thumb", cookie: p.CA);
        Assert.NotEqual(tag, thumb.Headers.ETag!.ToString());
    }

    [Fact]
    [Trait("Requirement", "MED-3")]
    public async Task A_file_with_an_odd_name_is_saved_under_a_clean_one()
    {
        var p = await NewPair();
        using var created = await Upload(p.Chat, p.CA, new byte[] { 1, 2, 3 }, "C:\\Users\\x\\photo\u202Egpj.exe");
        Assert.Equal("photogpj.exe", (await AppFixture.Json(created)).GetProperty("name").GetString());
    }

    [Fact]
    [Trait("Requirement", "MED-6")]
    public async Task A_stranger_can_neither_upload_to_a_conversation_nor_fetch_from_it_and_is_told_nothing()
    {
        var p = await NewPair();
        var (_, stranger) = await app.Member();
        var id = await Uploaded(p.Chat, p.CA, TestImages.Png(50, 50));
        using var up = await Upload(p.Chat, stranger, new byte[] { 1 });
        Assert.Equal(HttpStatusCode.NotFound, up.StatusCode);
        using var get = await app.Call(Get, $"/api/attachments/{id}", cookie: stranger);
        using var gone = await app.Call(Get, $"/api/attachments/{Guid.NewGuid()}", cookie: p.CA);
        Assert.Equal(HttpStatusCode.NotFound, get.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, gone.StatusCode);   // the same answer as for one that does not exist
    }

    [Fact]
    [Trait("Requirement", "MED-6")]
    public async Task Until_it_is_in_a_message_only_the_uploader_sees_it()
    {
        var p = await NewPair();
        var id = await Uploaded(p.Chat, p.CA, TestImages.Png(50, 50));
        using var other = await app.Call(Get, $"/api/attachments/{id}", cookie: p.CB);
        using var mine = await app.Call(Get, $"/api/attachments/{id}", cookie: p.CA);
        Assert.Equal(HttpStatusCode.NotFound, other.StatusCode);
        Assert.Equal(HttpStatusCode.OK, mine.StatusCode);
    }

    /// <summary>What putting it in a message will do (that step is built next): marks the upload as part of the message.</summary>
    /// <summary>A file whose first bytes say what sound it is, whatever its name.</summary>
    [Theory]
    [Trait("Requirement", "MED-10")]
    [Trait("Requirement", "SEC-5")]
    [InlineData("4944330300000000000000000000", "audio/mpeg")]   // ID3 tags, then an MP3
    [InlineData("FFFB904400000000000000000000", "audio/mpeg")]   // an MPEG audio frame, no tags
    [InlineData("FFF1508000000000000000000000", "audio/aac")]
    [InlineData("4F67675300020000000000000000", "audio/ogg")]
    [InlineData("664C614300000022000000000000", "audio/flac")]
    [InlineData("524946462400000057415645666D", "audio/wav")]
    public async Task Sound_plays_in_the_page_when_asked_with_its_own_type_and_is_still_a_download_otherwise(string head, string type)
    {
        var p = await NewPair();
        var bytes = Convert.FromHexString(head).Concat(new byte[4000]).ToArray();
        using var created = await Upload(p.Chat, p.CA, bytes, "bai-hat.txt");   // the name says nothing; the bytes do
        var json = await AppFixture.Json(created);
        Assert.Equal("file", json.GetProperty("kind").GetString());
        Assert.True(json.GetProperty("audio").GetBoolean());
        var id = json.GetProperty("id").GetGuid();

        using var played = await app.Call(Get, $"/api/attachments/{id}?play=true", cookie: p.CA);
        Assert.Equal(type, played.Content.Headers.ContentType!.MediaType);
        Assert.Null(played.Content.Headers.ContentDisposition);   // played, not saved
        Assert.Equal("bytes", played.Headers.AcceptRanges.Single());   // the page can skip about
        Assert.Equal("nosniff", played.Headers.GetValues("X-Content-Type-Options").Single());
        Assert.Equal(bytes, await played.Content.ReadAsByteArrayAsync(TestContext.Current.CancellationToken));

        using var saved = await app.Call(Get, $"/api/attachments/{id}", cookie: p.CA);
        Assert.Equal("application/octet-stream", saved.Content.Headers.ContentType!.MediaType);
        Assert.Equal("attachment", saved.Content.Headers.ContentDisposition!.DispositionType);
    }

    [Fact]
    [Trait("Requirement", "MED-10")]
    public async Task A_file_named_like_sound_but_not_sound_never_plays()
    {
        var p = await NewPair();
        var bytes = "<html><script>alert(1)</script></html>"u8.ToArray();
        using var created = await Upload(p.Chat, p.CA, bytes, "bai-hat.mp3");
        var json = await AppFixture.Json(created);
        Assert.False(json.GetProperty("audio").GetBoolean());
        using var played = await app.Call(Get, $"/api/attachments/{json.GetProperty("id").GetGuid()}?play=true", cookie: p.CA);
        Assert.Equal("application/octet-stream", played.Content.Headers.ContentType!.MediaType);
        Assert.Equal("attachment", played.Content.Headers.ContentDisposition!.DispositionType);
    }

    private async Task Attach(Guid attachment, Guid chat, string cookie)
    {
        using var sent = await app.Call(Post, $"/api/conversations/{chat}/messages", new { clientId = Guid.NewGuid(), body = "ảnh" }, cookie);
        var messageId = (await AppFixture.Json(sent)).GetProperty("id").GetGuid();
        await using var db = app.Db.NewContext();
        var row = await db.Attachments.FindAsync(attachment);
        row!.MessageId = messageId;
        await db.SaveChangesAsync();
    }

    [Fact]
    [Trait("Requirement", "MED-6")]
    public async Task Once_it_is_in_a_message_every_member_sees_it_and_a_stranger_still_does_not()
    {
        var p = await NewPair();
        var (_, stranger) = await app.Member();
        var id = await Uploaded(p.Chat, p.CA, TestImages.Png(50, 50));
        await Attach(id, p.Chat, p.CA);
        using var member = await app.Call(Get, $"/api/attachments/{id}", cookie: p.CB);
        using var outsider = await app.Call(Get, $"/api/attachments/{id}", cookie: stranger);
        Assert.Equal(HttpStatusCode.OK, member.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, outsider.StatusCode);
    }

    [Fact]
    // no requirement: a guard on a name in the uploads folder
    public async Task A_file_has_no_small_version_even_if_something_were_stored_under_that_name()
    {
        var p = await NewPair();
        var id = await Uploaded(p.Chat, p.CA, new byte[] { 1, 2, 3 });
        await new Gom.Web.Uploads.DiskBlobStore(app.UploadsDir).WriteAsync(id + ".t", new byte[] { 9 }, TestContext.Current.CancellationToken);
        using var r = await app.Call(Get, $"/api/attachments/{id}/thumb", cookie: p.CA);
        Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "MED-2")]
    [Trait("Requirement", "MED-3")]
    public async Task Too_big_is_refused_by_kind_a_file_over_its_limit_and_a_picture_over_its_own()
    {
        var p = await NewPair();
        using var file = await Upload(p.Chat, p.CA, new byte[300_001]);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, file.StatusCode);
        Assert.Equal("too_large", await ErrorOf(file));
        // A picture of 250 KB is a fine file size but over the 200 KB allowed for pictures.
        var big = TestImages.Jpeg(700, 700); Array.Resize(ref big, 250_000);
        using var picture = await Upload(p.Chat, p.CA, big);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, picture.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "MED-4")]
    public async Task A_size_announced_up_front_is_refused_without_reading_it()
    {
        var p = await NewPair();
        using var r = await Upload(p.Chat, p.CA, new byte[10], declared: 5_000_000);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, r.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "MED-4")]
    public async Task Reading_a_body_stops_at_the_limit_whatever_the_client_said_about_its_size()
    {
        Assert.Equal(new byte[10], await AttachmentFiles.ReadLimited(new MemoryStream(new byte[10]), 10, TestContext.Current.CancellationToken));   // exactly the limit is fine
        Assert.Null(await AttachmentFiles.ReadLimited(new MemoryStream(new byte[11]), 10, TestContext.Current.CancellationToken));
        Assert.Null(await AttachmentFiles.ReadLimited(new MemoryStream(new byte[300_000]), 100_000, TestContext.Current.CancellationToken));    // across several reads
        Assert.Empty((await AttachmentFiles.ReadLimited(new MemoryStream([]), 10, TestContext.Current.CancellationToken))!);
    }

    [Fact]
    [Trait("Requirement", "MED-21")]
    public async Task An_empty_upload_is_refused()
    {
        var p = await NewPair();
        using var r = await Upload(p.Chat, p.CA, []);
        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
        Assert.Equal("empty_upload", await ErrorOf(r));
    }

    [Fact]
    [Trait("Requirement", "MED-2")]
    public async Task A_broken_picture_and_a_picture_with_too_many_pixels_each_get_their_own_answer()
    {
        var p = await NewPair();
        var broken = TestImages.Jpeg(100, 100); Array.Resize(ref broken, 400);
        using var a = await Upload(p.Chat, p.CA, broken);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, a.StatusCode);
        Assert.Equal("invalid_image", await ErrorOf(a));
        using var b = await Upload(p.Chat, p.CA, TestImages.PlainPng(1500, 1000));   // 1.5 million pixels, 1 million allowed in tests; a few hundred bytes as a file
        Assert.Equal(HttpStatusCode.UnprocessableEntity, b.StatusCode);
        Assert.Equal("image_dimensions", await ErrorOf(b));
    }

    [Fact]
    [Trait("Requirement", "MED-21")]
    public async Task A_failed_picture_leaves_nothing_on_disk_or_in_the_table()
    {
        var p = await NewPair();
        var before = Directory.Exists(app.UploadsDir) ? Directory.EnumerateFiles(app.UploadsDir, "*", SearchOption.AllDirectories).Count() : 0;
        var broken = TestImages.Jpeg(100, 100); Array.Resize(ref broken, 400);
        (await Upload(p.Chat, p.CA, broken)).Dispose();
        (await Upload(p.Chat, p.CA, [])).Dispose();
        await using (var db = app.Db.NewContext())
            Assert.False(await db.Attachments.AnyAsync(a => a.ConversationId == p.Chat, TestContext.Current.CancellationToken));
        var after = Directory.Exists(app.UploadsDir) ? Directory.EnumerateFiles(app.UploadsDir, "*", SearchOption.AllDirectories).Count() : 0;
        Assert.Equal(before, after);
    }

    [Fact]
    [Trait("Requirement", "FRD-8")]
    public async Task Two_who_stopped_being_friends_cannot_upload_in_their_old_one_to_one_chat()
    {
        var p = await NewPair();
        using var unfriend = await app.Call(HttpMethod.Delete, $"/api/friends/{p.B.GomId}", cookie: p.CA);
        Assert.Equal(HttpStatusCode.NoContent, unfriend.StatusCode);
        using var r = await Upload(p.Chat, p.CA, new byte[] { 1 });
        Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
        Assert.Equal("not_friends", await ErrorOf(r));
    }

    [Fact]
    [Trait("Requirement", "MED-5")]
    public async Task A_flood_of_uploads_is_slowed_with_a_wait_time()
    {
        var p = await NewPair();
        for (var i = 0; i < 60; i++) (await Upload(p.Chat, p.CA, new byte[] { 1 })).Dispose();   // the burst allowed in tests (the clock stands still)
        using var r = await Upload(p.Chat, p.CA, new byte[] { 1 });
        Assert.Equal(HttpStatusCode.TooManyRequests, r.StatusCode);
        Assert.Equal("too_many_uploads", await ErrorOf(r));
        Assert.NotNull(r.Headers.RetryAfter);
    }

    private HttpRequestMessage UploadRequest(WebApplicationFactory<Program> factory, Guid chat, string cookie, byte[] body)
    {
        var request = new HttpRequestMessage(Post, $"/api/conversations/{chat}/attachments") { Content = new ByteArrayContent(body) };
        request.Headers.Add("Cookie", $"{Gom.Web.Auth.SessionCookie.Name}={cookie}");
        request.Headers.Add("Origin", AppFixture.Origin);
        return request;
    }

    [Fact]
    [Trait("Requirement", "MED-4")]
    public async Task A_picture_needing_more_memory_than_there_is_for_pictures_is_turned_away_in_words_not_allowed_to_bring_the_site_down()
    {
        var p = await NewPair();
        using var small = app.Factory.WithWebHostBuilder(b => b.UseSetting("Uploads:MemoryMegabytes", "1"));
        using var client = small.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false, BaseAddress = new Uri(AppFixture.Origin) });
        using var picture = await client.SendAsync(UploadRequest(small, p.Chat, p.CA, TestImages.Jpeg(300, 200)), cancellationToken: TestContext.Current.CancellationToken);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, picture.StatusCode);
        Assert.Equal("image_dimensions", await ErrorOf(picture));
        using var file = await client.SendAsync(UploadRequest(small, p.Chat, p.CA, new byte[] { 1, 2, 3 }), cancellationToken: TestContext.Current.CancellationToken);   // a file needs no picture memory
        Assert.Equal(HttpStatusCode.Created, file.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "MED-4")]
    public async Task When_the_picture_memory_is_all_in_use_an_upload_waits_its_time_and_then_says_it_is_busy()
    {
        var p = await NewPair();
        using var busy = app.Factory.WithWebHostBuilder(b => { b.UseSetting("Uploads:MemoryMegabytes", "64"); b.UseSetting("Uploads:ImageWaitSeconds", "0"); });
        using var client = busy.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false, BaseAddress = new Uri(AppFixture.Origin) });
        var memory = busy.Services.GetRequiredService<UploadMemory>();
        var hold = await memory.Images.EnterAsync(memory.Images.Total, TimeSpan.Zero);
        using var refused = await client.SendAsync(UploadRequest(busy, p.Chat, p.CA, TestImages.Jpeg(300, 200)), cancellationToken: TestContext.Current.CancellationToken);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, refused.StatusCode);
        Assert.Equal("busy", await ErrorOf(refused));
        hold!.Dispose();
        using var served = await client.SendAsync(UploadRequest(busy, p.Chat, p.CA, TestImages.Jpeg(300, 200)), cancellationToken: TestContext.Current.CancellationToken);
        Assert.Equal(HttpStatusCode.Created, served.StatusCode);
        Assert.Equal(0, memory.Images.Used);   // and everything is given back afterwards
        Assert.Equal(0, memory.Bodies.Used);
    }

    [Fact]
    [Trait("Requirement", "MED-4")]
    public async Task When_the_memory_for_bytes_being_received_is_all_in_use_even_a_small_file_waits_its_time_and_then_says_it_is_busy()
    {
        var p = await NewPair();
        using var busy = app.Factory.WithWebHostBuilder(b => { b.UseSetting("Uploads:MemoryMegabytes", "1"); b.UseSetting("Uploads:ImageWaitSeconds", "0"); });
        using var client = busy.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false, BaseAddress = new Uri(AppFixture.Origin) });
        var memory = busy.Services.GetRequiredService<UploadMemory>();
        var hold = await memory.Bodies.EnterAsync(memory.Bodies.Total, TimeSpan.Zero);
        using var refused = await client.SendAsync(UploadRequest(busy, p.Chat, p.CA, new byte[] { 1, 2, 3 }), cancellationToken: TestContext.Current.CancellationToken);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, refused.StatusCode);
        hold!.Dispose();
        using var served = await client.SendAsync(UploadRequest(busy, p.Chat, p.CA, new byte[] { 1, 2, 3 }), cancellationToken: TestContext.Current.CancellationToken);
        Assert.Equal(HttpStatusCode.Created, served.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "MED-18")]
    public async Task As_set_up_by_default_pictures_are_made_one_at_a_time()
    {
        using var asSetUp = app.Factory.WithWebHostBuilder(b => b.UseSetting("Uploads:ImageWaitSeconds", "0"));
        var images = asSetUp.Services.GetRequiredService<ImageLimiter>();
        using var held = new ManualResetEventSlim();
        var first = images.RunAsync(() => { held.Wait(TimeSpan.FromSeconds(10)); return "one"; });
        var second = await images.RunAsync(() => "two");
        held.Set();
        Assert.Null(second);
        Assert.Equal("one", await first);
    }

    [Fact]
    [Trait("Requirement", "MED-4")]
    public async Task Memory_is_given_back_after_every_kind_of_upload_including_failed_ones()
    {
        var p = await NewPair();
        var memory = app.Factory.Services.GetRequiredService<UploadMemory>();
        var broken = TestImages.Jpeg(100, 100); Array.Resize(ref broken, 400);
        (await Upload(p.Chat, p.CA, TestImages.Jpeg(300, 200))).Dispose();
        (await Upload(p.Chat, p.CA, broken)).Dispose();
        (await Upload(p.Chat, p.CA, TestImages.PlainPng(1500, 1000))).Dispose();
        (await Upload(p.Chat, p.CA, new byte[300_001])).Dispose();
        (await Upload(p.Chat, p.CA, [])).Dispose();
        Assert.Equal(0, memory.Images.Used);
        Assert.Equal(0, memory.Bodies.Used);
    }

    [Fact]
    [Trait("Requirement", "SEC-16")]
    public void The_server_does_not_start_without_a_folder_for_uploads()
    {
        using var without = app.Factory.WithWebHostBuilder(b => b.UseSetting("Uploads:Path", ""));
        var e = Assert.ThrowsAny<Exception>(() => without.CreateClient());
        Assert.Contains("Uploads:Path is required", e.ToString());
    }

    [Fact]
    [Trait("Requirement", "MED-5")]
    public async Task A_person_may_upload_only_so_much_in_a_day_copies_included_and_the_oldest_day_falls_away()
    {
        var p = await NewPair();
        using var capped = app.Factory.WithWebHostBuilder(b => b.UseSetting("Uploads:DailyBytes", "1000"));
        using var client = capped.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false, BaseAddress = new Uri(AppFixture.Origin) });
        async Task<HttpResponseMessage> Send(string path, HttpContent content, string cookie)
        {
            var request = new HttpRequestMessage(Post, path) { Content = content };
            request.Headers.Add("Cookie", $"{Gom.Web.Auth.SessionCookie.Name}={cookie}");
            request.Headers.Add("Origin", AppFixture.Origin);
            return await client.SendAsync(request);
        }
        Task<HttpResponseMessage> File(string cookie, int size) => Send($"/api/conversations/{p.Chat}/attachments?name=a.txt", new ByteArrayContent(new byte[size]), cookie);

        using var first = await File(p.CA, 600);
        Assert.Equal(HttpStatusCode.Created, first.StatusCode);
        using var second = await File(p.CA, 600);
        Assert.Equal(HttpStatusCode.TooManyRequests, second.StatusCode);
        Assert.Equal("daily_upload_limit", await ErrorOf(second));
        using var small = await File(p.CA, 300);   // what is left still fits
        Assert.Equal(HttpStatusCode.Created, small.StatusCode);

        // The other person has their own day. Sent, so it can be copied; a copy is an upload too.
        using var theirs = await File(p.CB, 600);
        var theirId = (await AppFixture.Json(theirs)).GetProperty("id").GetGuid();
        using (var sent = await app.Call(Post, $"/api/conversations/{p.Chat}/messages", new { clientId = Guid.NewGuid(), body = "", attachments = new[] { theirId } }, p.CB))
            Assert.Equal(HttpStatusCode.OK, sent.StatusCode);
        using var copy = await Send($"/api/conversations/{p.Chat}/attachments/copy", JsonContent.Create(new { from = theirId }), p.CA);
        Assert.Equal(HttpStatusCode.TooManyRequests, copy.StatusCode);
        Assert.Equal("daily_upload_limit", await ErrorOf(copy));

        // A day later the first ones no longer count.
        await using (var db = app.Db.NewContext())
            await db.Attachments.Where(a => a.UploaderId == p.A.Id).ExecuteUpdateAsync(s => s.SetProperty(a => a.CreatedAt, app.Clock.Now.AddHours(-25)), cancellationToken: TestContext.Current.CancellationToken);
        using var later = await File(p.CA, 600);
        Assert.Equal(HttpStatusCode.Created, later.StatusCode);
    }

    [Fact]
    // no requirement: the columns of an upload's database row
    public async Task The_table_records_who_uploaded_what_where_and_how_big()
    {
        var p = await NewPair();
        var id = await Uploaded(p.Chat, p.CA, new byte[] { 1, 2, 3, 4 }, "ghi chú.txt");
        await using var db = app.Db.NewContext();
        var row = await db.Attachments.FindAsync([id], TestContext.Current.CancellationToken);
        Assert.NotNull(row);
        Assert.Equal((p.Chat, p.A.Id, (Guid?)null, AttachmentKind.File, "ghi chú.txt", 4L), (row.ConversationId, row.UploaderId, row.MessageId, row.Kind, row.Name, row.Size));
        Assert.Null(row.Width);
    }

    [Theory]
    [Trait("Requirement", "MED-3")]
    [InlineData("a", 116, ".jpg")]          // fits as sent, too long once it ends in ".webp"
    [InlineData("e\u0323\u0302", 60, ".jpg")]   // "ệ" as an iPhone writes it: three characters a letter
    [InlineData("👍🏽", 70, ".txt")]           // one letter, two characters
    public async Task A_long_name_is_cut_to_what_can_be_stored(string letter, int times, string type)
    {
        var p = await NewPair();
        var body = type == ".jpg" ? TestImages.Jpeg(20, 20) : "xin chào"u8.ToArray();

        using var created = await Upload(p.Chat, p.CA, body, string.Concat(Enumerable.Repeat(letter, times)) + type);

        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var name = (await AppFixture.Json(created)).GetProperty("name").GetString()!;
        Assert.InRange(name.EnumerateRunes().Count(), 100, 120);
        Assert.EndsWith(type == ".jpg" ? ".webp" : type, name);
    }

    // no requirement: a trimmed file is gone even while its bytes are still on the disk
    [Fact]
    public async Task A_file_marked_as_trimmed_is_not_served_though_its_bytes_remain()
    {
        var (a, ca) = await app.Member(); var (b, _) = await app.Member();
        await app.Befriend(a, b);
        var chat = await app.OpenChat(ca, b.GomId);
        using var up = await app.CallBytes(HttpMethod.Post, $"/api/conversations/{chat}/attachments?name=a.txt", [1, 2, 3], ca);
        var id = (await AppFixture.Json(up)).GetProperty("id").GetGuid();
        using (var before = await app.Call(HttpMethod.Get, $"/api/attachments/{id}", cookie: ca)) Assert.Equal(HttpStatusCode.OK, before.StatusCode);
        await using (var db = app.Db.NewContext())
        {
            (await db.Attachments.FindAsync([id], TestContext.Current.CancellationToken))!.RemovedAt = app.Clock.Now;
            await db.SaveChangesAsync(TestContext.Current.CancellationToken);
        }
        using var after = await app.Call(HttpMethod.Get, $"/api/attachments/{id}", cookie: ca);
        Assert.Equal(HttpStatusCode.NotFound, after.StatusCode);
    }
}
