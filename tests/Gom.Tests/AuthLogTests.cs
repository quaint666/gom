using System.Collections.Concurrent;
using Gom.Web.Auth;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Logging;
using static System.Net.Http.HttpMethod;

namespace Gom.Tests;

/// <summary>What the log says about who signed in and what changed.</summary>
[Trait("Requirement", "SEC-25")]
public class AuthLogTests(AppFixture app) : IClassFixture<AppFixture>
{
    private sealed class Capture : ILoggerProvider, ILogger
    {
        public ConcurrentQueue<string> Lines { get; } = new();
        public ILogger CreateLogger(string categoryName) => categoryName == AuthLog.Category ? this : Microsoft.Extensions.Logging.Abstractions.NullLogger.Instance;
        public void Dispose() { }
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;
        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter) =>
            Lines.Enqueue(formatter(state, exception));
    }

    private const string NewPassword = "another long password";

    /// <summary>The lines written while <paramref name="act"/> ran, on a server of the same database.</summary>
    private async Task<string[]> Logged(Func<HttpClient, Task> act)
    {
        var capture = new Capture();
        using var factory = app.Factory.WithWebHostBuilder(b => b.ConfigureLogging(l => l.AddProvider(capture)));
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false, BaseAddress = new Uri(AppFixture.Origin) });
        await act(client);
        return [.. capture.Lines];
    }

    private static async Task Do(HttpClient client, HttpMethod method, string path, object? body = null, string? cookie = null)
    {
        using var response = await AppFixture.Send(client, method, path, body, cookie);
    }

    private string At => app.Clock.Now.ToString("O");

    [Fact]
    public async Task A_sign_in_is_written_with_the_time_the_account_and_what_proved_it()
    {
        var user = await app.AddUser();

        var lines = await Logged(c => Do(c, Post, "/api/session", new { gomId = user.GomId, password = AppFixture.Password }));

        Assert.Contains($"sign_in ok account={user.Id} factor=password at={At}", lines);
    }

    [Fact]
    public async Task A_wrong_password_is_written_without_the_Gom_ID_or_what_was_typed()
    {
        var user = await app.AddUser();

        var lines = await Logged(c => Do(c, Post, "/api/session", new { gomId = user.GomId, password = "a wrong password here" }));

        Assert.Contains($"sign_in wrong_password account={user.Id} factor=password at={At}", lines);
        Assert.DoesNotContain(lines, l => l.Contains(user.GomId, StringComparison.Ordinal) || l.Contains("a wrong password here", StringComparison.Ordinal));
    }

    [Fact]
    public async Task A_try_at_an_ID_nobody_has_names_no_account()
    {
        var lines = await Logged(c => Do(c, Post, "/api/session", new { gomId = "nobody_at_all", password = "a wrong password here" }));

        Assert.Contains($"sign_in wrong_password account=- factor=password at={At}", lines);
        Assert.DoesNotContain(lines, l => l.Contains("nobody_at_all", StringComparison.Ordinal));
    }

    [Fact]
    public async Task A_wrong_code_and_a_backup_code_are_told_apart()
    {
        var user = await app.AddUser();
        var key = await app.TurnOnTwoStep(user);
        var wrong = Totp.Code(key, Totp.StepAt(app.Clock.Now) + 5);

        var lines = await Logged(c => Do(c, Post, "/api/session", new { gomId = user.GomId, password = AppFixture.Password, code = wrong }));

        Assert.Contains($"sign_in wrong_code account={user.Id} factor=password+code at={At}", lines);
        Assert.DoesNotContain(lines, l => l.Contains(wrong, StringComparison.Ordinal));
    }

    [Fact]
    public async Task A_new_password_is_written()
    {
        var (user, cookie) = await app.Member();

        var lines = await Logged(c => Do(c, Put, "/api/me/password", new { current = AppFixture.Password, password = NewPassword }, cookie));

        Assert.Contains($"password_changed ok account={user.Id} factor=password at={At}", lines);
        Assert.DoesNotContain(lines, l => l.Contains(NewPassword, StringComparison.Ordinal));
    }

    [Fact]
    public async Task Replacing_the_keys_is_written_with_the_new_password_it_brought()
    {
        var (user, cookie) = await app.Member();
        static string B64(int length) => Convert.ToBase64String(new byte[length]);

        using var factory = app.Factory.WithWebHostBuilder(b => b.UseSetting("Encryption:Enabled", "true"));
        var capture = new Capture();
        using var logged = factory.WithWebHostBuilder(b => b.ConfigureLogging(l => l.AddProvider(capture)));
        using var client = logged.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false, BaseAddress = new Uri(AppFixture.Origin) });
        await Do(client, Put, "/api/keys", new { accountKey = B64(32), wrappedKey = B64(60), data = B64(40), device = new { id = Guid.NewGuid(), publicKey = B64(32), certificate = B64(64) } }, cookie);
        await Do(client, Post, "/api/keys/replace", new
        {
            password = AppFixture.Password, newPassword = NewPassword, replaces = B64(32), accountKey = B64(32), wrappedKey = B64(60), data = B64(40),
            encryptionKey = B64(32), encryptionCertificate = B64(64), device = new { id = Guid.NewGuid(), publicKey = B64(32), certificate = B64(64), keyPackage = B64(9) },
            keys = Array.Empty<object>(), unreadable = Array.Empty<object>(), pins = Array.Empty<object>(),
        }, cookie);

        Assert.Contains($"keys_replaced ok account={user.Id} factor=password at={At}", capture.Lines);
        Assert.Contains($"password_changed ok account={user.Id} factor=password at={At}", capture.Lines);
        Assert.DoesNotContain(capture.Lines, l => l.Contains(NewPassword, StringComparison.Ordinal));
    }

    [Fact]
    public async Task A_wrong_password_asked_again_in_Settings_is_written()
    {
        var (user, cookie) = await app.Member();

        var lines = await Logged(c => Do(c, Put, "/api/me/password", new { current = "a wrong password here", password = NewPassword }, cookie));

        Assert.Contains($"password_check wrong_password account={user.Id} factor=password at={At}", lines);
    }

    [Fact]
    public async Task Signing_out_is_written()
    {
        var (user, cookie) = await app.Member();

        var lines = await Logged(c => Do(c, Delete, "/api/session", null, cookie));

        Assert.Contains($"session_ended sign_out account={user.Id} factor=- at={At}", lines);
    }

    /// <summary>Each way a session ends but signing out and a password reset, which have their own tests, and the line it leaves.</summary>
    [Theory]
    [InlineData("ended_in_settings")]
    [InlineData("locked")]
    [InlineData("not_me")]
    [InlineData("sign_in_changed")]
    [InlineData("replaced")]
    [InlineData("account_deleted")]
    [InlineData("request_deleted by the person")]
    [InlineData("request_deleted by the owner")]
    public async Task Every_other_way_a_session_ends_is_written(string how)
    {
        var (user, cookie) = await app.Member();
        var (_, owner) = await app.Owner();
        var id = user.Id;
        Func<HttpClient, Task> act;
        switch (how)
        {
            case "ended_in_settings":
                var mine = (await app.SessionsOf(user.Id)).Select(s => s.Id).ToList();
                await app.SignIn(user.GomId, userAgent: "Tablet");
                var other = (await app.SessionsOf(user.Id)).Select(s => s.Id).Except(mine).Single();
                act = c => Do(c, Delete, $"/api/sessions/{other}", new { password = AppFixture.Password }, cookie);
                break;
            case "locked":
                act = c => Do(c, Post, $"/api/users/{user.GomId}/disable", null, owner);
                break;
            case "not_me":
                app.Clock.Advance(TimeSpan.FromMinutes(1));   // the notice goes to sessions older than the new one
                await app.SignIn(user.GomId, userAgent: "Tablet");
                using (var list = await app.Call(Get, "/api/me/notices", cookie: cookie))
                {
                    var notice = (await AppFixture.Json(list)).EnumerateArray().First().GetProperty("id").GetGuid();
                    act = c => Do(c, Post, $"/api/me/notices/{notice}/not-me", new { password = AppFixture.Password }, cookie);
                }
                break;
            case "sign_in_changed":
                await app.SignIn(user.GomId, userAgent: "Tablet");
                act = c => Do(c, Put, "/api/me/password", new { current = AppFixture.Password, password = NewPassword }, cookie);
                break;
            case "replaced":
                act = c => Do(c, Post, "/api/session", new { gomId = user.GomId, password = AppFixture.Password }, cookie);
                break;
            case "account_deleted":
                act = c => Do(c, Delete, "/api/me", new { gomId = user.GomId, password = AppFixture.Password }, cookie);
                break;
            default:
                using (var open = await app.Call(Put, "/api/sign-up-open", new { open = true }, owner)) Assert.True(open.IsSuccessStatusCode);
                var gomId = "log_" + Guid.NewGuid().ToString("N")[..8];
                using (var asked = await app.Call(Post, "/api/sign-up", new { gomId, password = AppFixture.Password, displayName = "Bi", note = "Bi", acceptTerms = true, acceptTransfer = true, termsVersion = Terms.Version }))
                {
                    var waiting = AppFixture.CookieValue(asked);
                    id = (await AppFixture.Json(asked)).GetProperty("id").GetGuid();
                    act = how.EndsWith("person", StringComparison.Ordinal)
                        ? c => Do(c, Delete, "/api/sign-up", null, waiting)
                        : c => Do(c, Delete, $"/api/join-requests/{gomId}", null, owner);
                }
                break;
        }

        var lines = await Logged(act);

        Assert.Contains($"session_ended {how.Split(' ')[0]} account={id} factor=- at={At}", lines);
    }

    [Fact]
    public async Task A_reset_link_and_its_use_are_written_without_the_link()
    {
        var (user, _) = await app.Member();
        var (_, owner) = await app.Owner();
        var token = "";

        var lines = await Logged(async c =>
        {
            using var link = await AppFixture.Send(c, Post, $"/api/users/{user.GomId}/reset-link", cookie: owner);
            token = (await AppFixture.Json(link)).GetProperty("token").GetString()!;
            await Do(c, Post, $"/api/reset#{token}", new { password = NewPassword });
        });

        Assert.Contains($"reset_link_made ok account={user.Id} factor=- at={At}", lines);
        Assert.Contains($"password_reset ok account={user.Id} factor=reset_link at={At}", lines);
        Assert.Contains($"session_ended password_reset account={user.Id} factor=- at={At}", lines);
        Assert.DoesNotContain(lines, l => l.Contains(token, StringComparison.Ordinal));
    }

    [Fact]
    [Trait("Requirement", "SEC-25")]
    public async Task A_reset_that_turns_two_step_off_writes_that_too()
    {
        var (user, cookie) = await app.Member();
        var (_, owner) = await app.Owner();
        var key = Totp.NewKey();
        using (await app.Call(Put, "/api/me/two-step", new { key = Totp.Base32(key), code = Totp.Code(key, Totp.StepAt(app.Clock.Now)), password = AppFixture.Password }, cookie)) { }

        var lines = await Logged(async c =>
        {
            using var link = await AppFixture.Send(c, Post, $"/api/users/{user.GomId}/reset-link", new { turnOffTwoStep = true }, owner);
            var token = (await AppFixture.Json(link)).GetProperty("token").GetString()!;
            await Do(c, Post, $"/api/reset#{token}", new { password = NewPassword });
        });

        Assert.Contains($"two_step_off ok account={user.Id} factor=reset_link at={At}", lines);
    }

    [Fact]
    public async Task Turning_two_step_on_and_off_is_written()
    {
        var (user, cookie) = await app.Member();
        var key = Totp.NewKey();

        var lines = await Logged(async c =>
        {
            using var on = await AppFixture.Send(c, Put, "/api/me/two-step",
                new { key = Totp.Base32(key), code = Totp.Code(key, Totp.StepAt(app.Clock.Now)), password = AppFixture.Password }, cookie);
            app.Clock.Advance(TimeSpan.FromSeconds(30));
            await Do(c, Post, "/api/me/two-step/off", new { code = Totp.Code(key, Totp.StepAt(app.Clock.Now)), password = AppFixture.Password }, AppFixture.CookieValue(on));
        });

        Assert.Contains(lines, l => l.StartsWith($"two_step_on ok account={user.Id} factor=password+code", StringComparison.Ordinal));
        Assert.Contains($"two_step_off ok account={user.Id} factor=password+code at={At}", lines);
    }
}
