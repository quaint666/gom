using Gom.Web.Auth;
using System.Net;
using System.Net.Http.Json;
using Gom.Web.Data;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;

namespace Gom.Tests;

/// <summary>Limits that count what is there: requests sent at the same moment may not pass one together.</summary>
[Trait("Requirement", "SEC-15")]
public class CountedLimitTests(AppFixture app) : IClassFixture<AppFixture>
{
    private const int At = 12;

    private static async Task<HttpStatusCode[]> AtOnce(HttpClient client, Func<int, HttpRequestMessage> make)
    {
        var answers = await Task.WhenAll(Enumerable.Range(0, At).Select(i => client.SendAsync(make(i))));
        try { return [.. answers.Select(r => r.StatusCode)]; }
        finally { foreach (var r in answers) r.Dispose(); }
    }

    private static HttpRequestMessage Request(HttpMethod method, string path, HttpContent? content, string? cookie = null, string? ip = null)
    {
        var request = new HttpRequestMessage(method, path) { Content = content };
        request.Headers.Add("Origin", AppFixture.Origin);
        if (cookie is not null) request.Headers.Add("Cookie", $"{Gom.Web.Auth.SessionCookie.Name}={cookie}");
        if (ip is not null) request.Headers.Add("X-Test-Ip", ip);
        return request;
    }

    private HttpClient ClientWith(string setting, string value) => app.Factory.WithWebHostBuilder(b => b.UseSetting(setting, value))
        .CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false, BaseAddress = new Uri(AppFixture.Origin) });

    [Fact]
    [Trait("Requirement", "SEC-15")]
    public async Task Pins_sent_together_stop_at_the_limit()
    {
        var (a, ca) = await app.Member(); var (b, _) = await app.Member();
        await app.Befriend(a, b);
        var chats = new List<Guid>();
        for (var i = 0; i < At; i++)
        {
            using var r = await app.Call(HttpMethod.Post, "/api/conversations/group", new { title = $"g{i}", members = new[] { b.GomId } }, ca);
            chats.Add((await AppFixture.Json(r)).GetProperty("id").GetGuid());
        }
        using var client = app.Client();
        var answers = await AtOnce(client, i => Request(HttpMethod.Put, $"/api/conversations/{chats[i]}/pinned", JsonContent.Create(new { on = true }), ca));
        Assert.Equal(4, answers.Count(s => s == HttpStatusCode.NoContent));
        await using var db = app.Db.NewContext();
        Assert.Equal(4, await db.Members.CountAsync(m => m.UserId == a.Id && m.PinnedAt != null, TestContext.Current.CancellationToken));
    }

    [Fact]
    [Trait("Requirement", "SEC-15")]
    public async Task Uploads_sent_together_stop_at_the_days_limit()
    {
        var (a, ca) = await app.Member(); var (b, _) = await app.Member();
        await app.Befriend(a, b);
        var chat = await app.OpenChat(ca, b.GomId);
        using var client = ClientWith("Uploads:DailyBytes", "1000");
        var answers = await AtOnce(client, _ => Request(HttpMethod.Post, $"/api/conversations/{chat}/attachments?name=a.txt", new ByteArrayContent(new byte[400]), ca));
        Assert.Equal(2, answers.Count(s => s == HttpStatusCode.Created));
        Assert.Equal(At - 2, answers.Count(s => s == HttpStatusCode.TooManyRequests));
        await using var db = app.Db.NewContext();
        Assert.Equal(800, await db.Attachments.Where(x => x.UploaderId == a.Id).SumAsync(x => x.Size, TestContext.Current.CancellationToken));
    }

    [Fact]
    [Trait("Requirement", "SEC-15")]
    public async Task Messages_to_the_owner_sent_together_stop_at_the_days_cap()
    {
        using var client = ClientWith("Contact:DailyMax", "3");
        var answers = await AtOnce(client, i => Request(HttpMethod.Post, "/api/contact", JsonContent.Create(new { body = "Chào" }), ip: $"203.0.113.{i + 1}"));
        Assert.Equal(3, answers.Count(s => s == HttpStatusCode.NoContent));
        await using var db = app.Db.NewContext();
        Assert.Equal(3, await db.ContactMessages.CountAsync(TestContext.Current.CancellationToken));
    }

    [Fact]
    [Trait("Requirement", "SEC-15")]
    public async Task Sign_ups_sent_together_stop_at_the_waiting_lists_size()
    {
        var (_, owner) = await app.Owner();
        using (var open = await app.Call(HttpMethod.Put, "/api/sign-up-open", new { open = true }, owner)) Assert.Equal(HttpStatusCode.NoContent, open.StatusCode);
        using var client = ClientWith("Auth:MaxWaitingRequests", "3");
        var answers = await AtOnce(client, i => Request(HttpMethod.Post, "/api/sign-up",
            JsonContent.Create(new { gomId = $"cung_luc_{i}", password = AppFixture.Password, displayName = "x", note = "xin vào", acceptTerms = true, acceptTransfer = true, termsVersion = Terms.Version }), ip: $"198.51.100.{i + 1}"));
        Assert.Equal(3, answers.Count(s => s == HttpStatusCode.OK));
        await using var db = app.Db.NewContext();
        Assert.Equal(3, await db.Users.CountAsync(u => u.RequestedAt != null && u.RefusedAt == null, TestContext.Current.CancellationToken));
    }
}
