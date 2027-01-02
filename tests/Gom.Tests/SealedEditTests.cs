using System.Net;
using System.Text.Json;
using Gom.Web.Data;
using Gom.Web.Uploads;
using Microsoft.EntityFrameworkCore;

namespace Gom.Tests;

/// <summary>Edits, reactions and reports in an encrypted chat, the server's part (docs/requirements.md, E2E). The bytes are stand-ins: the server reads none.</summary>
public class SealedEditTests(EncryptionAppFixture app) : IClassFixture<EncryptionAppFixture>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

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

    private async Task<Guid> Send(Keyed who, Guid chat, int keyNumber = 1, Guid? replyTo = null)
    {
        using var r = await app.Call(HttpMethod.Post, $"/api/conversations/{chat}/messages",
            new { clientId = Guid.NewGuid().ToString(), replyTo, @sealed = new { keyNumber, ciphertext = Keyed.B64(48, 3), signature = Keyed.B64(64, 3) } }, who.Cookie);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return (await AppFixture.Json(r)).GetProperty("id").GetGuid();
    }

    private Task<HttpResponseMessage> Edit(Keyed who, Guid chat, Guid message, int revision, byte fill = 4, int keyNumber = 1, string? body = null) =>
        app.Call(HttpMethod.Patch, $"/api/conversations/{chat}/messages/{message}",
            new { body, @sealed = new { keyNumber, ciphertext = Keyed.B64(48, fill), signature = Keyed.B64(64, fill), revision } }, who.Cookie);

    private Task<HttpResponseMessage> React(Keyed who, Guid chat, Guid message, byte fill = 5, int keyNumber = 1, int length = 44) =>
        app.Call(HttpMethod.Put, $"/api/conversations/{chat}/messages/{message}/reaction",
            new { keyNumber, @sealed = Keyed.B64(length, fill), signature = Keyed.B64(64, fill) }, who.Cookie);

    private async Task<JsonElement> Seen(Keyed who, Guid chat, Guid message)
    {
        using var r = await app.Call(HttpMethod.Get, $"/api/conversations/{chat}/messages", cookie: who.Cookie);
        return (await AppFixture.Json(r)).GetProperty("messages").EnumerateArray().Single(m => m.GetProperty("id").GetGuid() == message);
    }

    private async Task<long> Numbered(Guid chat)
    {
        await using var db = app.Db.NewContext();
        return await db.Conversations.Where(c => c.Id == chat).Select(c => c.LastSeq).SingleAsync(Ct);
    }

    private static (int, Guid, string?) Words(JsonElement sealedWords) =>
        (sealedWords.GetProperty("revision").GetInt32(), sealedWords.GetProperty("device").GetGuid(), sealedWords.GetProperty("ciphertext").GetString());

    [Fact]
    [Trait("Requirement", "E2E-41")]
    [Trait("Requirement", "MSG-11")]
    public async Task A_sealed_edit_replaces_the_words_wherever_they_are_given_from_the_editing_device()
    {
        var (a, b, chat) = await Encrypted();
        var message = await Send(a, chat);
        var second = await a.Another(app);
        await Is(second.Step(app, chat, 2, [a.Device, b.Device, second.Device]), HttpStatusCode.NoContent);
        app.Clock.Advance(TimeSpan.FromMinutes(5));
        await Is(Edit(second, chat, message, 1, keyNumber: 2), HttpStatusCode.NoContent);

        var expected = (1, second.Device, Keyed.B64(48, 4));
        var seen = await Seen(b, chat, message);
        Assert.Equal(expected, Words(seen.GetProperty("sealed")));
        Assert.Equal((2, app.Clock.Now), (seen.GetProperty("sealed").GetProperty("keyNumber").GetInt32(), seen.GetProperty("editedAt").GetDateTimeOffset()));
        using var list = await app.Call(HttpMethod.Get, "/api/conversations", cookie: b.Cookie);
        Assert.Equal(expected, Words((await AppFixture.Json(list)).EnumerateArray().Single(c => c.GetProperty("id").GetGuid() == chat).GetProperty("lastMessage").GetProperty("sealed")));
        var answer = await Send(b, chat, 2, replyTo: message);
        Assert.Equal(expected, Words((await Seen(a, chat, answer)).GetProperty("reply").GetProperty("sealed")));
    }

    [Fact]
    [Trait("Requirement", "E2E-41")]
    public async Task Only_the_next_revision_is_taken_and_the_same_edit_again_is_done()
    {
        var (a, _, chat) = await Encrypted();
        var message = await Send(a, chat);
        await Is(Edit(a, chat, message, 2), HttpStatusCode.Conflict, "revision_taken");
        await Is(Edit(a, chat, message, 1), HttpStatusCode.NoContent);
        var after = await Numbered(chat);
        await Is(Edit(a, chat, message, 1), HttpStatusCode.NoContent);
        await Is(Edit(a, chat, message, 1, fill: 6), HttpStatusCode.Conflict, "revision_taken");
        Assert.Equal((after, Keyed.B64(48, 4)), (await Numbered(chat), (await Seen(a, chat, message)).GetProperty("sealed").GetProperty("ciphertext").GetString()));
    }

    [Fact]
    [Trait("Requirement", "E2E-41")]
    public async Task An_edit_under_another_key_number_or_from_a_device_outside_the_keys_is_refused()
    {
        var (a, _, chat) = await Encrypted();
        var message = await Send(a, chat);
        await Is(Edit(a, chat, message, 1, keyNumber: 2), HttpStatusCode.Conflict, "keys_stale");
        var second = await a.Another(app);
        await Is(Edit(second, chat, message, 1), HttpStatusCode.Conflict, "keys_stale");
        Assert.Equal(1, await Numbered(chat));
    }

    [Fact]
    [Trait("Requirement", "MSG-11")]
    public async Task Another_person_cannot_edit_it_sealed()
    {
        var (a, b, chat) = await Encrypted();
        var message = await Send(a, chat);
        await Is(Edit(b, chat, message, 1), HttpStatusCode.Forbidden, "not_your_message");
    }

    [Fact]
    [Trait("Requirement", "E2E-41")]
    public async Task A_message_sent_readable_is_never_edited_sealed_nor_a_readable_chat_at_all()
    {
        var (a, b, chat) = await Encrypted();
        var older = new Message { Id = Guid.CreateVersion7(), ConversationId = chat, Seq = 1, SenderId = a.User.Id, ClientId = Guid.NewGuid(), Body = "trước", CreatedAt = app.Clock.Now };
        await using (var db = app.Db.NewContext())
        {
            db.Messages.Add(older);
            await db.Conversations.Where(c => c.Id == chat).ExecuteUpdateAsync(s => s.SetProperty(c => c.LastSeq, 1), Ct);
            await db.SaveChangesAsync(Ct);
        }
        await Is(Edit(a, chat, older.Id, 1), HttpStatusCode.BadRequest, "not_editable");
        var message = await Send(a, chat);
        await Is(Edit(a, chat, message, 1, body: "chào"), HttpStatusCode.BadRequest, "invalid_message");

        using var made = await app.Call(HttpMethod.Post, "/api/conversations/group", new { title = "Nhà", members = new[] { b.User.GomId } }, a.Cookie);
        var group = (await AppFixture.Json(made)).GetProperty("id").GetGuid();
        // A group takes nothing readable before it has keys either: what it holds of that is from before.
        var kept = new Message { Id = Guid.CreateVersion7(), ConversationId = group, Seq = 100, SenderId = a.User.Id, ClientId = Guid.NewGuid(), Body = "trước", CreatedAt = app.Clock.Now };
        await using (var db = app.Db.NewContext())
        {
            db.Messages.Add(kept);
            await db.Conversations.Where(c => c.Id == group).ExecuteUpdateAsync(s => s.SetProperty(c => c.LastSeq, 100), Ct);
            await db.SaveChangesAsync(Ct);
        }
        await Is(Edit(a, group, kept.Id, 1), HttpStatusCode.BadRequest, "not_editable");

        // The announcements stay readable.
        var (_, owner) = await app.Owner();
        await using (var db = app.Db.NewContext()) await Gom.Web.Chat.Announcements.EnsureAsync(db, app.Clock, Ct);
        await using var read = app.Db.NewContext();
        var channel = await read.Conversations.Where(c => c.Kind == ConversationKind.Announce).Select(c => c.Id).SingleAsync(Ct);
        using var said = await app.Call(HttpMethod.Post, $"/api/conversations/{channel}/messages", new { clientId = Guid.NewGuid().ToString(), body = "chào" }, owner);
        var announced = (await AppFixture.Json(said)).GetProperty("id").GetGuid();
        await Is(app.Call(HttpMethod.Patch, $"/api/conversations/{channel}/messages/{announced}",
            new { @sealed = new { keyNumber = 1, ciphertext = Keyed.B64(48, 4), signature = Keyed.B64(64, 4), revision = 1 } }, owner), HttpStatusCode.BadRequest, "invalid_message");
    }

    private static (Guid, int, Guid, string?, string?)[] Reactions(JsonElement message) =>
        message.TryGetProperty("sealedReactions", out var all) && all.ValueKind == JsonValueKind.Array
            ? all.EnumerateArray().Select(r => (r.GetProperty("user").GetProperty("id").GetGuid(), r.GetProperty("keyNumber").GetInt32(), r.GetProperty("device").GetGuid(),
                r.GetProperty("sealed").GetString(), r.GetProperty("signature").GetString())).ToArray()
            : [];

    [Fact]
    [Trait("Requirement", "E2E-78")]
    [Trait("Requirement", "MSG-13")]
    public async Task A_sealed_reaction_is_given_back_as_sent_one_for_each_person_and_can_be_taken_back()
    {
        var (a, b, chat) = await Encrypted();
        var message = await Send(a, chat);
        await Is(React(b, chat, message), HttpStatusCode.NoContent);
        var after = await Numbered(chat);
        await Is(React(b, chat, message), HttpStatusCode.NoContent);
        Assert.Equal(after, await Numbered(chat));
        Assert.Equal([(b.User.Id, 1, b.Device, Keyed.B64(44, 5), Keyed.B64(64, 5))], Reactions(await Seen(a, chat, message)));

        await Is(React(b, chat, message, fill: 6), HttpStatusCode.NoContent);
        await Is(React(a, chat, message, fill: 7), HttpStatusCode.NoContent);
        Assert.Equal([Keyed.B64(44, 6), Keyed.B64(44, 7)], Reactions(await Seen(a, chat, message)).Select(r => r.Item4).Order());

        await Is(app.Call(HttpMethod.Delete, $"/api/conversations/{chat}/messages/{message}/reaction", cookie: b.Cookie), HttpStatusCode.NoContent);
        Assert.Equal([a.User.Id], Reactions(await Seen(a, chat, message)).Select(r => r.Item1));
    }

    [Fact]
    [Trait("Requirement", "MSG-13")]
    public async Task A_sealed_reaction_replaces_the_readable_one_and_never_stands_beside_it()
    {
        var (a, b, chat) = await Encrypted();
        var message = await Send(a, chat);
        await using (var db = app.Db.NewContext())
        {
            db.Reactions.Add(new MessageReaction { MessageId = message, UserId = b.User.Id, Emoji = "👍", CreatedAt = app.Clock.Now });
            await db.SaveChangesAsync(Ct);
        }
        await Is(React(b, chat, message), HttpStatusCode.NoContent);
        var seen = await Seen(a, chat, message);
        Assert.Equal((JsonValueKind.Null, 1), (seen.GetProperty("reactions").ValueKind, Reactions(seen).Length));
    }

    [Fact]
    [Trait("Requirement", "E2E-38")]
    public async Task A_readable_reaction_is_refused_in_an_encrypted_chat()
    {
        var (a, b, chat) = await Encrypted();
        var message = await Send(a, chat);
        await Is(app.Call(HttpMethod.Put, $"/api/conversations/{chat}/messages/{message}/reaction", new { emoji = "👍" }, b.Cookie), HttpStatusCode.Conflict, "chat_encrypted");
        await using var db = app.Db.NewContext();
        Assert.False(await db.Reactions.AnyAsync(r => r.MessageId == message, Ct));
    }

    [Fact]
    [Trait("Requirement", "E2E-96")]
    public async Task A_sealed_reaction_is_refused_under_old_keys_in_another_size_and_in_a_readable_chat()
    {
        var (a, b, chat) = await Encrypted();
        var message = await Send(a, chat);
        await Is(React(b, chat, message, keyNumber: 2), HttpStatusCode.Conflict, "keys_stale");
        await Is(React(await b.Another(app), chat, message), HttpStatusCode.Conflict, "keys_stale");
        await Is(React(b, chat, message, length: 43), HttpStatusCode.BadRequest, "invalid_reaction");

        // The announcements are the readable chat; only the owner writes there, and anyone may react.
        var (_, owner) = await app.Owner();
        await using (var ensure = app.Db.NewContext()) await Gom.Web.Chat.Announcements.EnsureAsync(ensure, app.Clock, Ct);
        await using var read = app.Db.NewContext();
        var channel = await read.Conversations.Where(c => c.Kind == ConversationKind.Announce).Select(c => c.Id).SingleAsync(Ct);
        using var said = await app.Call(HttpMethod.Post, $"/api/conversations/{channel}/messages", new { clientId = Guid.NewGuid().ToString(), body = "chào" }, owner);
        await Is(React(b, channel, (await AppFixture.Json(said)).GetProperty("id").GetGuid()), HttpStatusCode.BadRequest, "invalid_reaction");
        await using var db = app.Db.NewContext();
        Assert.False(await db.SealedReactions.AnyAsync(r => db.Messages.Any(m => m.Id == r.MessageId && (m.ConversationId == chat || m.ConversationId == channel)), Ct));
    }

    // The version before this one deletes messages without knowing of sealed reactions: the database takes them along.
    [Fact]
    [Trait("Requirement", "OPS-10")]
    public async Task A_message_can_be_deleted_without_naming_its_sealed_reactions()
    {
        var (a, b, chat) = await Encrypted();
        var message = await Send(a, chat);
        await Is(React(b, chat, message), HttpStatusCode.NoContent);
        await using var db = app.Db.NewContext();
        await db.Events.Where(e => e.MessageId == message).ExecuteDeleteAsync(Ct);
        Assert.Equal(1, await db.Messages.Where(m => m.Id == message).ExecuteDeleteAsync(Ct));
        Assert.False(await db.SealedReactions.AnyAsync(r => r.MessageId == message, Ct));
    }

    /// <summary>Seals <paramref name="content"/> as the page would for this stored message, at its revision, under a key of the test's own.</summary>
    private static (string Key, byte[] Sealed) SealedAs(Message m, string content)
    {
        static byte[] Framed(params string[] parts) => parts.SelectMany(p =>
        {
            var bytes = System.Text.Encoding.UTF8.GetBytes(p);
            var length = BitConverter.GetBytes(System.Net.IPAddress.HostToNetworkOrder(bytes.Length));
            return length.Concat(bytes);
        }).ToArray();
        var key = Enumerable.Repeat((byte)8, 32).ToArray();
        var plain = System.Text.Encoding.UTF8.GetBytes(content);
        var nonce = new byte[12];
        var cipher = new byte[plain.Length];
        var tag = new byte[16];
        using var aes = new System.Security.Cryptography.AesGcm(key, 16);
        aes.Encrypt(nonce, plain, cipher, tag, Framed(m.ConversationId.ToString(), m.SenderId.ToString(), m.ClientId.ToString(), "", m.KeyNumber.ToString()!, m.Revision.ToString()));
        return (Convert.ToBase64String(key), [.. nonce, .. cipher, .. tag]);
    }

    [Theory]
    [Trait("Requirement", "E2E-52")]
    [Trait("Requirement", "E2E-79")]
    [InlineData(0)]
    [InlineData(2)]
    public async Task A_report_opens_an_edited_message_at_its_revision_and_copies_its_words_and_nothing_of_its_files(int revision)
    {
        var (a, b, chat) = await Encrypted();
        var message = await Send(a, chat);
        for (var next = 1; next <= revision; next++) await Is(Edit(a, chat, message, next), HttpStatusCode.NoContent);
        await using var db = app.Db.NewContext();
        var stored = await db.Messages.AsNoTracking().SingleAsync(m => m.Id == message, Ct);
        var (key, sealedBytes) = SealedAs(stored, "{\"v\":1,\"text\":\"ảnh đây\",\"box\":\"c2VhbGVkLWZpbGUtbGlzdA==\"}");
        await db.Messages.Where(m => m.Id == message).ExecuteUpdateAsync(s => s.SetProperty(m => m.Ciphertext, sealedBytes), Ct);

        await Is(app.Call(HttpMethod.Post, "/api/reports", new { conversationId = chat, messageId = message, messageKey = key }, b.Cookie), HttpStatusCode.NoContent);
        var copy = (await db.Reports.AsNoTracking().SingleAsync(r => r.MessageId == message, Ct)).Copy;
        Assert.Equal("ảnh đây", JsonSerializer.Deserialize<List<Gom.Web.Social.ReportLine>>(copy)!.Single().Body);
        Assert.DoesNotContain("c2VhbGVkLWZpbGUtbGlzdA", copy);
    }

    private async Task<(bool Retired, bool DeviceKept)> Deleted(Keyed who)
    {
        await Is(app.Call(HttpMethod.Delete, "/api/me", new { gomId = who.User.GomId, password = AppFixture.Password }, who.Cookie), HttpStatusCode.NoContent);
        await using var db = app.Db.NewContext();
        return (await db.RetiredAccountKeys.AnyAsync(k => k.UserId == who.User.Id, Ct), await db.Devices.AnyAsync(d => d.Id == who.Device, Ct));
    }

    [Fact]
    [Trait("Requirement", "E2E-19")]
    public async Task Someone_who_only_reacted_or_only_made_a_key_step_leaves_their_public_keys_behind()
    {
        var (a, b, chat) = await Encrypted();
        var message = await Send(a, chat);
        await Is(React(b, chat, message), HttpStatusCode.NoContent);
        var (c, _, other) = await Keyed.Pair(app);
        await Is(c.Step(app, other, 1, [c.Device]), HttpStatusCode.NoContent);
        Assert.Equal((true, true), await Deleted(b));
        Assert.Equal((true, true), await Deleted(c));
    }

    [Fact]
    [Trait("Requirement", "E2E-19")]
    public async Task Someone_who_signed_nothing_leaves_no_keys_behind()
    {
        var (a, _, _) = await Keyed.Pair(app);
        Assert.Equal((false, false), await Deleted(a));
    }

    [Fact]
    [Trait("Requirement", "FRD-8")]
    public async Task After_an_unfriend_a_sealed_message_cannot_be_edited()
    {
        var (a, b, chat) = await Encrypted();
        var message = await Send(a, chat);
        await Is(app.Call(HttpMethod.Delete, $"/api/friends/{a.User.GomId}", cookie: b.Cookie), HttpStatusCode.NoContent);
        await Is(Edit(a, chat, message, 1), HttpStatusCode.Forbidden, "not_friends");
    }
}
