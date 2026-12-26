using System.Net;
using System.Net.WebSockets;
using System.Text.Json;
using Gom.Web;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;

namespace Gom.Tests;

/// <summary>The app with both minimums raised above 0.0.0, each its own, so that there is an older app to refuse.</summary>
public sealed class RaisedMinimum : AppFixture
{
    protected override void Settings(IWebHostBuilder b) => b.ConfigureServices(s => s.AddSingleton(new AppReleases("4.2.0", "5.1.0")));
}

/// <summary>An Android app names its release; one older than the lowest served is refused.</summary>
[Trait("Requirement", "PLT-37")]
public class AppReleaseTests(RaisedMinimum app) : IClassFixture<RaisedMinimum>
{
    private async Task<HttpResponseMessage> Send(HttpMethod method, string path, string? release, string? cookie = null, object? body = null)
    {
        using var client = app.Client();
        if (release is not null) client.DefaultRequestHeaders.TryAddWithoutValidation("Gom-App-Version", release);
        return await AppFixture.Send(client, method, path, body, cookie);
    }

    private static async Task<string?> Code(HttpResponseMessage r) => (await AppFixture.Json(r)).GetProperty("error").GetString();

    [Theory]
    [InlineData("4.1.9")]
    [InlineData("0.0.1")]
    [InlineData("3.10.0")]
    public async Task An_older_app_is_refused_signed_in_or_not(string release)
    {
        var (user, cookie) = await app.Member();

        using var read = await Send(HttpMethod.Get, "/api/me", release, cookie);
        using var signIn = await Send(HttpMethod.Post, "/api/session", release, body: new { gomId = user.GomId, password = AppFixture.Password });

        Assert.Equal((HttpStatusCode.Conflict, "app_update_required"), (read.StatusCode, await Code(read)));
        Assert.Equal((HttpStatusCode.Conflict, "app_update_required"), (signIn.StatusCode, await Code(signIn)));
        Assert.Null(AppFixture.CookieValue(signIn));
    }

