using System.Collections.Concurrent;
using System.Net;
using Gom.Web.Auth;
using Gom.Web.Data;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Gom.Tests;

/// <summary>The app with everything it logs kept.</summary>
public sealed class KeptLogFixture : AppFixture
{
    private sealed class Keep(ConcurrentQueue<string> lines) : ILoggerProvider, ILogger
    {
        public ILogger CreateLogger(string categoryName) => this;
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;
        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter) => lines.Enqueue(formatter(state, exception));
        public void Dispose() { }
    }

    public ConcurrentQueue<string> Lines { get; } = new();

    protected override void Settings(IWebHostBuilder b) => b.ConfigureLogging(l => l.AddProvider(new Keep(Lines)));
}

public class OwnerResetCommandTests(KeptLogFixture app) : IClassFixture<KeptLogFixture>
{
    private async Task<string> Command()
    {
        await using var scope = app.Factory.Services.CreateAsyncScope();
        var s = scope.ServiceProvider;
        return await LinkEndpoints.OwnerResetFromCommand(s.GetRequiredService<GomDbContext>(), s.GetRequiredService<AccountNotices>(),
            s.GetRequiredService<IOptions<AuthOptions>>().Value, app.Clock.Now, s.GetRequiredService<AuthLog>(), TestContext.Current.CancellationToken);
    }

    private static string Secret(string printed) => printed.Split("/reset/#")[1].Trim();

    private async Task<HttpStatusCode> Peek(string secret)
    {
        using var r = await app.Call(HttpMethod.Get, "/api/reset#" + secret);
        return r.StatusCode;
    }

    [Fact]
    [Trait("Requirement", "ACC-32")]
    public async Task It_prints_a_link_for_the_owner_that_keeps_two_step_on_and_never_logs_it()
    {
        var (owner, cookie) = await app.Owner();
        var (member, _) = await app.Member();

        var printed = await Command();
        var secret = Secret(printed);

        using var peek = await app.Call(HttpMethod.Get, "/api/reset#" + secret);
        var seen = await AppFixture.Json(peek);
        Assert.Equal(owner.GomId, seen.GetProperty("gomId").GetString());
        Assert.True(seen.GetProperty("twoStep").GetBoolean());
        Assert.Contains("30 minutes", printed, StringComparison.Ordinal);
        Assert.DoesNotContain(app.Lines, line => line.Contains(secret, StringComparison.Ordinal));
        Assert.Contains(app.Lines, line => line.Contains("reset_link_made", StringComparison.Ordinal));
        // The owner's signed-in device shows the notice any reset link leaves.
        using var notices = await app.Call(HttpMethod.Get, "/api/me/notices", cookie: cookie);
        Assert.Contains((await AppFixture.Json(notices)).EnumerateArray(), n => n.GetProperty("kind").GetString() == "reset_link");
        await using var db = app.Db.NewContext();
        Assert.False(await db.Links.AnyAsync(l => l.TargetUserId == member.Id, TestContext.Current.CancellationToken));
    }

    [Fact]
    [Trait("Requirement", "ACC-32")]
    public async Task The_link_runs_out_after_30_minutes_and_a_newer_one_ends_it()
    {
        await app.Owner();
        var older = Secret(await Command());
        var newer = Secret(await Command());
        Assert.Equal(HttpStatusCode.NotFound, await Peek(older));

        app.Clock.Advance(TimeSpan.FromMinutes(29));
        Assert.Equal(HttpStatusCode.OK, await Peek(newer));
        app.Clock.Advance(TimeSpan.FromMinutes(2));
        Assert.Equal(HttpStatusCode.NotFound, await Peek(newer));
    }
}

public class OwnerResetWithoutOwnerTests(AppFixture app) : IClassFixture<AppFixture>
{
    [Fact]
    [Trait("Requirement", "ACC-32")]
    public async Task With_no_owner_it_makes_no_link()
    {
        await app.AddUser();
        await using var scope = app.Factory.Services.CreateAsyncScope();
        var s = scope.ServiceProvider;
        var printed = await LinkEndpoints.OwnerResetFromCommand(s.GetRequiredService<GomDbContext>(), s.GetRequiredService<AccountNotices>(),
            s.GetRequiredService<IOptions<AuthOptions>>().Value, app.Clock.Now, s.GetRequiredService<AuthLog>(), TestContext.Current.CancellationToken);

        Assert.DoesNotContain("/reset/", printed, StringComparison.Ordinal);
        await using var db = app.Db.NewContext();
        Assert.False(await db.Links.AnyAsync(TestContext.Current.CancellationToken));
    }
}
