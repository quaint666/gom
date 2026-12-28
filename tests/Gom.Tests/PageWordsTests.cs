using System.Net;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Hosting;

namespace Gom.Tests;

/// <summary>GET /api/pages/{language}: the public pages' words for a client that draws them itself.</summary>
public class PageWordsTests(AppFixture app) : IClassFixture<AppFixture>
{
    private async Task<JsonElement> Read(string language, params (string Key, string Value)[] settings)
    {
        using var changed = app.Factory.WithWebHostBuilder(b => { foreach (var (key, value) in settings) b.UseSetting(key, value); });
        using var client = changed.CreateClient();
        return JsonDocument.Parse(await client.GetStringAsync($"/api/pages/{language}", TestContext.Current.CancellationToken)).RootElement;
    }

    private static string At(JsonElement page, params string[] path) => path.Aggregate(page, (e, name) => e.GetProperty(name)).GetString()!;

    private static List<string> Lines(JsonElement pages) => [.. pages.GetProperty("privacy").GetProperty("sections").EnumerateArray()
        .SelectMany(s => s.GetProperty("items").EnumerateArray()).Select(i => i.GetString()!)];

    // no requirement: the words a client is given; the line about drawing them comes with the Android app's screens
    [Fact]
    public async Task A_visitor_gets_every_page_in_the_language_of_the_address()
    {
        using var vi = await app.Call(HttpMethod.Get, "/api/pages/vi", origin: null);
        using var none = await app.Call(HttpMethod.Get, "/api/pages/fr", origin: null);

        Assert.Equal(HttpStatusCode.OK, vi.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, none.StatusCode);
        var said = await AppFixture.Json(vi);
        Assert.Equal(["locale", "privacy", "terms", "removal", "help", "whatsNew"], said.EnumerateObject().Select(p => p.Name));
        Assert.Equal("Chính sách quyền riêng tư", At(said, "privacy", "title"));
        Assert.Equal("Privacy policy", At(await Read("en"), "privacy", "title"));
    }

    // no requirement: the words a client is given; the line about drawing them comes with the Android app's screens
    [Theory]
    [InlineData("vi")]
    [InlineData("en")]
    public async Task Only_the_date_and_the_version_are_left_for_the_client_to_write(string language)
    {
        var said = (await Read(language, ("Site:Operator", "Someone"), ("Site:Proxy", "A proxy"), ("Site:BackupKeepDays", "14"))).GetRawText();

        Assert.Equal(["{date}", "{version}"], Regex.Matches(said, @"\{\w+\}").Select(m => m.Value).Distinct().Order());
    }

    // no requirement: the words a client is given; the line about drawing them comes with the Android app's screens
    [Fact]
    public async Task It_says_who_runs_this_Gom_and_the_proxy_and_backups_only_when_set()
    {
        var bare = await Read("en", ("Site:Operator", ""), ("Site:Proxy", ""), ("Site:BackupKeepDays", "0"));
        var named = await Read("en", ("Site:Operator", " Someone \"quoted\" "), ("Site:Proxy", "A proxy"), ("Site:BackupKeepDays", "14"));

        Assert.Contains("the person who runs this site", At(bare, "privacy", "intro"));
        Assert.Contains("run by Someone \"quoted\".", At(named, "privacy", "intro"));
        Assert.Contains("run by Someone \"quoted\"", At(named, "terms", "intro"));
        Assert.DoesNotContain(Lines(bare), l => l.Contains("A proxy"));
        Assert.Single(Lines(named), l => l.Contains("A proxy"));
        Assert.Single(Lines(named), l => l.Contains("up to 14 days"));
        Assert.Equal(Lines(bare).Count + 2, Lines(named).Count);
    }

    // no requirement: the words a client is given; the line about drawing them comes with the Android app's screens
    [Fact]
    public async Task The_source_and_the_Linux_install_page_are_given_only_when_there_is_a_source()
    {
        var none = await Read("en", ("Site:SourceUrl", ""));
        var given = await Read("en", ("Site:SourceUrl", "https://github.com/Someone/my-gom"));

        Assert.False(none.GetProperty("privacy").TryGetProperty("source", out _));
        Assert.False(none.GetProperty("help").GetProperty("linux").TryGetProperty("url", out _));
        Assert.Equal("https://github.com/Someone/my-gom", At(given, "privacy", "source", "url"));
        Assert.Equal("https://someone.github.io/my-gom/", At(given, "help", "linux", "url"));
        Assert.Equal("https://example.test/gom/releases/latest", Gom.Web.PageWords.LinuxAppPage("https://example.test/gom"));
    }

    // no requirement: the words a client is given; the line about drawing them comes with the Android app's screens
    [Fact]
    public async Task With_encryption_on_the_policy_is_the_one_that_tells_of_it()
    {
        var off = Lines(await Read("en", ("Encryption:Enabled", "false")));
        var on = Lines(await Read("en", ("Encryption:Enabled", "true")));

        Assert.Contains(off, l => l.Contains("but not end to end"));
        Assert.DoesNotContain(on, l => l.Contains("but not end to end"));
        Assert.Contains(on, l => l.Contains("end-to-end encrypted from when"));
    }
}
