using System.Net;
using System.Net.WebSockets;

namespace Gom.Tests;

/// <summary>
/// The requests a native app makes: its own user agent, the server's own origin, the two cookies, no browser and no page number. The
/// Origin check has no exemption for it (docs/architecture.md): what it sends passes, and the same without an Origin does not.
/// </summary>
public class AppRequestTests(AppFixture app) : IClassFixture<AppFixture>
{
    private const string UserAgent = "GomAndroid/4.0.0 (Android 16)";

    private async Task<HttpResponseMessage> Send(HttpMethod method, string path, object? body, string? cookie, string? origin = AppFixture.Origin)
    {
        using var client = app.Client();
        return await AppFixture.Send(client, method, path, body, cookie, origin, UserAgent);
    }

    private async Task<WebSocket> Connect(string cookie, string? origin)
    {
        var client = app.Factory.Server.CreateWebSocketClient();
        client.ConfigureRequest = r =>
        {
            r.Headers["User-Agent"] = UserAgent;
            r.Headers["Cookie"] = $"__Host-gom={cookie}";
            if (origin is not null) r.Headers["Origin"] = origin;
        };
        return await client.ConnectAsync(new Uri("ws://localhost/ws"), TestContext.Current.CancellationToken);
    }

    [Fact]
    [Trait("Requirement", "SEC-2")]
    public async Task The_apps_sign_in_change_and_socket_pass_with_the_servers_own_origin()
    {
        var user = await app.AddUser();

        var cookie = await app.SignIn(user.GomId, userAgent: UserAgent);
        using var change = await Send(HttpMethod.Put, "/api/me/language", new { language = "en" }, cookie);
        using var socket = await Connect(cookie, AppFixture.Origin);

        Assert.Equal(HttpStatusCode.NoContent, change.StatusCode);
        Assert.Equal(WebSocketState.Open, socket.State);
    }

    [Fact]
    [Trait("Requirement", "SEC-2")]
    public async Task The_same_requests_without_an_origin_are_refused()
    {
        var user = await app.AddUser();
        var cookie = await app.SignIn(user.GomId, userAgent: UserAgent);

        using var signIn = await Send(HttpMethod.Post, "/api/session", new { gomId = user.GomId, password = AppFixture.Password }, null, origin: null);
        using var change = await Send(HttpMethod.Put, "/api/me/language", new { language = "en" }, cookie, origin: null);
        var socket = await Assert.ThrowsAsync<InvalidOperationException>(() => Connect(cookie, origin: null));

        Assert.Equal(HttpStatusCode.Forbidden, signIn.StatusCode);
        Assert.Equal("bad_origin", (await AppFixture.Json(change)).GetProperty("error").GetString());
        Assert.Contains("403", socket.Message);
    }

    [Fact]
    [Trait("Requirement", "ACC-8")]
    public async Task The_apps_sign_in_is_listed_as_the_Gom_app_on_Android()
    {
        var user = await app.AddUser();
        var cookie = await app.SignIn(user.GomId, userAgent: UserAgent);

        using var sessions = await Send(HttpMethod.Get, "/api/sessions", null, cookie);

        Assert.Equal("Gom app on Android", Assert.Single((await AppFixture.Json(sessions)).EnumerateArray()).GetProperty("deviceLabel").GetString());
    }
}
