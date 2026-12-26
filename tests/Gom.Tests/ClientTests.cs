using System.Net;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Hosting;

namespace Gom.Tests;

/// <summary>GET /api/client: what a client without a page needs, for anyone.</summary>
[Trait("Requirement", "PLT-36")]
public class ClientTests(AppFixture app) : IClassFixture<AppFixture>
{
    private async Task<JsonElement> Read(string? cookie = null)
    {
        using var r = await app.Call(HttpMethod.Get, "/api/client", cookie: cookie, origin: null);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return await AppFixture.Json(r);
    }

    private static string Attribute(string html, string name) => WebUtility.HtmlDecode(Regex.Match(html, $" data-{name}=\"([^\"]*)\"").Groups[1].Value);

    [Fact]
    public async Task A_visitor_gets_the_limits_the_release_and_the_source_the_pages_carry()
    {
        var ct = TestContext.Current.CancellationToken;
        using var changed = app.Factory.WithWebHostBuilder(b =>
        {
            b.UseSetting("Chat:MaxChars", "1234");
            b.UseSetting("Site:SourceUrl", "https://example.test/my-gom");
        });
        using var client = changed.CreateClient();

        var answer = JsonDocument.Parse(await client.GetStringAsync("/api/client", ct)).RootElement;
        var page = await client.GetStringAsync("/sign-in", ct);

        Assert.Equal(1234, answer.GetProperty("limits").GetProperty("messageChars").GetInt32());
        Assert.True(JsonElement.DeepEquals(JsonDocument.Parse(Attribute(page, "limits")).RootElement, answer.GetProperty("limits")));
        Assert.Equal(Attribute(page, "version"), answer.GetProperty("release").GetString());
        Assert.Equal("https://example.test/my-gom", answer.GetProperty("source").GetString());
        Assert.Equal("0.0.0", answer.GetProperty("minApp").GetString());
    }

    [Fact]
    [Trait("Requirement", "PLT-42")]
    public async Task It_gives_the_rest_of_what_a_page_is_served_with_and_the_lowest_Linux_release()
    {
        var ct = TestContext.Current.CancellationToken;
        using var changed = app.Factory.WithWebHostBuilder(b =>
        {
            b.UseSetting("Site:Operator", " Someone <who> ");
            b.UseSetting("Site:Proxy", " A proxy ");
            b.UseSetting("Site:BackupKeepDays", "14");
            b.UseSetting("AppLinks:AndroidPackage", "com.example.gom");
            b.UseSetting("AppLinks:AndroidFingerprints:0", string.Join(':', Enumerable.Repeat("AB", 32)));
        });
        using var client = changed.CreateClient();

        var answer = JsonDocument.Parse(await client.GetStringAsync("/api/client", ct)).RootElement;
        var page = await client.GetStringAsync("/privacy", ct);

        Assert.Equal(("Someone <who>", "A proxy", "14", "com.example.gom", "0.0.0"),
            (Said(answer, "operator"), Said(answer, "proxy"), Said(answer, "backupDays"), Said(answer, "appPackage"), Said(answer, "minLinux")));
        foreach (var (field, attribute) in new[] { ("operator", "operator"), ("proxy", "proxy"), ("backupDays", "backup-days"), ("appPackage", "app-package") })
            Assert.Equal(WebUtility.HtmlDecode(Attribute(page, attribute)), Said(answer, field));
    }

    private static string Said(JsonElement answer, string field) => answer.GetProperty(field).GetString()!;

    [Fact]
    public async Task It_lists_the_reactions()
    {
        var reactions = (await Read()).GetProperty("reactions").EnumerateArray().Select(e => e.GetString());

        Assert.Equal(["👍", "❤️", "😆", "😮", "😢", "😡"], reactions);
    }

    [Fact]
    public async Task It_gives_the_terms_version_and_the_words_asked_at_it_in_both_languages()
    {
        var terms = (await Read()).GetProperty("terms");

        Assert.Equal("2026-12-24", terms.GetProperty("version").GetString());
        Assert.Equal(new Dictionary<string, string>
        {
            ["gateTitle"] = "Trước khi dùng tiếp",
            ["gateLead"] = "Hãy đọc và đồng ý điều khoản. Bạn chỉ được hỏi một lần.",
            ["agree"] = "Tôi đã đọc và đồng ý Điều khoản sử dụng. Tôi từ đủ 16 tuổi, hoặc được cha mẹ đồng ý.",
            ["transfer"] = "Tôi đồng ý để dữ liệu của tôi được lưu và xử lý ngoài Việt Nam, bởi những dịch vụ Gom dùng (xem chính sách quyền riêng tư).",
            ["read"] = "Đọc Điều khoản sử dụng",
            ["accept"] = "Đồng ý và tiếp tục",
            ["deleteInstead"] = "Không đồng ý? Cách xóa tài khoản",
        }, Words(terms.GetProperty("vi")));
        Assert.Equal(new Dictionary<string, string>
        {
            ["gateTitle"] = "Before you go on",
            ["gateLead"] = "Please read and accept the terms. You are asked once.",
            ["agree"] = "I have read and agree to the Terms of use. I am 16 or over, or a parent has approved.",
            ["transfer"] = "I agree that my data is stored and processed outside Vietnam, by the services Gom uses (see the privacy policy).",
            ["read"] = "Read the Terms of use",
            ["accept"] = "Agree and continue",
            ["deleteInstead"] = "Do not agree? How to delete your account",
        }, Words(terms.GetProperty("en")));
    }

    private static Dictionary<string, string> Words(JsonElement words) => words.EnumerateObject().ToDictionary(p => p.Name, p => p.Value.GetString()!);

    [Fact]
    public async Task It_holds_nothing_about_any_person_and_is_never_kept()
    {
        var (_, cookie) = await app.Member();

        using var visitor = await app.Call(HttpMethod.Get, "/api/client", origin: null);
        using var member = await app.Call(HttpMethod.Get, "/api/client", cookie: cookie);
        var said = await visitor.Content.ReadAsStringAsync(TestContext.Current.CancellationToken);

        Assert.Equal(said, await member.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
        Assert.Equal(["release", "minApp", "minLinux", "source", "operator", "proxy", "backupDays", "appPackage", "limits", "reactions", "terms"], JsonDocument.Parse(said).RootElement.EnumerateObject().Select(p => p.Name));
        Assert.Equal("no-store", visitor.Headers.CacheControl!.ToString());
    }
}
