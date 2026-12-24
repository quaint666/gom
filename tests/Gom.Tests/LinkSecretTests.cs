using System.Net;

namespace Gom.Tests;

/// <summary>An invite or reset link's secret comes after "#", where the browser keeps it to itself.</summary>
[Trait("Requirement", "INV-14")]
public class LinkSecretTests(AppFixture app) : IClassFixture<AppFixture>
{
    private async Task<(string Path, string Token)> Made(string what, object? body = null)
    {
        var (_, owner) = await app.Owner();
        using var r = await app.Call(HttpMethod.Post, what, body, owner);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        var json = await AppFixture.Json(r);
        return (json.GetProperty("path").GetString()!, json.GetProperty("token").GetString()!);
    }

    [Fact]
    public async Task A_new_invite_link_has_its_secret_after_the_hash()
    {
        var (path, token) = await Made("/api/invites", new { });
        Assert.Equal($"/join/#{token}", path);
    }

    [Fact]
    public async Task A_new_reset_link_has_its_secret_after_the_hash()
    {
        var (user, _) = await app.Member();
        var (path, token) = await Made($"/api/users/{user.GomId}/reset-link");
        Assert.Equal($"/reset/#{token}", path);
    }

    [Theory]
    [InlineData("/join/")]
    [InlineData("/reset/")]
    public async Task The_page_is_served_at_the_address_the_server_sees(string address)
    {
        using var r = await app.Call(HttpMethod.Get, address);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
    }

    [Fact]
    public async Task The_secret_is_not_taken_from_an_address()
    {
        var (_, token) = await Made("/api/invites", new { });
        using var byAddress = await app.Call(HttpMethod.Get, $"/api/join/{token}");
        Assert.Equal(HttpStatusCode.NotFound, byAddress.StatusCode);
        using var byHeader = await app.Call(HttpMethod.Get, $"/api/join#{token}");
        Assert.Equal(HttpStatusCode.OK, byHeader.StatusCode);
    }

    [Theory]
    [InlineData("/api/join")]
    [InlineData("/api/reset")]
    public async Task A_request_without_a_secret_is_a_link_that_does_not_work(string address)
    {
        using var r = await app.Call(HttpMethod.Get, address);
        Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
        Assert.Equal("invalid_link", (await AppFixture.Json(r)).GetProperty("error").GetString());
    }
}
