using System.Net;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Mvc.Testing;

namespace Gom.Tests;

/// <summary>The icon, the manifest and the service worker: what makes Gom something that can be added to a home screen.</summary>
public class InstallableTests(WebApplicationFactory<Program> factory) : IClassFixture<WebApplicationFactory<Program>>
{
    [Theory]
    [Trait("Requirement", "PLT-25")]
    [InlineData("/")]
    [InlineData("/sign-in")]
    [InlineData("/settings")]
    [InlineData("/settings/invites")]
    public async Task Every_page_names_its_icon_manifest_and_colour(string path)
    {
        using var response = await factory.CreateClient().GetAsync(path, cancellationToken: TestContext.Current.CancellationToken);
        var html = await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken);

        Assert.Contains("<link rel=\"icon\" href=\"/icon.svg\"", html);
        Assert.Contains("<link rel=\"manifest\" href=\"/manifest.webmanifest\">", html);
        Assert.Contains("<link rel=\"apple-touch-icon\"", html);
        Assert.Contains("<meta name=\"theme-color\"", html);
    }

    /// <summary>Gom's mark is one drawing (design/icons.py): the browser's icon, the page's logo and the Android icons carry the same path.</summary>
    [Fact]
    [Trait("Requirement", "PLT-25")]
    public void The_mark_is_the_same_drawing_everywhere()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "Gom.slnx"))) dir = dir.Parent;
        string Read(params string[] parts) => File.ReadAllText(Path.Combine([dir!.FullName, .. parts]));
        var svg = System.Text.RegularExpressions.Regex.Match(Read("src", "Gom.Web", "wwwroot", "icon.svg"), "<path[^>]* d=\"([^\"]+)\"").Groups[1].Value;
        Assert.NotEmpty(svg);
        Assert.Contains($"LOGO_PATH = '{svg}'", Read("src", "Gom.Web", "Scripts", "view", "icons.tsx"));
        foreach (var (module, drawable) in new[] { ("app", "ic_launcher_foreground.xml"), ("native", "ic_launcher_foreground.xml"), ("notices", "ic_notification.xml") })
            Assert.Contains($"android:pathData=\"{svg}\"", Read("android", module, "src", "main", "res", "drawable", drawable));
    }

    [Fact]
    [Trait("Requirement", "PLT-25")]
    public async Task The_manifest_makes_a_standalone_app_with_icons_that_exist_and_are_the_size_they_say()
    {
        var client = factory.CreateClient();
        using var response = await client.GetAsync("/manifest.webmanifest", cancellationToken: TestContext.Current.CancellationToken);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("application/manifest+json", response.Content.Headers.ContentType?.MediaType);
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
        var m = doc.RootElement;
        Assert.Equal("standalone", m.GetProperty("display").GetString());
        Assert.Equal("/", m.GetProperty("start_url").GetString());
        Assert.Equal("Gom", m.GetProperty("name").GetString());

        var icons = m.GetProperty("icons").EnumerateArray().ToList();
        Assert.Contains(icons, i => i.GetProperty("sizes").GetString() == "192x192");
        Assert.Contains(icons, i => i.GetProperty("sizes").GetString() == "512x512" && i.GetProperty("purpose").GetString() == "any");
        Assert.Contains(icons, i => i.GetProperty("purpose").GetString() == "maskable");
        foreach (var icon in icons)
        {
            var bytes = await client.GetByteArrayAsync(icon.GetProperty("src").GetString(), cancellationToken: TestContext.Current.CancellationToken);
            Assert.Equal(new byte[] { 0x89, 0x50, 0x4E, 0x47 }, bytes[..4]);   // a PNG
            var side = icon.GetProperty("sizes").GetString()!.Split('x')[0];
            var width = (bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19];
            Assert.Equal(int.Parse(side), width);
        }
    }

    [Fact]
    [Trait("Requirement", "PLT-4")]
    public async Task The_icon_and_the_offline_page_are_served()
    {
        var client = factory.CreateClient();
        using var icon = await client.GetAsync("/icon.svg", cancellationToken: TestContext.Current.CancellationToken);
        Assert.Equal(HttpStatusCode.OK, icon.StatusCode);
        Assert.Equal("image/svg+xml", icon.Content.Headers.ContentType?.MediaType);
        using var offline = await client.GetAsync("/offline.html", cancellationToken: TestContext.Current.CancellationToken);
        Assert.Equal(HttpStatusCode.OK, offline.StatusCode);
        var page = await offline.Content.ReadAsStringAsync(TestContext.Current.CancellationToken);
        Assert.Contains("No connection", page);
        Assert.Contains("Gom is taking a short rest", page);
        // "Thử lại" loads the same address again through this script; the page policy allows only scripts of our own.
        Assert.Contains("<script src=\"/offline.js\"></script>", page);
        using var script = await client.GetAsync("/offline.js", cancellationToken: TestContext.Current.CancellationToken);
        Assert.Equal(HttpStatusCode.OK, script.StatusCode);
        var js = await script.Content.ReadAsStringAsync(TestContext.Current.CancellationToken);
        Assert.Contains("location.reload()", js);
        Assert.Contains("Gom đang nghỉ một chút", js);   // the Vietnamese words are in the script
    }

    [Fact]
    [Trait("Requirement", "SEC-22")]
    public async Task The_page_policy_lets_the_page_use_its_own_manifest_and_worker_and_nothing_else()
    {
        using var response = await factory.CreateClient().GetAsync("/", cancellationToken: TestContext.Current.CancellationToken);
        var csp = response.Headers.GetValues("Content-Security-Policy").Single();
        Assert.Contains("manifest-src 'self'", csp);
        Assert.Contains("worker-src 'self'", csp);
    }

    [Theory]
    [InlineData("/js/heic-worker.js", true)]
    [InlineData("/js/heic-worker.0123456789.js", true)]
    [InlineData("/js/video-worker.js", false)]
    [InlineData("/js/heic-worker.js/x", false)]
    [InlineData("/", false)]
    [Trait("Requirement", "MED-30")]
    public async Task Only_the_heic_decoders_worker_may_run_webassembly_and_it_may_do_nothing_else(string path, bool decoder)
    {
        using var response = await factory.CreateClient().GetAsync(path, cancellationToken: TestContext.Current.CancellationToken);
        var csp = response.Headers.GetValues("Content-Security-Policy").Single();
        if (decoder) Assert.Equal("default-src 'none'; script-src 'wasm-unsafe-eval'", csp);
        else Assert.DoesNotContain("unsafe", csp);
    }

    [Fact]
    [Trait("Requirement", "MED-30")]
    public async Task The_heic_decoders_licence_is_served_with_it()
    {
        var text = await factory.CreateClient().GetStringAsync("/licenses/libheif.txt", TestContext.Current.CancellationToken);
        Assert.Contains("GNU LESSER GENERAL PUBLIC LICENSE", text);
        Assert.Contains("github.com/strukturag/libheif", text);
    }

    [Fact]
    [Trait("Requirement", "PLT-4")]
    public async Task The_service_worker_is_always_checked_with_the_server_and_leaves_the_api_and_the_socket_alone()
    {
        using var response = await factory.CreateClient().GetAsync("/sw.js", cancellationToken: TestContext.Current.CancellationToken);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("no-cache", response.Headers.CacheControl?.ToString());
        var js = await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken);
        Assert.Contains("url.pathname.startsWith('/api/')", js);
        Assert.Contains("url.pathname === '/ws'", js);
        Assert.Contains("request.method !== 'GET'", js);
    }

    [Fact]
    [Trait("Requirement", "PLT-4")]
    public async Task Everything_the_service_worker_keeps_in_advance_exists()
    {
        var client = factory.CreateClient();
        var js = await (await client.GetAsync("/sw.js", cancellationToken: TestContext.Current.CancellationToken)).Content.ReadAsStringAsync(TestContext.Current.CancellationToken);
        var kept = Regex.Match(js, @"const KEPT = \[([^\]]*)\]").Groups[1].Value;
        var paths = Regex.Matches(kept, @"'([^']+)'").Select(x => x.Groups[1].Value).ToList();
        Assert.NotEmpty(paths);
        foreach (var path in paths) Assert.Equal(HttpStatusCode.OK, (await client.GetAsync(path, cancellationToken: TestContext.Current.CancellationToken)).StatusCode);
    }
}
