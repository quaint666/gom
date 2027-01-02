using System.Net.Http.Json;
using Gom.Web.Auth;
using Gom.Web.Data;
using System.Net;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace Gom.Tests;

/// <summary>Moves only when a test says so.</summary>
public sealed class FakeClock : TimeProvider
{
    public DateTimeOffset Now { get; set; } = new(2026, 12, 1, 9, 0, 0, TimeSpan.Zero);
    public override DateTimeOffset GetUtcNow() => Now;
    public void Advance(TimeSpan by) => Now += by;
}

/// <summary>The whole app on a throwaway database, with a fake clock and a cheap password hash.</summary>
public class AppFixture : IAsyncLifetime
{
    public const string Origin = "https://gom.test";
    public const string Password = "correct horse battery";

    public TestDatabase Db { get; } = new();
    public FakeClock Clock { get; } = new();
    public WebApplicationFactory<Program> Factory { get; private set; } = null!;
    public PasswordService Passwords { get; } = new(1_000);
    /// <summary>Where uploads go in tests: a folder of its own, removed at the end.</summary>
    public string UploadsDir { get; } = Path.Combine(Path.GetTempPath(), "gom-test-uploads-" + Guid.NewGuid().ToString("N"));

    public async ValueTask InitializeAsync()
    {
        await Db.InitializeAsync();
        Factory = new WebApplicationFactory<Program>().WithWebHostBuilder(b =>
        {
            b.UseSetting("ConnectionStrings:Default", Db.ConnectionString);
            b.UseSetting("Auth:PasswordIterations", "1000");
            b.UseSetting("Auth:AllowedOrigins:0", Origin);
            b.UseSetting("Chat:MaxGroupMembers", "5");   // small, so a test can fill a group
            b.UseSetting("Encryption:Enabled", "false");   // readable chats; EncryptionAppFixture switches it on
            b.UseSetting("Uploads:Path", UploadsDir);
            b.UseSetting("Uploads:MaxFileBytes", "300000");     // small, so a test can go over
            b.UseSetting("Uploads:MaxImageBytes", "200000");
            b.UseSetting("Uploads:MaxAnimatedAvatarBytes", "5000");
            b.UseSetting("Uploads:MaxPixels", "1000000");
            b.UseSetting("Uploads:UploadBurst", "60");
            Settings(b);
            b.ConfigureServices(s =>
            {
                s.RemoveAll<Gom.Web.Push.IPushTransport>();
                s.AddSingleton<Gom.Web.Push.IPushTransport>(Push);
                // A held notification goes at once unless a test holds it: no test waits on a real clock.
                s.RemoveAll<Gom.Web.Push.IPushHold>();
                s.AddSingleton<Gom.Web.Push.IPushHold>(Hold);
                s.RemoveAll<TimeProvider>();
                s.AddSingleton<TimeProvider>(Clock);
                s.AddSingleton<IStartupFilter, TestIpFilter>();
                // The background purge of closed groups is run by hand (PurgeClosedGroups), so a test sees a group between its closing and its purge.
                s.Remove(s.Single(d => d.ImplementationType == typeof(Gom.Web.Social.GroupPurger)));
                // So is the sweep of disappearing messages: on its own 30 s timer it could take what a test is about to count.
                s.Remove(s.Single(d => d.ImplementationType == typeof(Gom.Web.Chat.DisappearingJanitor)));
            });
        });
    }

    /// <summary>Takes every closed group's messages, files and row out, as the background service does after a disband or a leave.</summary>
    public async Task PurgeClosedGroups()
    {
        await using var scope = Factory.Services.CreateAsyncScope();
        var p = scope.ServiceProvider;
        await Gom.Web.Social.GroupPurge.RunOnce(p.GetRequiredService<Gom.Web.Data.GomDbContext>(), p.GetRequiredService<Gom.Web.Uploads.IBlobStore>(), CancellationToken.None);
    }

    /// <summary>Where the app's notifications go in tests: nowhere, but each is kept to look at.</summary>
    public FakePush Push { get; } = new();

    public FakeHold Hold { get; } = new();

    /// <summary>More settings for a fixture of its own (push, for one).</summary>
    protected virtual void Settings(IWebHostBuilder b) { }

    public async ValueTask DisposeAsync()
    {
        await Factory.DisposeAsync();
        await Db.DisposeAsync();
        if (Directory.Exists(UploadsDir)) Directory.Delete(UploadsDir, recursive: true);
    }

