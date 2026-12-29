using System.Text;
using System.Security.Cryptography;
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
    [Trait("Requirement", "E2E-38")]
    public async Task Readable_words_and_files_are_refused_in_a_one_to_one_chat_before_it_has_keys()
    {
        var (a, _, chat) = await Keyed.Pair(app);
        await Is(Send(a, chat, null, "chào"), HttpStatusCode.Conflict, "chat_encrypted");
        await Is(app.CallBytes(HttpMethod.Post, $"/api/conversations/{chat}/attachments?name=a.txt", [1], a.Cookie), HttpStatusCode.Conflict, "chat_encrypted");
        Assert.Equal(0, await Numbered(chat));
    }

    /// <summary>A message sent in this chat before encryption was turned on.</summary>
    private async Task<Guid> Older(Keyed who, Guid chat)
    {
        await using var db = app.Db.NewContext();
        var message = new Message { Id = Guid.CreateVersion7(), ConversationId = chat, Seq = 1, SenderId = who.User.Id, ClientId = Guid.NewGuid(), Body = "trước", CreatedAt = app.Clock.Now };
        db.Messages.Add(message);
        await db.Conversations.Where(c => c.Id == chat).ExecuteUpdateAsync(s => s.SetProperty(c => c.LastSeq, 1), Ct);
        await db.SaveChangesAsync(Ct);
        return message.Id;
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
    public async Task Readable_words_never_edit_a_message_of_an_encrypted_chat_and_taking_one_back_erases_it()
    {
        var (a, b, chat) = await Keyed.Pair(app);
        var older = await Older(a, chat);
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

    /// <summary>What one browser at <paramref name="level"/> is pushed for an encrypted message, after <paramref name="first"/>.</summary>
    private async Task<JsonElement> Pushed(string level, Func<Keyed, Guid, Task>? first = null)
    {
        var (a, b, chat) = await Encrypted();
        using var browser = new FakeBrowser();
        await Is(app.Call(HttpMethod.Put, "/api/push", browser.Subscription(level), b.Cookie), HttpStatusCode.NoContent);
        if (first is not null) await first(b, chat);
        await Ok(Send(a, chat, Sealed()));
        return browser.Read((await app.Push.Next(browser.Endpoint)).Body);
    }

    [Fact]
    [Trait("Requirement", "E2E-42")]
    public async Task The_push_of_an_encrypted_message_carries_no_words()
    {
        var note = await Pushed("words");
        Assert.Equal("Tin nhắn mới", note.GetProperty("body").GetString());
        Assert.DoesNotContain(Keyed.B64(48, 3), note.GetRawText());
    }

    [Fact]
    [Trait("Requirement", "E2E-62")]
    public async Task A_browser_at_words_is_asked_to_show_the_words_it_opens()
    {
        var open = (await Pushed("words")).GetProperty("sealed");
        Assert.Equal((100, "Đã gửi 1 nhãn dán"), (open.GetProperty("chars").GetInt32(), open.GetProperty("sticker").GetString()));
    }

    [Theory]
    [Trait("Requirement", "E2E-62")]
    [InlineData("name")]
    [InlineData("nothing")]
    public async Task A_browser_below_words_is_not_asked_to(string level) => Assert.False(Asked(await Pushed(level)));

    private static bool Asked(JsonElement note) => note.TryGetProperty("sealed", out var open) && open.ValueKind != JsonValueKind.Null;

    [Fact]
    [Trait("Requirement", "E2E-62")]
    public async Task A_chat_whose_words_are_hidden_is_not_to_be_opened_for_a_notification()
    {
        var note = await Pushed("words", (b, chat) => Is(app.Call(HttpMethod.Put, $"/api/conversations/{chat}/words-hidden", new { on = true }, b.Cookie), HttpStatusCode.NoContent));
        Assert.False(Asked(note));
    }

    private const string Words = "vHfwbE9xVYYbPzQXT+jFFrnwC5qi2TvsOSv4N+l7NrpSU0oBIPHld3c1z6aqQbPE0Q0q3HeJcd8=";
    private const string Key = "dYYffnkrezy526Z7XyN+6w3XixDCfjhq8mnpqb7smBw=";
    private static readonly Guid VectorChat = Guid.Parse("11111111-1111-1111-1111-111111111111");
    private static readonly Guid VectorSender = Guid.Parse("22222222-2222-2222-2222-222222222222");
    private static readonly Guid VectorClient = Guid.Parse("33333333-3333-3333-3333-333333333333");

    /// <summary>What a sender with a client of their own can seal, and the page opens and shows (Scripts/e2e/envelope.ts `read`).</summary>
    public static TheoryData<string, string> ShownByThePage => new()
    {
        { "{\"v\":1,\"text\":\"xin chào \\ud800\"}", "xin chào \uFFFD" },
        { "{\"v\":1,\"text\":\"xin chào \\udc00!\"}", "xin chào \uFFFD!" },
        { "{\"v\":1,\"text\":\"\\ud83d\\ude00 \\\\ud800\"}", "\U0001F600 \\ud800" },
        { "\uFEFF{\"v\":1,\"text\":\"xin chào\"}", "xin chào" },
        { "{\"v\":1,\"text\":\"xin chào\",\"x\":" + new string('[', 100) + new string(']', 100) + "}", "xin chào" },
    };

    [Theory]
    [MemberData(nameof(ShownByThePage))]
    [Trait("Requirement", "E2E-52")]
    public void A_message_the_page_can_show_is_read_when_reported(string plain, string words)
    {
        var message = new Message { ConversationId = VectorChat, SenderId = VectorSender, ClientId = VectorClient, KeyNumber = 1 };
        var key = Convert.FromBase64String(Key);
        var bytes = Encoding.UTF8.GetBytes(plain);
        var (nonce, cipher, tag) = (new byte[12], new byte[bytes.Length], new byte[16]);
        var bound = new[] { VectorChat.ToString(), VectorSender.ToString(), VectorClient.ToString(), "", "1", "0" }.SelectMany(part =>
        {
            var utf8 = Encoding.UTF8.GetBytes(part);
            return BitConverter.GetBytes(System.Net.IPAddress.HostToNetworkOrder(utf8.Length)).Concat(utf8);
        }).ToArray();
        using (var aes = new AesGcm(key, 16)) aes.Encrypt(nonce, bytes, cipher, tag, bound);
        message.Ciphertext = [.. nonce, .. cipher, .. tag];

        Assert.Equal(new Opened(words, false), ReportedMessage.Open(message, key));
    }

    // no requirement: the page's format and the server's reading of a reported message agree
    [Fact]
    public void A_message_the_page_sealed_opens_on_the_server_with_its_own_key_and_no_other()
    {
        var message = new Message { ConversationId = VectorChat, SenderId = VectorSender, ClientId = VectorClient, KeyNumber = 1, Ciphertext = Convert.FromBase64String(Words) };
        Assert.Equal(new Opened("chào Bình", false), ReportedMessage.Open(message, Convert.FromBase64String(Key)));
        Assert.Null(ReportedMessage.Open(message, new byte[32]));
        message.ClientId = Guid.NewGuid();
        Assert.Null(ReportedMessage.Open(message, Convert.FromBase64String(Key)));
    }

    [Fact]
    [Trait("Requirement", "E2E-52")]
    public async Task A_report_of_an_encrypted_message_needs_its_key_and_shows_the_owner_that_message_only()
    {
        var (a, b, chat) = await Encrypted();
        await Ok(Send(a, chat, Sealed()));
        var reported = (await Ok(Send(a, chat, Sealed(5)))).GetProperty("id").GetGuid();
        await Is(app.Call(HttpMethod.Post, "/api/reports", new { conversationId = chat, messageId = reported }, b.Cookie), HttpStatusCode.BadRequest, "invalid_report");
        await Is(app.Call(HttpMethod.Post, "/api/reports", new { conversationId = chat, messageId = reported, messageKey = Keyed.B64(32, 1) }, b.Cookie), HttpStatusCode.BadRequest, "invalid_report");
        await using var db = app.Db.NewContext();
        Assert.False(await db.Reports.AnyAsync(r => r.MessageId == reported, Ct));

        // Bytes that do open: the page's own, put where this message is.
        await db.Messages.Where(m => m.Id == reported).ExecuteUpdateAsync(s => s.SetProperty(m => m.Ciphertext, Convert.FromBase64String(Words)), Ct);
        var key = KeyFor(await db.Messages.AsNoTracking().SingleAsync(m => m.Id == reported, Ct), out var sealedBytes);
        await db.Messages.Where(m => m.Id == reported).ExecuteUpdateAsync(s => s.SetProperty(m => m.Ciphertext, sealedBytes), Ct);
        await Is(app.Call(HttpMethod.Post, "/api/reports", new { conversationId = chat, messageId = reported, messageKey = key }, b.Cookie), HttpStatusCode.NoContent);

        var copy = (await db.Reports.AsNoTracking().SingleAsync(r => r.MessageId == reported, Ct)).Copy;
        var lines = JsonSerializer.Deserialize<List<Gom.Web.Social.ReportLine>>(copy)!;
        Assert.Equal([("", false, true), ("đã báo cáo", true, false)], lines.Select(l => (l.Body, l.Reported, l.Encrypted)));
    }

    /// <summary>Seals "đã báo cáo" as the page would for this stored message, under a key of the test's own.</summary>
    private static string KeyFor(Message m, out byte[] sealedBytes)
    {
        static byte[] Framed(params string[] parts) => parts.SelectMany(p =>
        {
            var bytes = System.Text.Encoding.UTF8.GetBytes(p);
            var length = BitConverter.GetBytes(System.Net.IPAddress.HostToNetworkOrder(bytes.Length));
            return length.Concat(bytes);
        }).ToArray();
        var key = Enumerable.Repeat((byte)8, 32).ToArray();
        var plain = System.Text.Encoding.UTF8.GetBytes("{\"v\":1,\"text\":\"đã báo cáo\"}");
        var nonce = new byte[12];
        var cipher = new byte[plain.Length];
        var tag = new byte[16];
        using var aes = new System.Security.Cryptography.AesGcm(key, 16);
        aes.Encrypt(nonce, plain, cipher, tag, Framed(m.ConversationId.ToString(), m.SenderId.ToString(), m.ClientId.ToString(), "", m.KeyNumber.ToString()!, "0"));
        sealedBytes = [.. nonce, .. cipher, .. tag];
        return Convert.ToBase64String(key);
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
