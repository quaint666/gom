using System.Net;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Mvc.Testing;

namespace Gom.Tests;

public class PageTests(WebApplicationFactory<Program> factory) : IClassFixture<WebApplicationFactory<Program>>
{
    public static TheoryData<string, string> Pages => new()
    {
        { "/", "home" }, { "/c/6f1d0b5e-0000-4000-8000-000000000000", "home" }, { "/sign-in", "signin" }, { "/join/some-token", "join" }, { "/welcome", "welcome" }, { "/sign-up", "signup" }, { "/reset/some-token", "reset" },
        { "/settings", "settings" }, { "/friends", "friends" }, { "/groups/new", "newgroup" }, { "/add/some_id", "add" },
        { "/settings/profile", "settings" }, { "/settings/appearance", "settings" }, { "/settings/account", "settings" }, { "/settings/invites", "settings" }, { "/settings/requests", "settings" }, { "/settings/members", "settings" }, { "/settings/stickers", "settings" }, { "/settings/contact", "settings" }, { "/settings/storage", "settings" },
        { "/privacy", "privacy" }, { "/help", "help" }, { "/whats-new", "whatsnew" },
    };

    [Theory]
    [Trait("Requirement", "ACC-17")]
    [MemberData(nameof(Pages))]
    public async Task Each_page_is_served_as_html_for_its_script(string path, string page)
    {
        using var response = await factory.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false }).GetAsync(path, cancellationToken: TestContext.Current.CancellationToken);

        if (page is "home" or "settings" or "friends")
        {
            // Chats, Contacts and Settings are for someone signed in: nobody else sees the shell, even for a moment (H); the way back is kept.
            Assert.Equal(HttpStatusCode.Redirect, response.StatusCode);
            Assert.Equal("/sign-in?next=" + Uri.EscapeDataString(path), response.Headers.Location?.OriginalString);
            return;
        }
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.StartsWith("text/html", response.Content.Headers.ContentType?.MediaType);
        var html = await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken);
        Assert.Contains($"data-page=\"{page}\"", html);
        Assert.Contains("<html lang=\"vi\">", html);
    }

    /// <summary>Only the parts Settings has get a page; any other address under it takes the person home, so nothing guesses at one.</summary>
    [Theory]
    [Trait("Requirement", "ACC-17")]
    [InlineData("/settings/nope")]
    [InlineData("/settings/profile/more")]
    [InlineData("/no/such/page")]
    [InlineData("/c")]
    public async Task An_unknown_address_takes_the_person_home(string path)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, path);
        request.Headers.Accept.ParseAdd("text/html,application/xhtml+xml");   // what a browser sends for a page
        using var response = await factory.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false }).SendAsync(request, TestContext.Current.CancellationToken);
        Assert.Equal(HttpStatusCode.Redirect, response.StatusCode);
        Assert.Equal("/", response.Headers.Location?.OriginalString);
    }

    /// <summary>Only a browser asking for a page is taken home: the API, a file that is not there, a scrape (it does not ask for HTML) and anything that changes state are not.</summary>
    [Fact]
    [Trait("Requirement", "ACC-17")]
    public async Task Only_a_browser_asking_for_a_page_is_taken_home()
    {
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
        async Task<HttpStatusCode> Get(string path, bool asBrowser)
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, path);
            if (asBrowser) request.Headers.Accept.ParseAdd("text/html");
            using var response = await client.SendAsync(request, TestContext.Current.CancellationToken);
            return response.StatusCode;
        }
        Assert.Equal(HttpStatusCode.NotFound, await Get("/api/no-such", true));
        Assert.Equal(HttpStatusCode.NotFound, await Get("/css/not-there.css", true));
        Assert.Equal(HttpStatusCode.NotFound, await Get("/no/such/page", false));
        Assert.Equal(HttpStatusCode.NotFound, await Get("/settings/..%2Fowner", true));
        using var post = await client.PostAsync("/no/such/page", new StringContent(""), TestContext.Current.CancellationToken);
        Assert.False(post.IsSuccessStatusCode || (int)post.StatusCode is >= 300 and < 400);   // refused (the Origin check), never taken home
    }

    /// <summary>The owner's pages moved into Settings: an old link or bookmark is sent on, not lost.</summary>
    [Theory]
    [Trait("Requirement", "OWN-8")]
    [InlineData("/owner", "/settings/invites")]
    [InlineData("/owner/storage", "/settings/storage")]
    [InlineData("/settings/owner", "/settings/requests")]
    public async Task The_owners_old_addresses_lead_to_their_part_of_settings(string from, string to)
    {
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
        using var response = await client.GetAsync(from, cancellationToken: TestContext.Current.CancellationToken);
        Assert.Equal(HttpStatusCode.Redirect, response.StatusCode);
        Assert.Equal(to, response.Headers.Location?.OriginalString);
    }

    /// <summary>The server and the page know the same parts of Settings, in the same order (the owner's parts listed in owner/store.ts).</summary>
    [Fact]
    [Trait("Requirement", "SET-1")]
    public void The_server_and_the_settings_page_know_the_same_parts()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "Gom.slnx"))) dir = dir.Parent;
        var scripts = Path.Combine(dir!.FullName, "src", "Gom.Web", "Scripts");
        static string ListIn(string source, string name)
        {
            var list = Regex.Match(source, $@"export const {name} = \[([^\]]*)\]");
            Assert.True(list.Success, $"{name} not found");
            return list.Groups[1].Value;
        }
        var owner = ListIn(File.ReadAllText(Path.Combine(scripts, "owner", "store.ts")), "OWNER_PARTS");
        var sections = ListIn(File.ReadAllText(Path.Combine(scripts, "settings", "sections.ts")), "SECTIONS").Replace("...OWNER_PARTS", owner, StringComparison.Ordinal);
        Assert.Equal(Gom.Web.Pages.SettingsSections, Regex.Matches(sections, "'([a-z]+)'").Select(m => m.Groups[1].Value));
    }

    /// <summary>The title is the page's to set, in its language (the script's string tables); until then every page is "Gom".</summary>
    [Theory]
    // no requirement: the title before the page's script sets it
    [MemberData(nameof(Pages))]
    public async Task Every_page_starts_titled_Gom(string path, string page)
    {
        _ = page;
        var html = await (await factory.CreateClient().GetAsync(path, cancellationToken: TestContext.Current.CancellationToken)).Content.ReadAsStringAsync(TestContext.Current.CancellationToken);
        Assert.Contains("<title>Gom</title>", html);
    }

    private static async Task<JsonElement> LimitsOf(HttpClient client, string path)
    {
        var html = await (await client.GetAsync(path)).Content.ReadAsStringAsync();
        var attribute = Regex.Match(html, "<body data-page=\"[a-z]+\" data-limits=\"([^\"]*)\" data-operator=\"[^\"]*\" data-source=\"[^\"]*\" data-proxy=\"[^\"]*\" data-backup-days=\"[^\"]*\" data-version=\"\\d+\\.\\d+\\.\\d+\" data-app-package=\"[^\"]*\" data-video-script=\"/js/video(\\.[0-9a-f]{10})?\\.js\" data-video-worker-script=\"/js/video-worker(\\.[0-9a-f]{10})?\\.js\" data-heic-worker-script=\"/js/heic-worker(\\.[0-9a-f]{10})?\\.js\" data-keys-script=\"/js/keys(\\.[0-9a-f]{10})?\\.js\" data-e2e-script=\"/js/e2e(\\.[0-9a-f]{10})?\\.js\" data-link-script=\"/js/link(\\.[0-9a-f]{10})?\\.js\" data-legal-script=\"/js/legal(\\.[0-9a-f]{10})?\\.js\">");
        Assert.True(attribute.Success);   // the video converter's address, fingerprinted when the build made a copy
        return JsonDocument.Parse(WebUtility.HtmlDecode(attribute.Groups[1].Value)).RootElement.Clone();
    }

    /// <summary>The numbers are written out here, not read from the code, so a changed limit fails a test (see the page tests' setup too).</summary>
    [Theory]
    [Trait("Requirement", "PLT-26")]
    [MemberData(nameof(Pages))]
    public async Task Each_page_carries_the_server_s_limits_before_anyone_signs_in(string path, string page)
    {
        _ = page;
        var l = await LimitsOf(factory.CreateClient(), path);
        Assert.Equal(4000, l.GetProperty("messageChars").GetInt32());
        Assert.Equal(50, l.GetProperty("attachments").GetInt32());
        Assert.Equal(10 * 1024 * 1024, l.GetProperty("imageBytes").GetInt64());
        Assert.Equal(25 * 1024 * 1024, l.GetProperty("fileBytes").GetInt64());
        Assert.Equal(45 * 1024 * 1024, l.GetProperty("videoBytes").GetInt64());
        Assert.Equal(1024 * 1024, l.GetProperty("posterBytes").GetInt64());
        Assert.Equal(3, l.GetProperty("pins").GetInt32());
        Assert.Equal(60, l.GetProperty("nameChars").GetInt32());
        Assert.Equal(15, l.GetProperty("passwordMin").GetInt32());
        Assert.Equal(10, l.GetProperty("passwordMinTwoStep").GetInt32());
        Assert.Equal(128, l.GetProperty("passwordMax").GetInt32());
        Assert.Equal(30, l.GetProperty("signInTries").GetInt32());
        Assert.Equal(3, l.GetProperty("gomIdMin").GetInt32());
        Assert.Equal(20, l.GetProperty("gomIdMax").GetInt32());
        Assert.Equal(100, l.GetProperty("searchChars").GetInt32());
        Assert.Equal(30, l.GetProperty("searchResults").GetInt32());
        Assert.Equal(100, l.GetProperty("quoteChars").GetInt32());
        Assert.Equal(200, l.GetProperty("listPreviewChars").GetInt32());
        Assert.Equal(30, l.GetProperty("inviteDays").GetInt32());
        Assert.Equal(100, l.GetProperty("inviteUses").GetInt32());
        Assert.Equal(200, l.GetProperty("noteChars").GetInt32());
        Assert.Equal(7, l.GetProperty("inviteDefaultDays").GetInt32());
        Assert.Equal(10, l.GetProperty("inviteDefaultUses").GetInt32());
        Assert.Equal(5, l.GetProperty("pageVersion").GetInt32());
        Assert.Equal(2000, l.GetProperty("contactChars").GetInt32());
        Assert.Equal(200, l.GetProperty("contactReplyChars").GetInt32());
        Assert.Equal(180, l.GetProperty("contactKeepDays").GetInt32());
        // The periods the privacy page says.
        Assert.Equal(24, l.GetProperty("pendingHours").GetInt32());
        Assert.Equal(30, l.GetProperty("sessionDays").GetInt32());
        Assert.Equal(30, l.GetProperty("keepEndedDays").GetInt32());
        Assert.Equal(400, l.GetProperty("deviceDays").GetInt32());
        Assert.Equal(365, l.GetProperty("signInCountDays").GetInt32());
        Assert.Equal(5, l.GetProperty("reportBefore").GetInt32());
        Assert.Equal(180, l.GetProperty("reportKeepDays").GetInt32());
    }

    /// <summary>The privacy policy names who runs this Gom: from the configuration only (the repository is public), escaped.</summary>
    [Fact]
    [Trait("Requirement", "OPS-7")]
    public async Task The_operator_named_in_the_configuration_reaches_the_privacy_page_escaped()
    {
        using var named = factory.WithWebHostBuilder(b => b.UseSetting("Site:Operator", " An & \"Bình\" <x> "));
        var html = await (await named.CreateClient().GetAsync("/privacy", cancellationToken: TestContext.Current.CancellationToken)).Content.ReadAsStringAsync(TestContext.Current.CancellationToken);
        Assert.Contains("data-operator=\"An &amp; &quot;Bình&quot; &lt;x&gt;\"", html);
    }

    /// <summary>Settings shows the release number, from the repository's VERSION file: the same number the release is tagged with.</summary>
    [Fact]
    [Trait("Requirement", "SET-11")]
    public async Task Every_page_carries_the_release_number_from_the_version_file()
    {
        var release = await ReleaseInTheVersionFile();
        Assert.Matches(@"^\d+\.\d+\.\d+$", release);
        var html = await (await factory.CreateClient().GetAsync("/sign-in", cancellationToken: TestContext.Current.CancellationToken)).Content.ReadAsStringAsync(TestContext.Current.CancellationToken);
        Assert.Contains($"data-version=\"{release}\"", html);
    }

    private static string RepoRoot() => Repo.Root();

    private static async Task<string> ReleaseInTheVersionFile() =>
        (await File.ReadAllTextAsync(Path.Combine(RepoRoot(), "VERSION"), TestContext.Current.CancellationToken)).Trim();

    /// <summary>
    /// "Có gì mới" names the first release of its list as the latest, and Settings says so. A release that raised VERSION and forgot its
    /// entry showed an older "latest" and failed nothing: the first entry of each language is the release in the VERSION file.
    /// </summary>
    [Theory]
    [Trait("Requirement", "SET-12")]
    [InlineData("vi.ts")]
    [InlineData("en.ts")]
    public async Task The_whats_new_list_starts_with_the_release_in_the_version_file(string strings)
    {
        var text = await File.ReadAllTextAsync(Path.Combine(RepoRoot(), "src", "Gom.Web", "Scripts", "strings", strings), TestContext.Current.CancellationToken);
        var first = System.Text.RegularExpressions.Regex.Match(text, @"releases:\s*\[\s*\{\s*version:\s*'(\d+\.\d+\.\d+)'");
        Assert.True(first.Success, "the first release of whatsNew.releases was not found");
        Assert.Equal(await ReleaseInTheVersionFile(), first.Groups[1].Value);
    }

    /// <summary>Where the code and bug reports are: from the configuration (the upstream repository by default), https only, escaped.</summary>
    [Fact]
    [Trait("Requirement", "OPS-9")]
    public async Task The_source_address_reaches_every_page_and_only_an_https_one()
    {
        var html = await (await factory.CreateClient().GetAsync("/sign-in", cancellationToken: TestContext.Current.CancellationToken)).Content.ReadAsStringAsync(TestContext.Current.CancellationToken);
        Assert.Contains("data-source=\"https://github.com/quaint666/gom\"", html);
        using var own = factory.WithWebHostBuilder(b => b.UseSetting("Site:SourceUrl", "https://example.test/my-gom?a=1&b=2"));
        Assert.Contains("data-source=\"https://example.test/my-gom?a=1&amp;b=2\"", await (await own.CreateClient().GetAsync("/privacy", cancellationToken: TestContext.Current.CancellationToken)).Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
        foreach (var refused in new[] { "", "http://example.test/gom", "javascript:alert(1)", "not a url" })
        {
            using var none = factory.WithWebHostBuilder(b => b.UseSetting("Site:SourceUrl", refused));
            Assert.Contains("data-source=\"\"", await (await none.CreateClient().GetAsync("/privacy", cancellationToken: TestContext.Current.CancellationToken)).Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
        }
    }

    /// <summary>Who carries the traffic and how long backups keep deleted data are facts of one server: configuration only.</summary>
    [Fact]
    [Trait("Requirement", "OPS-7")]
    public async Task The_proxy_and_the_backup_days_reach_the_privacy_page_only_when_set()
    {
        async Task<string> Page(string? proxy, string? days)
        {
            using var own = factory.WithWebHostBuilder(b =>
            {
                if (proxy is not null) b.UseSetting("Site:Proxy", proxy);
                if (days is not null) b.UseSetting("Site:BackupKeepDays", days);
            });
            return await (await own.CreateClient().GetAsync("/privacy", TestContext.Current.CancellationToken)).Content.ReadAsStringAsync(TestContext.Current.CancellationToken);
        }

        Assert.Contains("data-proxy=\"\" data-backup-days=\"\"", await Page(null, null));
        Assert.Contains("data-proxy=\"A &amp; &quot;B&quot;\" data-backup-days=\"120\"", await Page(" A & \"B\" ", "120"));
        Assert.Contains("data-backup-days=\"\"", await Page(null, "0"));
        Assert.Contains("data-backup-days=\"\"", await Page(null, "-3"));
    }

    [Fact]
    [Trait("Requirement", "OPS-7")]
    public async Task With_no_operator_set_the_privacy_page_gets_none()
    {
        var html = await (await factory.CreateClient().GetAsync("/privacy", cancellationToken: TestContext.Current.CancellationToken)).Content.ReadAsStringAsync(TestContext.Current.CancellationToken);
        Assert.Contains("data-operator=\"\"", html);
    }

    [Fact]
    [Trait("Requirement", "PLT-26")]
    public async Task A_limit_changed_in_the_configuration_reaches_the_pages()
    {
        using var changed = factory.WithWebHostBuilder(b =>
        {
            b.UseSetting("Chat:MaxChars", "1234");
            b.UseSetting("Uploads:MaxPerMessage", "4");
            b.UseSetting("Auth:InviteDays", "3");
        });
        var l = await LimitsOf(changed.CreateClient(), "/sign-in");
        Assert.Equal(1234, l.GetProperty("messageChars").GetInt32());
        Assert.Equal(4, l.GetProperty("attachments").GetInt32());
        Assert.Equal(3, l.GetProperty("inviteDefaultDays").GetInt32());
    }

    [Theory]
    [Trait("Requirement", "SET-5")]
    [MemberData(nameof(Pages))]
    public async Task Each_page_follows_the_system_colour_scheme_and_sets_it_before_the_styles(string path, string page)
    {
        _ = page;
        var html = await (await factory.CreateClient().GetAsync(path, cancellationToken: TestContext.Current.CancellationToken)).Content.ReadAsStringAsync(TestContext.Current.CancellationToken);

        Assert.Contains("<meta name=\"color-scheme\" content=\"light dark\">", html);
        // The files may carry their fingerprint (theme-init.<hash>.js) once the site is built.
        var script = System.Text.RegularExpressions.Regex.Match(html, @"/theme-init(\.[0-9a-f]{10})?\.js").Index;
        var styles = System.Text.RegularExpressions.Regex.Match(html, @"/css/gom(\.[0-9a-f]{10})?\.css").Index;
        Assert.True(script > 0 && styles > 0 && script < styles, "theme-init.js must come before the stylesheet");
        Assert.Contains("name=\"viewport\"", html);
    }

    [Theory]
    [Trait("Requirement", "SEC-8")]
    [MemberData(nameof(Pages))]
    public async Task No_page_has_inline_script_or_style_so_the_policy_can_forbid_them(string path, string page)
    {
        _ = page;
        var html = await (await factory.CreateClient().GetAsync(path, cancellationToken: TestContext.Current.CancellationToken)).Content.ReadAsStringAsync(TestContext.Current.CancellationToken);

        Assert.DoesNotMatch(new Regex(@"<script(?![^>]*\bsrc=)", RegexOptions.IgnoreCase), html);
        Assert.DoesNotMatch(new Regex(@"<style|\sstyle=|\sonclick=|\sonload=", RegexOptions.IgnoreCase), html);
    }

    [Fact]
    [Trait("Requirement", "SEC-22")]
    public async Task Pages_carry_a_strict_policy_and_are_never_cached_or_leaked_through_the_referrer()
    {
        using var response = await factory.CreateClient().GetAsync("/join/secret-looking-token", cancellationToken: TestContext.Current.CancellationToken);

        var csp = response.Headers.GetValues("Content-Security-Policy").Single();
        Assert.Contains("default-src 'none'", csp);
        Assert.Contains("script-src 'self'", csp);
        Assert.Contains("frame-ancestors 'none'", csp);
        Assert.Contains("base-uri 'none'", csp);
        Assert.Contains("img-src 'self' data: blob:;", csp);
        Assert.Contains("media-src 'self' blob:;", csp);   // videos play from this site, or from what the page itself opened (blob:), never another site
        Assert.DoesNotContain("unsafe", csp);
        Assert.Equal("nosniff", response.Headers.GetValues("X-Content-Type-Options").Single());
        Assert.Equal("no-referrer", response.Headers.GetValues("Referrer-Policy").Single());
        Assert.Equal("no-store", response.Headers.CacheControl?.ToString());
    }

    [Fact]
    [Trait("Requirement", "SEC-22")]
    public async Task API_answers_are_never_cached_either()
    {
        using var response = await factory.CreateClient().GetAsync("/api/me", cancellationToken: TestContext.Current.CancellationToken);

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        Assert.Equal("no-store", response.Headers.CacheControl?.ToString());
    }

    [Theory]
    // no requirement: how the site serves its files
    [InlineData("/css/gom.css", "text/css")]
    [InlineData("/theme-init.js", "text/javascript")]
    [InlineData("/fonts/BeVietnamPro-Regular.woff2", "font/woff2")]
    [InlineData("/fonts/BeVietnamPro-SemiBold.woff2", "font/woff2")]
    [InlineData("/fonts/BeVietnamPro-Bold.woff2", "font/woff2")]
    public async Task Static_files_are_served(string path, string type)
    {
        using var response = await factory.CreateClient().GetAsync(path, cancellationToken: TestContext.Current.CancellationToken);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(type, response.Content.Headers.ContentType?.MediaType);
    }

    [Fact]
    [Trait("Requirement", "SET-5")]
    public async Task The_theme_script_only_reads_the_stored_choice_and_cannot_throw()
    {
        var js = await factory.CreateClient().GetStringAsync("/theme-init.js", cancellationToken: TestContext.Current.CancellationToken);
        Assert.Contains("try", js);
        Assert.Contains("color-scheme", js);
        Assert.DoesNotContain("fetch", js);
    }
}