    [Theory]
    [InlineData("4.2.0")]
    [InlineData("4.2.1")]
    [InlineData("4.10.0")]
    [InlineData("10.0.0")]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("4.1")]
    [InlineData("abc")]
    [InlineData("-1.0.0")]
    public async Task A_current_app_and_a_client_that_names_nothing_readable_are_answered(string? release)
    {
        var (_, cookie) = await app.Member();

        using var r = await Send(HttpMethod.Get, "/api/me", release, cookie);

        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
    }

    [Fact]
    public async Task An_older_app_may_still_ask_what_is_served_and_sign_out()
    {
        var (_, cookie) = await app.Member();

        using var asked = await Send(HttpMethod.Get, "/api/client", "4.0.0");
        using var signedOut = await Send(HttpMethod.Delete, "/api/session", "4.0.0", cookie);

        Assert.Equal(HttpStatusCode.OK, asked.StatusCode);
        var answer = await AppFixture.Json(asked);
        Assert.Equal(("4.2.0", "4.2.0"), (answer.GetProperty("minApp").GetString(), answer.GetProperty("limits").GetProperty("minApp").GetString()));
        Assert.Equal(HttpStatusCode.NoContent, signedOut.StatusCode);
        using var after = await Send(HttpMethod.Get, "/api/me", null, cookie);
        Assert.Equal(HttpStatusCode.Unauthorized, after.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "PLT-39")]
    public async Task A_page_carries_the_lowest_release_served_and_the_app_that_goes_with_this_server()
    {
        using var named = app.Factory.WithWebHostBuilder(b =>
        {
            b.UseSetting("AppLinks:AndroidPackage", "com.example.gom");
            b.UseSetting("AppLinks:AndroidFingerprints:0", string.Join(':', Enumerable.Repeat("AB", 32)));
        });

        var html = await named.CreateClient().GetStringAsync("/sign-in", TestContext.Current.CancellationToken);

        Assert.Contains("&quot;minApp&quot;:&quot;4.2.0&quot;", html, StringComparison.Ordinal);
        Assert.Contains("data-app-package=\"com.example.gom\"", html, StringComparison.Ordinal);
    }

    [Fact]
    public async Task An_older_apps_socket_is_closed_with_4426_and_a_current_ones_is_ready()
    {
        var (_, cookie) = await app.Member();
        var ct = TestContext.Current.CancellationToken;
        async Task<WebSocket> Connect(string release)
        {
            var client = app.Factory.Server.CreateWebSocketClient();
            client.ConfigureRequest = r => { r.Headers["Cookie"] = $"__Host-gom={cookie}"; r.Headers["Origin"] = AppFixture.Origin; };
            return await client.ConnectAsync(new Uri($"ws://localhost/ws?app={release}&calls=3"), ct);
        }
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        var buffer = new byte[4096];

        using var old = await Connect("4.1.0");
        var closed = await old.ReceiveAsync(buffer, cts.Token);
        using var current = await Connect("4.2.0");
        var first = await current.ReceiveAsync(buffer, cts.Token);

        Assert.Equal((WebSocketMessageType.Close, 4426, "app_update_required"), (closed.MessageType, (int)old.CloseStatus!.Value, old.CloseStatusDescription));
        Assert.Equal("ready", JsonDocument.Parse(buffer.AsMemory(0, first.Count)).RootElement.GetProperty("t").GetString());
    }

    private async Task<HttpResponseMessage> Linux(HttpMethod method, string path, string? release, string? cookie = null)
    {
        using var client = app.Client();
        if (release is not null) client.DefaultRequestHeaders.TryAddWithoutValidation("Gom-Linux-Version", release);
        return await AppFixture.Send(client, method, path, null, cookie);
    }

    [Theory]
    [Trait("Requirement", "PLT-43")]
    [InlineData("5.0.9", HttpStatusCode.Conflict)]
    [InlineData("4.2.0", HttpStatusCode.Conflict)]   // current for the Android app, old for the Linux one
    [InlineData("5.1.0", HttpStatusCode.OK)]
    [InlineData(null, HttpStatusCode.OK)]
    [InlineData("abc", HttpStatusCode.OK)]
    public async Task A_Linux_app_is_refused_below_its_own_minimum(string? release, HttpStatusCode status)
    {
        var (_, cookie) = await app.Member();

        using var r = await Linux(HttpMethod.Get, "/api/me", release, cookie);

        Assert.Equal(status, r.StatusCode);
        if (status == HttpStatusCode.Conflict) Assert.Equal("app_update_required", await Code(r));
    }

    [Fact]
    [Trait("Requirement", "PLT-43")]
    public async Task An_older_Linux_app_may_still_ask_what_is_served_and_sign_out()
    {
        var (_, cookie) = await app.Member();

        using var asked = await Linux(HttpMethod.Get, "/api/client", "4.0.0");
        using var signedOut = await Linux(HttpMethod.Delete, "/api/session", "4.0.0", cookie);

        var answer = await AppFixture.Json(asked);
        Assert.Equal(("5.1.0", "4.2.0"), (answer.GetProperty("minLinux").GetString(), answer.GetProperty("minApp").GetString()));
        Assert.Equal(HttpStatusCode.NoContent, signedOut.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "PLT-43")]
    public async Task An_older_Linux_apps_socket_is_closed_with_4426_and_a_current_ones_is_ready()
    {
        var (_, cookie) = await app.Member();
        var ct = TestContext.Current.CancellationToken;
        async Task<WebSocket> Connect(string release)
        {
            var client = app.Factory.Server.CreateWebSocketClient();
            client.ConfigureRequest = r => { r.Headers["Cookie"] = $"__Host-gom={cookie}"; r.Headers["Origin"] = AppFixture.Origin; r.Headers["Gom-Linux-Version"] = release; };
            return await client.ConnectAsync(new Uri("ws://localhost/ws?calls=3"), ct);
        }
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        var buffer = new byte[4096];

        using var old = await Connect("5.0.0");
        var closed = await old.ReceiveAsync(buffer, cts.Token);
        using var current = await Connect("5.1.0");
        var first = await current.ReceiveAsync(buffer, cts.Token);

        Assert.Equal((WebSocketMessageType.Close, 4426, "app_update_required"), (closed.MessageType, (int)old.CloseStatus!.Value, old.CloseStatusDescription));
        Assert.Equal("ready", JsonDocument.Parse(buffer.AsMemory(0, first.Count)).RootElement.GetProperty("t").GetString());
    }
}