    private int _nextIp;

    /// <summary>A client with an address of its own, so one test's failed sign-ins never count against another's.</summary>
    public HttpClient Client()
    {
        var client = Factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false, BaseAddress = new Uri(Origin) });
        var n = Interlocked.Increment(ref _nextIp);
        client.DefaultRequestHeaders.Add("X-Test-Ip", $"10.1.{n / 250}.{n % 250 + 1}");
        return client;
    }

    /// <summary>Two-step sign-in on for this person, with a key of no one's phone: for tests that only need it to be on. Gives the key back.</summary>
    public async Task<byte[]> TurnOnTwoStep(User user)
    {
        var key = Totp.NewKey();
        var sealedKey = Factory.Services.GetRequiredService<TwoStepKeys>().Seal(key, user.Id);
        await using var db = Db.NewContext();
        await db.Users.Where(u => u.Id == user.Id).ExecuteUpdateAsync(s => s.SetProperty(u => u.TwoStepKey, sealedKey));
        return key;
    }

    public async Task<User> AddUser(string? gomId = null, string password = Password, bool owner = false, bool disabled = false)
    {
        gomId ??= "u_" + Guid.NewGuid().ToString("N")[..10];
        await using var db = Db.NewContext();
        var user = new User
        {
            Id = Guid.NewGuid(), GomId = gomId, DisplayName = gomId, PasswordHash = Passwords.Hash(password),
            IsOwner = owner, CreatedAt = Clock.Now, DisabledAt = disabled ? Clock.Now : null,
        };
        db.Users.Add(user);
        await db.SaveChangesAsync();
        return user;
    }

    /// <summary>Signs in and returns the cookie value, or fails the test.</summary>
    public async Task<string> SignIn(string gomId, string password = Password, string userAgent = "TestAgent")
    {
        using var client = Client();
        using var response = await Send(client, HttpMethod.Post, "/api/session", new { gomId, password }, userAgent: userAgent);
        Assert.Equal(System.Net.HttpStatusCode.OK, response.StatusCode);
        return CookieValue(response)!;
    }

    public static string? CookieValue(HttpResponseMessage response)
    {
        var header = response.Headers.TryGetValues("Set-Cookie", out var values)
            ? values.FirstOrDefault(v => v.StartsWith(SessionCookie.Name + "=")) : null;
        return header?.Split(';')[0][(SessionCookie.Name.Length + 1)..];
    }

    public static string? SetCookieHeader(HttpResponseMessage response) =>
        response.Headers.TryGetValues("Set-Cookie", out var values)
            ? values.FirstOrDefault(v => v.StartsWith(SessionCookie.Name + "=")) : null;

    /// <summary>As the pages do it: what follows "#" is a link's secret, sent in a header and never in the address (INV-14).</summary>
    public static HttpRequestMessage Request(HttpMethod method, string path)
    {
        var parts = path.Split('#', 2);
        var request = new HttpRequestMessage(method, parts[0]);
        if (parts.Length == 2) request.Headers.Add("Gom-Link", parts[1]);
        return request;
    }

    public static Task<HttpResponseMessage> Send(HttpClient client, HttpMethod method, string path, object? body = null,
        string? cookie = null, string? origin = Origin, string userAgent = "TestAgent")
    {
        var request = Request(method, path);
        if (body is not null) request.Content = JsonContent.Create(body);
        if (cookie is not null) request.Headers.Add("Cookie", $"{SessionCookie.Name}={cookie}");
        if (origin is not null) request.Headers.Add("Origin", origin);
        request.Headers.TryAddWithoutValidation("User-Agent", userAgent);
        return client.SendAsync(request);
    }

    private (User User, string Cookie)? _owner;
    private byte[] _ownerKey = [];

    /// <summary>The code the owner's phone shows now, for a test that signs the owner in again.</summary>
    public string OwnerCode() => Totp.Code(_ownerKey, Totp.StepAt(Clock.Now));

    /// <summary>The one owner of this database, signed in. Made on first use.</summary>
    public async Task<(User User, string Cookie)> Owner()
    {
        if (_owner is null)
        {
            var user = await AddUser("the_owner", owner: true);
            _owner = (user, await SignIn(user.GomId));
            _ownerKey = await TurnOnTwoStep(user);   // the owner's parts wait for it (OWN-11)
        }
        return _owner.Value;
    }

    public async Task<HttpResponseMessage> Call(HttpMethod method, string path, object? body = null, string? cookie = null, string? origin = Origin)
    {
        using var client = Client();
        return await Send(client, method, path, body, cookie, origin);
    }

    /// <summary>Sends raw bytes as the body (an upload), the way the browser does.</summary>
    public async Task<HttpResponseMessage> CallBytes(HttpMethod method, string path, byte[] body, string? cookie = null, string contentType = "application/octet-stream", long? declaredLength = null)
    {
        using var client = Client();
        var request = new HttpRequestMessage(method, path) { Content = new ByteArrayContent(body) };
        request.Content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue(contentType);
        if (declaredLength is not null) request.Content.Headers.ContentLength = declaredLength;
        if (cookie is not null) request.Headers.Add("Cookie", $"{SessionCookie.Name}={cookie}");
        request.Headers.Add("Origin", Origin);
        return await client.SendAsync(request);
    }

    /// <summary>A new invite link. For one person unless said otherwise, which is what most tests want.</summary>
    public async Task<string> NewInviteToken(int uses = 1)
    {
        var (_, cookie) = await Owner();
        using var response = await Call(HttpMethod.Post, "/api/invites", new { uses }, cookie: cookie);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<System.Text.Json.JsonElement>()).GetProperty("token").GetString()!;
    }

    /// <summary>A new member, signed in.</summary>
    public async Task<(User User, string Cookie)> Member(string? gomId = null)
    {
        var user = await AddUser(gomId);
        return (user, await SignIn(user.GomId));
    }

    /// <summary>Makes two people friends directly in the database (the friend endpoints have their own tests).</summary>
    public async Task Befriend(User a, User b)
    {
        var (low, high) = Friendship.Order(a.Id, b.Id);
        await using var db = Db.NewContext();
        db.Friendships.Add(new Friendship { UserLow = low, UserHigh = high, RequestedBy = a.Id, Status = FriendStatus.Accepted, CreatedAt = Clock.Now, AcceptedAt = Clock.Now });
        await db.SaveChangesAsync();
    }

    /// <summary>Opens the one-to-one conversation between the signed-in person and a friend; returns its id.</summary>
    public async Task<Guid> OpenChat(string cookie, string friendGomId)
    {
        using var r = await Call(HttpMethod.Post, "/api/conversations/direct", new { gomId = friendGomId }, cookie);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return (await Json(r)).GetProperty("id").GetGuid();
    }

    /// <summary>
    /// Sends a request while <paramref name="change"/> is made but not yet committed, so the request reads what was there before,
    /// and commits once the request waits for it (or has not waited at all).
    /// </summary>
    public async Task<HttpResponseMessage> Meanwhile(Func<GomDbContext, Task> change, Func<Task<HttpResponseMessage>> request)
    {
        await using var db = Db.NewContext();
        await using var tx = await db.Database.BeginTransactionAsync();
        await change(db);
        var sent = Task.Run(request);
        await using var watch = Db.NewContext();
        for (var i = 0; i < 200 && !sent.IsCompleted; i++)
        {
            var waiting = await watch.Database.SqlQuery<int>($"SELECT count(*)::int AS \"Value\" FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'").SingleAsync();
            if (waiting > 0) break;
            await Task.Delay(25);
        }
        await tx.CommitAsync();
        return await sent;
    }

    public static async Task<System.Text.Json.JsonElement> Json(HttpResponseMessage response) =>
        await response.Content.ReadFromJsonAsync<System.Text.Json.JsonElement>();

    public Task<List<Session>> SessionsOf(Guid userId) => ReadSessions(userId);

    private async Task<List<Session>> ReadSessions(Guid userId)
    {
        await using var db = Db.NewContext();
        return await db.Sessions.Where(s => s.UserId == userId).OrderBy(s => s.CreatedAt).ToListAsync();
    }
}

/// <summary>Tests only: lets a request say which address it came from (a test server has none).</summary>
public sealed class TestIpFilter : IStartupFilter
{
    public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
    {
        app.Use((context, nextMiddleware) =>
        {
            if (context.Request.Headers.TryGetValue("X-Test-Ip", out var ip)) context.Connection.RemoteIpAddress = IPAddress.Parse(ip!);
            return nextMiddleware();
        });
        next(app);
    };
}
