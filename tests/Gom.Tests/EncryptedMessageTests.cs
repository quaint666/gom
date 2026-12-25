using System.Net;
using System.Text.Json;
using Gom.Web.Data;
using Gom.Web.Keys;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;

namespace Gom.Tests;

/// <summary>Encrypted one-to-one messages, the server's part (docs/requirements.md, E2E). The bytes are stand-ins: the server reads none.</summary>
public class EncryptedMessageTests(EncryptionAppFixture app) : IClassFixture<EncryptionAppFixture>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static object Sealed(byte fill = 3, int keyNumber = 1) => new { keyNumber, ciphertext = Keyed.B64(48, fill), signature = Keyed.B64(64, fill) };

    private Task<HttpResponseMessage> Send(Keyed who, Guid chat, object? sealedWords, string? body = null, Guid? clientId = null, Guid? replyTo = null) =>
        app.Call(HttpMethod.Post, $"/api/conversations/{chat}/messages", new { clientId = (clientId ?? Guid.NewGuid()).ToString(), body, replyTo, @sealed = sealedWords }, who.Cookie);

    private static async Task<JsonElement> Ok(Task<HttpResponseMessage> call)
    {
        using var r = await call;
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return await AppFixture.Json(r);
    }

    private static async Task Is(Task<HttpResponseMessage> call, HttpStatusCode status, string? error = null)
    {
        using var r = await call;
        Assert.Equal(status, r.StatusCode);
        if (error is not null) Assert.Equal(error, (await AppFixture.Json(r)).GetProperty("error").GetString());
    }

    /// <summary>A pair whose chat has its first key step, both devices in it.</summary>
    private async Task<(Keyed A, Keyed B, Guid Chat)> Encrypted()
    {
        var (a, b, chat) = await Keyed.Pair(app);
        await Is(a.Step(app, chat, 1, [a.Device, b.Device]), HttpStatusCode.NoContent);
        return (a, b, chat);
    }

    private async Task<int> Numbered(Guid chat)
    {
        await using var db = app.Db.NewContext();
        return (int)await db.Conversations.Where(c => c.Id == chat).Select(c => c.LastSeq).SingleAsync(Ct);
    }

    [Fact]
    [Trait("Requirement", "E2E-38")]
    public async Task An_encrypted_message_is_stored_as_ciphertext_and_given_back_as_sent()
    {
        var (a, b, chat) = await Encrypted();
        var sent = await Ok(Send(a, chat, Sealed()));
        Assert.Equal("", sent.GetProperty("body").GetString());
        var read = (await Ok(app.Call(HttpMethod.Get, $"/api/conversations/{chat}/messages", cookie: b.Cookie))).GetProperty("messages")[0].GetProperty("sealed");
        Assert.Equal((1, a.Device, Keyed.B64(48, 3), Keyed.B64(64, 3)),
            (read.GetProperty("keyNumber").GetInt32(), read.GetProperty("device").GetGuid(), read.GetProperty("ciphertext").GetString(), read.GetProperty("signature").GetString()));
        await using var db = app.Db.NewContext();
        var stored = await db.Messages.SingleAsync(m => m.ConversationId == chat, Ct);
        Assert.Equal(("", 1, (Guid?)a.Device), (stored.Body, stored.KeyNumber, stored.DeviceId));
    }

    [Fact]
    [Trait("Requirement", "E2E-38")]
    public async Task Readable_words_and_stickers_are_refused_once_a_chat_has_keys()
    {
        var (a, _, chat) = await Encrypted();
        await Is(Send(a, chat, null, "chào"), HttpStatusCode.Conflict, "chat_encrypted");
        await Is(app.Call(HttpMethod.Post, $"/api/conversations/{chat}/messages", new { clientId = Guid.NewGuid().ToString(), sticker = "1f600" }, a.Cookie), HttpStatusCode.Conflict, "chat_encrypted");
        await Is(Send(a, chat, Sealed(), "chào"), HttpStatusCode.BadRequest, "invalid_message");
        Assert.Equal(0, await Numbered(chat));
    }

    [Fact]
    [Trait("Requirement", "E2E-39")]
    public async Task A_message_under_another_key_number_or_from_a_device_outside_the_keys_is_refused_and_takes_no_number()
    {
        var (a, b, chat) = await Encrypted();
        await Is(Send(a, chat, Sealed(keyNumber: 2)), HttpStatusCode.Conflict, "keys_stale");
        var second = await b.Another(app);
        await Is(Send(second, chat, Sealed()), HttpStatusCode.Conflict, "keys_stale");
        await Is(second.Step(app, chat, 2, [a.Device, b.Device, second.Device]), HttpStatusCode.NoContent);
        await Is(Send(a, chat, Sealed()), HttpStatusCode.Conflict, "keys_stale");
        Assert.Equal(0, await Numbered(chat));
        await Ok(Send(second, chat, Sealed(keyNumber: 2)));
        Assert.Equal(1, await Numbered(chat));
    }

    [Fact]
    [Trait("Requirement", "E2E-39")]
    public async Task Nothing_is_sent_while_a_removed_device_is_still_in_the_keys()
    {
        var (a, b, chat) = await Keyed.Pair(app);
        var second = await b.Another(app);
        await Is(a.Step(app, chat, 1, [a.Device, b.Device, second.Device]), HttpStatusCode.NoContent);
        await Is(app.Call(HttpMethod.Delete, "/api/session", cookie: second.Cookie), HttpStatusCode.NoContent);
        await Is(Send(a, chat, Sealed()), HttpStatusCode.Conflict, "keys_stale");
        await Is(a.Step(app, chat, 2, [a.Device, b.Device]), HttpStatusCode.NoContent);
        await Ok(Send(a, chat, Sealed(keyNumber: 2)));
    }

    [Fact]
    [Trait("Requirement", "E2E-39")]
    public async Task A_sealed_message_into_a_chat_without_keys_is_refused()
    {
        var (a, _, chat) = await Keyed.Pair(app);
        await Is(Send(a, chat, Sealed()), HttpStatusCode.Conflict, "keys_stale");
        Assert.Equal(0, await Numbered(chat));
    }

    [Fact]
    [Trait("Requirement", "E2E-40")]
    public async Task Files_are_refused_into_an_encrypted_chat_forwarded_ones_too()
    {
        var (a, _, chat) = await Encrypted();
        await Is(app.CallBytes(HttpMethod.Post, $"/api/conversations/{chat}/attachments?name=a.txt", [1, 2, 3], a.Cookie), HttpStatusCode.Conflict, "chat_encrypted");
        await Is(app.Call(HttpMethod.Post, $"/api/conversations/{chat}/attachments/copy", new { from = Guid.NewGuid() }, a.Cookie), HttpStatusCode.Conflict, "chat_encrypted");
    }

    [Fact]
    [Trait("Requirement", "E2E-41")]
    public async Task No_message_of_an_encrypted_chat_is_edited_and_taking_one_back_erases_it()
    {
        var (a, b, chat) = await Keyed.Pair(app);
        var older = (await Ok(Send(a, chat, null, "trước"))).GetProperty("id").GetGuid();
        await Is(a.Step(app, chat, 1, [a.Device, b.Device]), HttpStatusCode.NoContent);
        var newer = (await Ok(Send(a, chat, Sealed()))).GetProperty("id").GetGuid();
        foreach (var message in new[] { older, newer })
            await Is(app.Call(HttpMethod.Patch, $"/api/conversations/{chat}/messages/{message}", new { body = "sau" }, a.Cookie), HttpStatusCode.BadRequest, "not_editable");

        await Is(app.Call(HttpMethod.Delete, $"/api/conversations/{chat}/messages/{newer}", cookie: a.Cookie), HttpStatusCode.NoContent);
        await using var db = app.Db.NewContext();
        var gone = await db.Messages.SingleAsync(m => m.Id == newer, Ct);
        Assert.Equal((null, null, (int?)1), (gone.Ciphertext, gone.Signature, gone.KeyNumber));
    }

    [Fact]
    [Trait("Requirement", "E2E-42")]
    public async Task The_list_and_a_quote_carry_the_whole_encrypted_message()
    {
        var (a, b, chat) = await Encrypted();
        var clientId = Guid.NewGuid();
        var first = (await Ok(Send(a, chat, Sealed(), clientId: clientId))).GetProperty("id").GetGuid();
        var last = (await Ok(app.Call(HttpMethod.Get, "/api/conversations", cookie: b.Cookie))).EnumerateArray()
            .Single(c => c.GetProperty("id").GetGuid() == chat).GetProperty("lastMessage");
        Assert.Equal((clientId, Keyed.B64(48, 3)), (last.GetProperty("clientId").GetGuid(), last.GetProperty("sealed").GetProperty("ciphertext").GetString()));

        var quote = (await Ok(Send(b, chat, Sealed(4), replyTo: first))).GetProperty("reply");
        Assert.Equal((clientId, Keyed.B64(48, 3)), (quote.GetProperty("clientId").GetGuid(), quote.GetProperty("sealed").GetProperty("ciphertext").GetString()));
    }

    [Fact]
    [Trait("Requirement", "E2E-42")]
    public async Task A_notification_of_an_encrypted_message_says_only_that_there_is_one()
    {
        var (a, b, chat) = await Encrypted();
        using var browser = new FakeBrowser();
        await Is(app.Call(HttpMethod.Put, "/api/push", browser.Subscription(), b.Cookie), HttpStatusCode.NoContent);
        await Ok(Send(a, chat, Sealed()));
        var note = browser.Read((await app.Push.Next(browser.Endpoint)).Body);
        Assert.Equal("Tin nhắn mới", note.GetProperty("body").GetString());
        Assert.DoesNotContain(Keyed.B64(48, 3), note.GetRawText());
    }

    [Fact]
    [Trait("Requirement", "E2E-43")]
    public async Task With_an_encrypted_message_stored_the_server_does_not_start_with_encryption_off()
    {
        var (a, _, chat) = await Encrypted();
        await Ok(Send(a, chat, Sealed()));
        var scopes = app.Factory.Services.GetRequiredService<IServiceScopeFactory>();
        EncryptionSwitchStartup Startup(bool on) => new(scopes, Options.Create(new EncryptionOptions { Enabled = on }), NullLogger<EncryptionSwitchStartup>.Instance);
        await Assert.ThrowsAsync<InvalidOperationException>(() => Startup(false).StartAsync(Ct));
        await Startup(true).StartAsync(Ct);
    }

    [Fact]
    [Trait("Requirement", "E2E-19")]
    public async Task Someone_who_sent_encrypted_messages_leaves_their_public_keys_behind_retired()
    {
        var (a, b, chat) = await Encrypted();
        await Ok(Send(a, chat, Sealed()));
        await Is(app.Call(HttpMethod.Delete, "/api/me", new { gomId = a.User.GomId, password = AppFixture.Password }, a.Cookie), HttpStatusCode.NoContent);
        await using var db = app.Db.NewContext();
        Assert.Equal(1, (await db.RetiredAccountKeys.SingleAsync(k => k.UserId == a.User.Id, Ct)).Generation);
        Assert.NotNull((await db.Devices.SingleAsync(d => d.Id == a.Device, Ct)).RetiredAt);
        Assert.False(await db.AccountKeys.AnyAsync(k => k.UserId == a.User.Id, Ct));
        Assert.False(await db.KeyBackups.AnyAsync(k => k.UserId == a.User.Id, Ct));
        var theirs = (await b.ChatKeys(app, chat)).GetProperty("people").EnumerateArray().Single(p => p.GetProperty("id").GetGuid() == a.User.Id);
        Assert.Single(theirs.GetProperty("retiredKeys").EnumerateArray());
    }
}
