using System.Net;
using System.Text.Json;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Tests;

/// <summary>Files sealed on the sender's device, the server's part (docs/requirements.md, E2E). The bytes are stand-ins: the server reads none.</summary>
public class SealedUploadTests(EncryptionAppFixture app) : IClassFixture<EncryptionAppFixture>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static byte[] Bytes(int length, byte fill = 7) => Enumerable.Repeat(fill, length).ToArray();

    private async Task<(Keyed A, Keyed B, Guid Chat)> Encrypted()
    {
        var (a, b, chat) = await Keyed.Pair(app);
        await Is(a.Step(app, chat, 1, [a.Device, b.Device]), HttpStatusCode.NoContent);
        return (a, b, chat);
    }

    private static async Task Is(Task<HttpResponseMessage> call, HttpStatusCode status, string? error = null)
    {
        using var r = await call;
        Assert.Equal(status, r.StatusCode);
        if (error is not null) Assert.Equal(error, (await AppFixture.Json(r)).GetProperty("error").GetString());
    }

    private Task<HttpResponseMessage> Upload(Keyed who, Guid chat, byte[] bytes, string kind = "file", string query = "") =>
        app.CallBytes(HttpMethod.Post, $"/api/conversations/{chat}/attachments?sealed=true&kind={kind}{query}", bytes, who.Cookie);

    private async Task<Guid> Uploaded(Keyed who, Guid chat, string kind = "file", int length = 100)
    {
        using var r = await Upload(who, chat, Bytes(length), kind);
        Assert.Equal(HttpStatusCode.Created, r.StatusCode);
        return (await AppFixture.Json(r)).GetProperty("id").GetGuid();
    }

    private Task<HttpResponseMessage> Small(Keyed who, Guid id, byte[] bytes) => app.CallBytes(HttpMethod.Put, $"/api/attachments/{id}/poster", bytes, who.Cookie);

    private Task<HttpResponseMessage> Send(Keyed who, Guid chat, Guid[] files, int ciphertext = 48) =>
        app.Call(HttpMethod.Post, $"/api/conversations/{chat}/messages", new
        {
            clientId = Guid.NewGuid().ToString(), attachments = files,
            @sealed = new { keyNumber = 1, ciphertext = Keyed.B64(ciphertext, 3), signature = Keyed.B64(64, 3) },
        }, who.Cookie);

    private async Task<JsonElement> Sent(Keyed who, Guid chat, params Guid[] files)
    {
        using var r = await Send(who, chat, files);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return await AppFixture.Json(r);
    }

    private async Task<int> Kept(Guid chat)
    {
        await using var db = app.Db.NewContext();
        return await db.Attachments.CountAsync(a => a.ConversationId == chat, Ct);
    }

    private async Task<Guid> Announcements()
    {
        await using var db = app.Db.NewContext();
        await Gom.Web.Chat.Announcements.EnsureAsync(db, app.Clock, Ct);
        return await db.Conversations.Where(c => c.Kind == ConversationKind.Announce).Select(c => c.Id).SingleAsync(Ct);
    }

    private async Task<Guid> Group(Keyed leader, Keyed friend)
    {
        using var r = await app.Call(HttpMethod.Post, "/api/conversations/group", new { title = "Nhà", members = new[] { friend.User.GomId } }, leader.Cookie);
        return (await AppFixture.Json(r)).GetProperty("id").GetGuid();
    }

    [Theory]
    [Trait("Requirement", "E2E-40")]
    [InlineData("image")]
    [InlineData("video")]
    [InlineData("file")]
    public async Task Of_a_sealed_upload_no_name_type_or_shape_is_kept(string kind)
    {
        var (a, _, chat) = await Encrypted();
        using var r = await Upload(a, chat, Bytes(100), kind, "&name=holiday.gif");
        var dto = await AppFixture.Json(r);
        Assert.Equal((kind, "", 100L), (dto.GetProperty("kind").GetString(), dto.GetProperty("name").GetString(), dto.GetProperty("size").GetInt64()));
        await using var db = app.Db.NewContext();
        var kept = await db.Attachments.SingleAsync(x => x.ConversationId == chat, Ct);
        Assert.Equal(("", "application/octet-stream", null, null, null, false), (kept.Name, kept.ContentType, kept.Width, kept.Height, kept.DurationMs, kept.Animated));
    }

    [Fact]
    [Trait("Requirement", "E2E-93")]
    public async Task A_sealed_upload_is_taken_only_into_an_encrypted_chat_with_a_kind_and_bytes()
    {
        var (a, b, chat) = await Encrypted();
        // The announcements are the chat that is not encrypted; only the owner writes there.
        var (_, owner) = await app.Owner();
        var channel = await Announcements();
        await Is(app.CallBytes(HttpMethod.Post, $"/api/conversations/{channel}/attachments?sealed=true&kind=file", Bytes(100), owner), HttpStatusCode.BadRequest, "invalid_attachment");
        await Is(Upload(a, chat, Bytes(100), "sticker"), HttpStatusCode.BadRequest, "invalid_kind");
        // A tag and nothing under it: an empty file.
        await Is(Upload(a, chat, Bytes(16)), HttpStatusCode.BadRequest, "empty_upload");
        Assert.Equal((0, 0), (await Kept(chat), await Kept(channel)));
    }

    [Theory]
    [Trait("Requirement", "E2E-93")]
    [InlineData("image", 200_000 + 4 * 16, "too_large")]
    [InlineData("file", 300_000 + 5 * 16, "too_large")]
    [InlineData("video", 47_185_920 + 720 * 16, "video_too_large")]
    public async Task A_sealed_upload_may_be_as_large_as_its_kinds_limit_sealed_and_no_larger(string kind, int most, string refusal)
    {
        var (a, _, chat) = await Encrypted();
        await Uploaded(a, chat, kind, most);
        await Is(Upload(a, chat, Bytes(most + 1), kind), HttpStatusCode.RequestEntityTooLarge, refusal);
        Assert.Equal(1, await Kept(chat));
    }

    [Fact]
    [Trait("Requirement", "MED-5")]
    public async Task Sealed_bytes_count_in_the_day()
    {
        var (a, _, chat) = await Encrypted();
        var (picture, filler) = (await Uploaded(a, chat, "image"), await Uploaded(a, chat));
        await using (var db = app.Db.NewContext())
            await db.Attachments.Where(x => x.Id == filler).ExecuteUpdateAsync(s => s.SetProperty(x => x.Size, 500L * 1024 * 1024 - 200), Ct);
        await Is(Upload(a, chat, Bytes(101)), HttpStatusCode.TooManyRequests, "daily_upload_limit");
        await Is(Small(a, picture, Bytes(101)), HttpStatusCode.TooManyRequests, "daily_upload_limit");
        await Is(Small(a, picture, Bytes(100)), HttpStatusCode.NoContent);
        await Is(Upload(a, chat, Bytes(17)), HttpStatusCode.TooManyRequests, "daily_upload_limit");
    }

    [Fact]
    [Trait("Requirement", "MED-5")]
    public async Task A_sealed_small_version_is_taken_once_counted_once_and_not_as_another_upload()
    {
        var (a, b, chat) = await Encrypted();
        var picture = await Uploaded(a, chat, "image");
        await Is(Small(b, picture, Bytes(40)), HttpStatusCode.NotFound);
        await Is(Small(a, await Uploaded(a, chat), Bytes(40)), HttpStatusCode.NotFound);
        await Is(Small(a, picture, Bytes(16)), HttpStatusCode.BadRequest, "empty_upload");
        await Is(Small(a, picture, Bytes(1_048_576 + 16 * 16 + 1)), HttpStatusCode.RequestEntityTooLarge, "too_large");
        // Far more requests than the burst of uploads: none of them is one.
        for (var i = 0; i < 60; i++) await Is(Small(a, picture, Bytes(40)), HttpStatusCode.NoContent);
        await Is(Small(a, picture, Bytes(40, 8)), HttpStatusCode.Conflict, "invalid_attachment");
        await Uploaded(a, chat);
        await using var db = app.Db.NewContext();
        Assert.Equal(140, (await db.Attachments.SingleAsync(x => x.Id == picture, Ct)).Size);
        Assert.Equal(Bytes(40), await (await app.Call(HttpMethod.Get, $"/api/attachments/{picture}/thumb", cookie: a.Cookie)).Content.ReadAsByteArrayAsync(Ct));
    }

    [Fact]
    [Trait("Requirement", "E2E-93")]
    public async Task A_sealed_file_is_served_as_unnamed_bytes_its_small_version_too()
    {
        var (a, b, chat) = await Encrypted();
        var picture = await Uploaded(a, chat, "image");
        await Is(Small(a, picture, Bytes(40)), HttpStatusCode.NoContent);
        var file = await Uploaded(a, chat);
        await Sent(a, chat, picture, file);

        foreach (var (address, cache) in new[] { ($"{picture}", "max-age=86400, private"), ($"{picture}/thumb", "max-age=86400, private"), ($"{file}?play=true", "no-store") })
        {
            using var r = await app.Call(HttpMethod.Get, $"/api/attachments/{address}", cookie: b.Cookie);
            Assert.Equal((HttpStatusCode.OK, "application/octet-stream", cache), (r.StatusCode, r.Content.Headers.ContentType?.ToString(), r.Headers.CacheControl?.ToString()));
        }
        using var download = await app.Call(HttpMethod.Get, $"/api/attachments/{file}", cookie: b.Cookie);
        Assert.Equal("attachment", download.Content.Headers.ContentDisposition?.DispositionType);
        await Is(app.Call(HttpMethod.Get, $"/api/attachments/{file}/thumb", cookie: b.Cookie), HttpStatusCode.NotFound);
    }

    [Fact]
    [Trait("Requirement", "E2E-93")]
    public async Task A_sealed_message_takes_sealed_uploads_and_a_readable_one_none()
    {
        var (a, _, chat) = await Encrypted();
        var upload = await Uploaded(a, chat);
        var older = new Attachment { Id = Guid.NewGuid(), ConversationId = chat, UploaderId = a.User.Id, Kind = AttachmentKind.File, Name = "a.txt", ContentType = "application/octet-stream", Size = 1, CreatedAt = app.Clock.Now };
        await using (var db = app.Db.NewContext()) { db.Attachments.Add(older); await db.SaveChangesAsync(Ct); }

        await Is(Send(a, chat, [older.Id]), HttpStatusCode.BadRequest, "invalid_attachment");
        await Is(app.Call(HttpMethod.Post, $"/api/conversations/{chat}/messages", new { clientId = Guid.NewGuid().ToString(), attachments = new[] { upload } }, a.Cookie),
            HttpStatusCode.BadRequest, "invalid_attachment");
        var sent = await Sent(a, chat, upload);
        Assert.Equal(upload, sent.GetProperty("attachments")[0].GetProperty("id").GetGuid());
    }

    [Fact]
    [Trait("Requirement", "E2E-77")]
    public async Task The_sealed_words_have_room_for_every_file_a_message_may_carry()
    {
        var (a, _, chat) = await Encrypted();
        const int most = 16_000 * 3 + 1024 + 50 * 1200;
        await Is(Send(a, chat, [], most + 1), HttpStatusCode.BadRequest, "invalid_message");
        await Is(Send(a, chat, [await Uploaded(a, chat)], most), HttpStatusCode.OK);
    }

    [Fact]
    [Trait("Requirement", "E2E-93")]
    public async Task A_sealed_upload_is_not_copied()
    {
        var (a, b, chat) = await Encrypted();
        var file = await Uploaded(a, chat);
        await Sent(a, chat, file);
        var group = await Group(a, b);
        await Is(app.Call(HttpMethod.Post, $"/api/conversations/{group}/attachments/copy", new { from = file }, a.Cookie), HttpStatusCode.Conflict, "chat_encrypted");
        Assert.Equal(0, await Kept(group));
    }

    [Fact]
    [Trait("Requirement", "E2E-94")]
    public async Task The_media_list_carries_each_encrypted_message_its_files_belong_to_once()
    {
        var (a, b, chat) = await Encrypted();
        var sent = await Sent(a, chat, await Uploaded(a, chat, "image"), await Uploaded(a, chat, "video"));
        using var r = await app.Call(HttpMethod.Get, $"/api/conversations/{chat}/media?kind=image", cookie: b.Cookie);
        var list = await AppFixture.Json(r);
        Assert.Equal(2, list.GetProperty("items").GetArrayLength());
        var message = list.GetProperty("messages").EnumerateArray().Single();
        Assert.Equal((sent.GetProperty("id").GetGuid(), sent.GetProperty("clientId").GetGuid()), (message.GetProperty("id").GetGuid(), message.GetProperty("clientId").GetGuid()));
        Assert.Equal((1, a.Device, Keyed.B64(48, 3), Keyed.B64(64, 3)), (message.GetProperty("sealed").GetProperty("keyNumber").GetInt32(), message.GetProperty("sealed").GetProperty("device").GetGuid(),
            message.GetProperty("sealed").GetProperty("ciphertext").GetString(), message.GetProperty("sealed").GetProperty("signature").GetString()));
    }
}
