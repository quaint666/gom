using System.Net;
using Microsoft.EntityFrameworkCore;

namespace Gom.Tests;

/// <summary>What must send nothing (docs/requirements.md, NOT): what the other test files leave open.</summary>
public class QuietPushSpecTests(PushFixture app) : IClassFixture<PushFixture>
{
    [Fact]
    [Trait("Requirement", "NOT-4")]
    public async Task An_edit_a_reaction_a_notice_and_a_change_of_colour_send_no_notification()
    {
        var (a, ca) = await app.Member();
        var (b, cb) = await app.Member();
        var (c, _) = await app.Member();
        await app.Befriend(a, b);
        await app.Befriend(a, c);
        using var phone = new FakeBrowser();
        using (var on = await app.Call(HttpMethod.Put, "/api/push", phone.Subscription(null), cb)) Assert.Equal(HttpStatusCode.NoContent, on.StatusCode);
        Guid group, message;
        using (var made = await app.Call(HttpMethod.Post, "/api/conversations/group", new { title = "Nhà", members = new[] { b.GomId } }, ca)) group = (await AppFixture.Json(made)).GetProperty("id").GetGuid();
        async Task<Guid> Say(string words)
        {
            using var sent = await app.Call(HttpMethod.Post, $"/api/conversations/{group}/messages", new { clientId = Guid.NewGuid(), body = words }, ca);
            return (await AppFixture.Json(sent)).GetProperty("id").GetGuid();
        }
        message = await Say("một");
        await app.Push.Next(phone.Endpoint);

        foreach (var (method, path, body) in new (HttpMethod, string, object)[]
        {
            (HttpMethod.Patch, $"/api/conversations/{group}/messages/{message}", new { body = "một, đã sửa" }),
            (HttpMethod.Put, $"/api/conversations/{group}/messages/{message}/reaction", new { emoji = "👍" }),
            (HttpMethod.Post, $"/api/conversations/{group}/members", new { gomId = c.GomId }),   // leaves a notice
            (HttpMethod.Put, $"/api/conversations/{group}/look", new { palette = "troi", pattern = (string?)null }),
        })
        {
            using var r = await app.Call(method, path, body, ca);
            Assert.True(r.IsSuccessStatusCode, $"{method} {path}: {(int)r.StatusCode}");
        }
        // The queue keeps its order: the very next thing heard is the next message, so the four above sent nothing.
        await Say("hai");
        var next = phone.Read((await app.Push.Next(phone.Endpoint, 1)).Body);
        Assert.EndsWith("hai", next.GetProperty("body").GetString());
    }
}

/// <summary>What must not be kept (CAL).</summary>
public class CallMemorySpecTests(AppFixture app) : IClassFixture<AppFixture>
{
    [Fact]
    [Trait("Requirement", "CAL-5")]
    public async Task A_calls_offer_is_in_no_table_of_the_database()
    {
        var (a, ca) = await app.Member();
        var (b, cb) = await app.Member();
        await app.Befriend(a, b);
        var chat = await app.OpenChat(ca, b.GomId);
        var ct = TestContext.Current.CancellationToken;
        var sockets = app.Factory.Server.CreateWebSocketClient();
        sockets.ConfigureRequest = r => { r.Headers["Cookie"] = $"__Host-gom={cb}"; r.Headers["Origin"] = AppFixture.Origin; };
        using var page = await sockets.ConnectAsync(new Uri("ws://localhost/ws?calls=1"), ct);
        await page.ReceiveAsync(new byte[4096], ct);   // ready: their page takes calls
        const string mark = "s=only-in-memory";
        using (var started = await app.Call(HttpMethod.Post, "/api/calls", new { conversationId = chat, clientId = Guid.NewGuid(), sdp = $"v=0\r\n{mark}\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n", v = Gom.Web.Chat.CallEndpoints.ProtocolVersion }, ca))
            Assert.Equal(HttpStatusCode.OK, started.StatusCode);

        await using var db = app.Db.NewContext();
        var tables = await db.Database.SqlQuery<string>($"SELECT tablename AS \"Value\" FROM pg_tables WHERE schemaname = 'public'").ToListAsync(ct);
        Assert.Contains("calls", tables);
        foreach (var table in tables)
        {
#pragma warning disable EF1002 // a table name read from the database itself
            var holds = await db.Database.SqlQueryRaw<int>($"SELECT count(*)::int AS \"Value\" FROM \"{table}\" t WHERE t::text LIKE '%only-in-memory%'").ToListAsync(ct);
#pragma warning restore EF1002
            Assert.True(holds.Single() == 0, $"{table} holds the offer");
        }
    }
}
