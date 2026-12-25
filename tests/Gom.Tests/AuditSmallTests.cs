using System.Buffers.Binary;
using System.Net;
using System.Text;
using Gom.Web.Uploads;
using Microsoft.AspNetCore.Mvc.Testing;
using SkiaSharp;

namespace Gom.Tests;

/// <summary>Small upload faults an audit found: a video's still picture unslowed, a text file taken for sound, a video box that lies.</summary>
public class AuditSmallTests(AppFixture app) : IClassFixture<AppFixture>
{
    [Fact]
    [Trait("Requirement", "MED-5")]
    public async Task A_videos_still_picture_is_slowed_like_any_upload()
    {
        var (a, ca) = await app.Member(); var (b, _) = await app.Member();
        await app.Befriend(a, b);
        var chat = await app.OpenChat(ca, b.GomId);
        using var slow = app.Factory.WithWebHostBuilder(w => w.UseSetting("Uploads:UploadBurst", "2"));
        using var client = slow.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false, BaseAddress = new Uri(AppFixture.Origin) });
        async Task<HttpResponseMessage> Send(HttpMethod method, string path, byte[] body)
        {
            var request = AppFixture.Request(method, path);
            request.Content = new ByteArrayContent(body);
            request.Headers.Add("Cookie", $"{Gom.Web.Auth.SessionCookie.Name}={ca}");
            request.Headers.Add("Origin", AppFixture.Origin);
            return await client.SendAsync(request, TestContext.Current.CancellationToken);
        }
        using var bitmap = new SKBitmap(64, 36);
        var still = bitmap.Encode(SKEncodedImageFormat.Jpeg, 80).ToArray();

        using var video = await Send(HttpMethod.Post, $"/api/conversations/{chat}/attachments?name=a.mp4", VideoTests.Mp4());
        var id = (await AppFixture.Json(video)).GetProperty("id").GetGuid();
        using var first = await Send(HttpMethod.Put, $"/api/attachments/{id}/poster", still);
        using var second = await Send(HttpMethod.Put, $"/api/attachments/{id}/poster", still);

        Assert.Equal(HttpStatusCode.NoContent, first.StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, second.StatusCode);
        Assert.Equal("too_many_uploads", (await AppFixture.Json(second)).GetProperty("error").GetString());
    }

    [Fact]
    [Trait("Requirement", "MED-10")]
    public void A_UTF16_text_file_is_not_taken_for_sound() =>
        Assert.Null(Audio.TypeOf([.. Encoding.Unicode.GetPreamble(), .. Encoding.Unicode.GetBytes("Họ tên, ghi chú")]));

    // no requirement: a crafted file must be refused in words, not fail the request
    [Fact]
    public void A_box_size_large_enough_to_wrap_around_is_not_followed()
    {
        var mp4 = VideoTests.Mp4();
        var huge = new byte[16];
        BinaryPrimitives.WriteUInt32BigEndian(huge, 1);   // "a 64-bit size follows"
        Encoding.ASCII.GetBytes("free", huge.AsSpan(4));
        BinaryPrimitives.WriteInt64BigEndian(huge.AsSpan(8), long.MaxValue);
        Assert.Null(Mp4.Read(new MemoryStream([.. mp4[..28], .. huge, .. mp4[28..]])));
    }
}
