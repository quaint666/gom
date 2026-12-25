using System.Buffers.Binary;
using System.Collections.Concurrent;
using System.Net;
using System.Text.RegularExpressions;
using Gom.Web.Auth;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Gom.Tests;

/// <summary>
/// Security and privacy, by what it must do (docs/requirements.md, SEC). Every test carries the requirement it shows. These are what
/// the other test files leave open: the rules said of *every* address, and what must stay unchanged or unsaid. An address added later
/// is taken in by itself.
/// </summary>
public class SecuritySpecTests(AppFixture app) : IClassFixture<AppFixture>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    /// <summary>Everything the database holds, one mark per table: equal marks mean nothing was written, added or taken away. What keeps a
    /// session alive (when it was last seen, when it ends) is left out, the one thing a read may move.</summary>
    private async Task<Dictionary<string, string>> Everything()
    {
        await using var db = app.Db.NewContext();
        var tables = await db.Database.SqlQuery<string>($"SELECT tablename AS \"Value\" FROM pg_tables WHERE schemaname = 'public'").ToListAsync(Ct);
        var marks = new Dictionary<string, string>();
        foreach (var table in tables)
        {
            var row = table == "sessions" ? "(to_jsonb(t) - 'last_seen_at' - 'expires_at')::text" : "t::text";
#pragma warning disable EF1002 // a table name read from the database itself
            marks[table] = (await db.Database.SqlQueryRaw<string>($"SELECT coalesce(md5(string_agg({row}, '|' ORDER BY {row})), '') AS \"Value\" FROM \"{table}\" t").ToListAsync(Ct)).Single();
#pragma warning restore EF1002
        }
        return marks;
    }

    private IEnumerable<(string Method, string Route)> Addresses() =>
        app.Factory.Services.GetRequiredService<EndpointDataSource>().Endpoints.OfType<RouteEndpoint>()
            .Where(e => e.RoutePattern.RawText is { } raw && raw.StartsWith("/api", StringComparison.Ordinal))
            .SelectMany(e => (e.Metadata.GetMetadata<HttpMethodMetadata>()?.HttpMethods ?? ["GET"]).Select(m => (m, e.RoutePattern.RawText!)));

    private static string Fill(string route, Func<string, string, string> value) =>
        Regex.Replace(route, @"\{(\w+)(:[^}]*)?\}", m => value(m.Groups[1].Value, m.Groups[2].Value));

    private sealed record Home(Gom.Web.Data.User A, string CA, Gom.Web.Data.User B, string CB, Guid Chat, Guid Group, Guid Message, Guid File);

    /// <summary>Two friends with a chat that holds a message and a file, and a group.</summary>
    private async Task<Home> Lived()
    {
        var (a, ca) = await app.Member();
        var (b, cb) = await app.Member();
        await app.Befriend(a, b);
        var chat = await app.OpenChat(ca, b.GomId);
        Guid file, message, group;
        using (var r = await app.CallBytes(HttpMethod.Post, $"/api/conversations/{chat}/attachments?name=a.txt", "xin chào"u8.ToArray(), ca)) file = (await AppFixture.Json(r)).GetProperty("id").GetGuid();
        using (var r = await app.Call(HttpMethod.Post, $"/api/conversations/{chat}/messages", new { clientId = Guid.NewGuid(), body = "chào", attachments = new[] { file } }, ca))
        {
            Assert.Equal(HttpStatusCode.OK, r.StatusCode);
            await using var db = app.Db.NewContext();
            message = await db.Messages.Where(m => m.ConversationId == chat).Select(m => m.Id).SingleAsync(Ct);
        }
        using (var r = await app.Call(HttpMethod.Post, "/api/conversations/group", new { title = "Nhà", members = new[] { b.GomId } }, ca)) group = (await AppFixture.Json(r)).GetProperty("id").GetGuid();
        return new Home(a, ca, b, cb, chat, group, message, file);
    }

    [Theory]
    [Trait("Requirement", "SEC-2")]
    [InlineData("https://evil.example")]
    [InlineData(null)]
    public async Task Every_address_that_changes_something_refuses_another_sites_page(string? origin)
    {
        var (_, owner) = await app.Owner();
        var changes = Addresses().Where(a => a.Method != "GET").ToList();
        Assert.NotEmpty(changes);
        var before = await Everything();
        var taken = new List<string>();
        foreach (var (method, route) in changes)
        {
            var path = Fill(route, (_, kind) => kind.Contains("guid") ? Guid.NewGuid().ToString() : "someone");
            using var r = await app.Call(new HttpMethod(method), path, new { }, owner, origin);
            if (r.StatusCode != HttpStatusCode.Forbidden || !(await r.Content.ReadAsStringAsync(Ct)).Contains("bad_origin")) taken.Add($"{method} {route}: {(int)r.StatusCode}");
        }
        Assert.Empty(taken);
        Assert.Equal(before, await Everything());
    }

    [Fact]
    [Trait("Requirement", "SEC-3")]
    public async Task Reading_every_address_changes_nothing()
    {
        var h = await Lived();
        var (_, owner) = await app.Owner();
        app.Clock.Advance(TimeSpan.FromDays(2));   // far enough that a read slides the session, as it may
        var invite = await app.NewInviteToken();
        // Something of each kind to read: a picture in the chat, a profile picture, a cover, a reset link.
        var jpeg = TestImages.Jpeg(300, 200);
        Guid picture, avatar, cover;
        string reset;
        using (var r = await app.CallBytes(HttpMethod.Post, $"/api/conversations/{h.Chat}/attachments?name=a.jpg", jpeg, h.CA, "image/jpeg")) picture = (await AppFixture.Json(r)).GetProperty("id").GetGuid();
        using (var r = await app.Call(HttpMethod.Post, $"/api/conversations/{h.Chat}/messages", new { clientId = Guid.NewGuid(), body = "ảnh", attachments = new[] { picture } }, h.CA)) Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        using (var r = await app.CallBytes(HttpMethod.Put, "/api/me/avatar", jpeg, h.CB, "image/jpeg")) avatar = (await AppFixture.Json(r)).GetProperty("avatar").GetGuid();
        using (var r = await app.CallBytes(HttpMethod.Put, "/api/me/cover", jpeg, h.CB, "image/jpeg")) cover = (await AppFixture.Json(r)).GetProperty("cover").GetGuid();
        using (var r = await app.Call(HttpMethod.Post, $"/api/users/{h.B.GomId}/reset-link", cookie: owner)) reset = (await AppFixture.Json(r)).GetProperty("token").GetString()!;
        var reads = Addresses().Where(a => a.Method == "GET").ToList();
        var before = await Everything();
        var answered = new HashSet<string>();
        foreach (var (_, route) in reads)
            foreach (var (cookie, chat) in new[] { (h.CA, h.Chat), (h.CB, h.Chat), (h.CA, h.Group), (owner, h.Chat) })
            {
                var path = Fill(route, (name, kind) => name switch
                {
                    "gomId" => h.B.GomId,
                    "userId" => h.B.Id.ToString(),
                    "avatarId" => avatar.ToString(),
                    "coverId" => cover.ToString(),
                    _ when route.StartsWith("/api/attachments", StringComparison.Ordinal) => (route.EndsWith("/thumb", StringComparison.Ordinal) ? picture : h.File).ToString(),
                    _ when route.StartsWith("/api/users", StringComparison.Ordinal) || route.StartsWith("/api/people", StringComparison.Ordinal) => h.B.Id.ToString(),
                    _ when kind.Contains("guid") => chat.ToString(),
                    _ => "someone",
                });
                if (route == "/api/join") path += "#" + invite;
                if (route == "/api/reset") path += "#" + reset;
                if (route.EndsWith("/search", StringComparison.Ordinal)) path += "?q=ch%C3%A0o";
                if (route.EndsWith("/media", StringComparison.Ordinal)) path += "?kind=file";
                using var r = await app.Call(HttpMethod.Get, path, cookie: cookie);
                if (r.IsSuccessStatusCode) answered.Add(route);
            }
        Assert.Equal(before, await Everything());
        // Every address answered somebody, so each was really read, except those that need what this server has not got here (a call,
        // a sticker, push keys). A new address that is not answered lands in this list and fails until it is read too.
        Assert.Equal(
            ["/api/calls/{id:guid}", "/api/push/", "/api/push/notice", "/api/stickers/{id:guid}", "/api/stickers/{id:guid}/pack"],
            reads.Select(r => r.Route).Where(r => !answered.Contains(r)).Order(StringComparer.Ordinal));
    }

    [Fact]
    [Trait("Requirement", "SEC-4")]
    public async Task Someone_outside_a_conversation_gets_nothing_from_any_of_its_addresses()
    {
        var h = await Lived();
        var (_, stranger) = await app.Member();
        var inside = Addresses().Where(a => a.Route.StartsWith("/api/conversations/{", StringComparison.Ordinal)).ToList();
        Assert.NotEmpty(inside);
        var before = await Everything();
        var let = new List<string>();
        foreach (var chat in new[] { h.Chat, h.Group })
            foreach (var (method, route) in inside)
            {
                var path = Fill(route, (name, kind) => name == "id" ? chat.ToString() : kind.Contains("guid") ? h.Message.ToString() : h.B.GomId);
                using var r = await app.Call(new HttpMethod(method), path, method is "GET" or "DELETE" ? null : new { clientId = Guid.NewGuid(), body = "lọt vào", on = true, gomId = h.B.GomId }, stranger);
                if (r.IsSuccessStatusCode) let.Add($"{method} {route}: {(int)r.StatusCode}");
            }
        Assert.Empty(let);
        Assert.Equal(before, await Everything());
    }

    [Theory]
    [Trait("Requirement", "SEC-7")]
    [InlineData("'); DROP TABLE messages; --")]
    [InlineData("\" OR \"1\"=\"1")]
    [InlineData("100% _chắc_ \\ {0}")]
    public async Task Words_that_look_like_a_query_are_kept_and_searched_as_words(string words)
    {
        var h = await Lived();
        using (var sent = await app.Call(HttpMethod.Post, $"/api/conversations/{h.Chat}/messages", new { clientId = Guid.NewGuid(), body = words }, h.CA)) Assert.Equal(HttpStatusCode.OK, sent.StatusCode);
        await using var db = app.Db.NewContext();
        Assert.Equal(words, await db.Messages.Where(m => m.ConversationId == h.Chat).OrderByDescending(m => m.Seq).Select(m => m.Body).FirstAsync(Ct));
        using var found = await app.Call(HttpMethod.Get, $"/api/conversations/{h.Chat}/search?q={Uri.EscapeDataString(words)}", cookie: h.CA);
        Assert.Equal(HttpStatusCode.OK, found.StatusCode);
        Assert.Single((await AppFixture.Json(found)).GetProperty("results").EnumerateArray());
    }

    [Fact]
    [Trait("Requirement", "SEC-7")]
    public async Task A_nul_in_words_a_name_or_a_title_never_reaches_the_database()
    {
        var h = await Lived();
        const string nul = "a\u0000b";
        foreach (var (method, path, body) in new (HttpMethod, string, object)[]
        {
            (HttpMethod.Post, $"/api/conversations/{h.Chat}/messages", new { clientId = Guid.NewGuid(), body = nul }),
            (HttpMethod.Put, "/api/me/display-name", new { displayName = nul }),
            (HttpMethod.Post, "/api/conversations/group", new { title = nul, members = new[] { h.B.GomId } }),
            (HttpMethod.Post, "/api/contact", new { body = nul }),
        })
        {
            using var r = await app.Call(method, path, body, h.CA);
            Assert.True((int)r.StatusCode < 500, $"{method} {path}: {(int)r.StatusCode}");
        }
    }

    [Fact]
    [Trait("Requirement", "SEC-10")]
    public void A_password_is_stored_with_PBKDF2_HMAC_SHA512_at_600000_rounds()
    {
        using var shipped = new WebApplicationFactory<Program>();
        var rounds = shipped.Services.GetRequiredService<IConfiguration>().GetValue<int>("Auth:PasswordIterations");
        var hash = Convert.FromBase64String(new PasswordService(rounds).Hash("correct horse battery"));
        Assert.Equal(1, hash[0]);                                                        // the framework's version 3 layout
        Assert.Equal(2u, BinaryPrimitives.ReadUInt32BigEndian(hash.AsSpan(1)));          // HMAC-SHA512
        Assert.Equal(600_000u, BinaryPrimitives.ReadUInt32BigEndian(hash.AsSpan(5)));
    }

    private sealed class Capture : ILoggerProvider, ILogger
    {
        public readonly ConcurrentQueue<(LogLevel Level, string Text)> Lines = new();
        public ILogger CreateLogger(string categoryName) => this;
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;
        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter) =>
            Lines.Enqueue((logLevel, formatter(state, exception) + exception));
        public void Dispose() { }
    }

    private WebApplicationFactory<Program> Listened(Capture capture) => app.Factory.WithWebHostBuilder(b => b.ConfigureLogging(l => l.AddProvider(capture)));

    [Fact]
    [Trait("Requirement", "SEC-18")]
    public async Task The_data_check_warns_of_a_broken_conversation_and_leaves_it_as_it_is()
    {
        var h = await Lived();
        await using var db = app.Db.NewContext();
        await db.Database.ExecuteSqlAsync($"UPDATE conversations SET last_seq = 0 WHERE id = {h.Chat}", Ct);
        try
        {
            // The announcement channel is made at start once there is an owner: made now, or whether starting changes the table
            // would depend on which tests ran before.
            await Gom.Web.Chat.Announcements.EnsureAsync(db, app.Clock, Ct);
            var before = await Everything();
            var capture = new Capture();
            await using var factory = Listened(capture);
            using var client = factory.CreateClient();   // the check runs as the app starts
            bool Warned() => capture.Lines.Any(l => l.Level == LogLevel.Warning && l.Text.StartsWith("Data check: 1 conversations where a message is numbered past", StringComparison.Ordinal));
            for (var i = 0; i < 100 && !Warned(); i++) await Task.Delay(50, Ct);
            Assert.True(Warned());
            Assert.Equal(before["conversations"], (await Everything())["conversations"]);
        }
        finally { await db.Database.ExecuteSqlAsync($"UPDATE conversations SET last_seq = 1 WHERE id = {h.Chat}", CancellationToken.None); }
    }

    [Fact]
    [Trait("Requirement", "SEC-19")]
    public async Task The_log_holds_no_words_names_passwords_or_addresses()
    {
        var capture = new Capture();
        await using var factory = Listened(capture);
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false, BaseAddress = new Uri(AppFixture.Origin) });
        var (a, _) = await app.Member();
        var (b, _) = await app.Member();
        await app.Befriend(a, b);
        const string address = "203.0.113.77", words = "bí mật của nhà", wrong = "not the password at all";
        async Task<HttpResponseMessage> Send(HttpMethod method, string path, object? body, string? cookie = null)
        {
            var request = new HttpRequestMessage(method, path) { Content = body is null ? null : System.Net.Http.Json.JsonContent.Create(body) };
            request.Headers.Add("Origin", AppFixture.Origin);
            request.Headers.Add("X-Test-Ip", address);
            if (cookie is not null) request.Headers.Add("Cookie", $"{SessionCookie.Name}={cookie}");
            return await client.SendAsync(request, Ct);
        }

        using (await Send(HttpMethod.Post, "/api/session", new { gomId = a.GomId, password = wrong })) { }
        using var signedIn = await Send(HttpMethod.Post, "/api/session", new { gomId = a.GomId, password = AppFixture.Password });
        var cookie = AppFixture.SetCookieHeader(signedIn)!.Split(';')[0].Split('=', 2)[1];
        using var opened = await Send(HttpMethod.Post, "/api/conversations/direct", new { gomId = b.GomId }, cookie);
        var chat = (await AppFixture.Json(opened)).GetProperty("id").GetGuid();
        using (var sent = await Send(HttpMethod.Post, $"/api/conversations/{chat}/messages", new { clientId = Guid.NewGuid(), body = words }, cookie)) Assert.Equal(HttpStatusCode.OK, sent.StatusCode);
        using (await Send(HttpMethod.Get, $"/api/conversations/{chat}/search?q={Uri.EscapeDataString(words)}", null, cookie)) { }

        var said = capture.Lines.Where(l => l.Level >= LogLevel.Information).Select(l => l.Text).ToList();
        foreach (var secret in new[] { words, Uri.EscapeDataString(words), wrong, AppFixture.Password, a.GomId, b.GomId, a.DisplayName, address, cookie })
            Assert.DoesNotContain(said, line => line.Contains(secret, StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    [Trait("Requirement", "SEC-1")]
    public async Task Every_way_of_getting_signed_in_sets_the_same_locked_down_cookie()
    {
        var (_, owner) = await app.Owner();
        var (member, _) = await app.Member();
        using (var open = await app.Call(HttpMethod.Put, "/api/sign-up-open", new { open = true }, owner)) Assert.True(open.IsSuccessStatusCode);
        using var link = await app.Call(HttpMethod.Post, $"/api/users/{member.GomId}/reset-link", cookie: owner);
        var reset = (await AppFixture.Json(link)).GetProperty("token").GetString();
        var invite = await app.NewInviteToken();

        foreach (var (path, body) in new (string, object)[]
        {
            ($"/api/join#{invite}", new { gomId = "u" + Guid.NewGuid().ToString("N")[..10], password = AppFixture.Password, acceptTerms = true, acceptTransfer = true, termsVersion = Terms.Version }),
            ("/api/sign-up", new { gomId = "u" + Guid.NewGuid().ToString("N")[..10], password = AppFixture.Password, displayName = "Bạn mới", note = "Con của cô Lan", acceptTerms = true, acceptTransfer = true, termsVersion = Terms.Version }),
            ($"/api/reset#{reset}", new { password = "another long password" }),
        })
        {
            using var r = await app.Call(HttpMethod.Post, path, body);
            Assert.True(r.IsSuccessStatusCode, $"{path}: {(int)r.StatusCode}");
            var cookie = AppFixture.SetCookieHeader(r)!;
            Assert.StartsWith("__Host-gom=", cookie);
            foreach (var part in new[] { "; secure", "; httponly", "; samesite=lax", "; path=/" }) Assert.Contains(part, cookie, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("domain=", cookie, StringComparison.OrdinalIgnoreCase);
        }
    }
}
