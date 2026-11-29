using System.Net;
using System.Text.Json;
using System.Text.RegularExpressions;
using Gom.Web.Chat;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Gom.Tests;

/// <summary>A sticker is a whole message: one picture from the fixed list, with no words and no files.</summary>
public class StickerTests(AppFixture app) : IClassFixture<AppFixture>
{
    private static readonly HttpMethod Get = HttpMethod.Get, Post = HttpMethod.Post, Delete = HttpMethod.Delete, Patch = HttpMethod.Patch;

    private sealed record Pair(User A, string CA, User B, string CB, Guid Chat);

    private async Task<Pair> NewPair()
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member();
        await app.Befriend(a, b);
        using var r = await app.Call(Post, "/api/conversations/direct", new { gomId = b.GomId }, ca);
        return new Pair(a, ca, b, cb, (await AppFixture.Json(r)).GetProperty("id").GetGuid());
    }

    private Task<HttpResponseMessage> Send(Pair p, string cookie, object body) => app.Call(Post, $"/api/conversations/{p.Chat}/messages", body, cookie);

    private async Task<JsonElement> Sticker(Pair p, string cookie, string code, Guid? replyTo = null)
    {
        using var r = await Send(p, cookie, new { clientId = Guid.NewGuid(), sticker = code, replyTo });
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return await AppFixture.Json(r);
    }

    private async Task<JsonElement> Seen(Pair p, string cookie, Guid m)
    {
        using var r = await app.Call(Get, $"/api/conversations/{p.Chat}/messages", cookie: cookie);
        return (await AppFixture.Json(r)).GetProperty("messages").EnumerateArray().Single(x => x.GetProperty("id").GetGuid() == m);
    }

    [Fact]
    public async Task A_sticker_is_sent_as_its_code_with_no_words_and_the_other_sees_it_in_the_history_and_the_list()
    {
        var p = await NewPair();
        var sent = await Sticker(p, p.CA, "1f602");
        Assert.Equal("1f602", sent.GetProperty("sticker").GetString());
        Assert.Equal("", sent.GetProperty("body").GetString());

        var seen = await Seen(p, p.CB, sent.GetProperty("id").GetGuid());
        Assert.Equal("1f602", seen.GetProperty("sticker").GetString());

        using var list = await app.Call(Get, "/api/conversations", cookie: p.CB);
        var last = (await AppFixture.Json(list)).EnumerateArray().Single(c => c.GetProperty("id").GetGuid() == p.Chat).GetProperty("lastMessage");
        Assert.Equal("1f602", last.GetProperty("sticker").GetString());
        Assert.Equal("", last.GetProperty("body").GetString());
    }

    [Fact]
    public async Task The_longest_flag_code_is_stored_and_read_back_whole()
    {
        var p = await NewPair();
        const string england = "1f3f4_e0067_e0062_e0065_e006e_e0067_e007f";
        var sent = await Sticker(p, p.CA, england);
        Assert.Equal(england, (await Seen(p, p.CB, sent.GetProperty("id").GetGuid())).GetProperty("sticker").GetString());
        Assert.True(Stickers.Allowed.Max(c => c.Length) <= Stickers.MaxCodeLength);
    }

    [Fact]
    public async Task A_message_of_words_has_no_sticker()
    {
        var p = await NewPair();
        using var r = await Send(p, p.CA, new { clientId = Guid.NewGuid(), body = "chào" });
        var json = await AppFixture.Json(r);
        Assert.True(!json.TryGetProperty("sticker", out var s) || s.ValueKind == JsonValueKind.Null);
    }

    [Fact]
    public async Task A_sticker_not_on_the_list_or_with_words_or_files_is_refused_and_nothing_is_stored()
    {
        var p = await NewPair();
        foreach (var body in new object[]
        {
            new { clientId = Guid.NewGuid(), sticker = "1f4a9" },
            new { clientId = Guid.NewGuid(), sticker = "" },
            new { clientId = Guid.NewGuid(), sticker = "../../etc/passwd" },
            new { clientId = Guid.NewGuid(), sticker = "1f602", body = "haha" },
            new { clientId = Guid.NewGuid(), sticker = "1f602", attachments = new[] { Guid.NewGuid() } },
        })
        {
            using var r = await Send(p, p.CA, body);
            Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
            Assert.Equal("invalid_sticker", (await AppFixture.Json(r)).GetProperty("error").GetString());
        }
        await using var db = app.Db.NewContext();
        Assert.False(await db.Messages.AnyAsync(m => m.ConversationId == p.Chat, cancellationToken: TestContext.Current.CancellationToken));
    }

    [Fact]
    public async Task Every_listed_sticker_is_accepted()
    {
        var p = await NewPair();
        app.Clock.Advance(TimeSpan.FromMinutes(1));
        foreach (var code in Stickers.Allowed)
        {
            app.Clock.Advance(TimeSpan.FromSeconds(2));   // past the send limit
            await Sticker(p, p.CA, code);
        }
    }

    [Fact]
    public async Task A_sticker_cannot_be_edited_into_words()
    {
        var p = await NewPair();
        var m = (await Sticker(p, p.CA, "1f44d")).GetProperty("id").GetGuid();
        using var r = await app.Call(Patch, $"/api/conversations/{p.Chat}/messages/{m}", new { body = "ok" }, p.CA);
        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
        Assert.Equal("not_editable", (await AppFixture.Json(r)).GetProperty("error").GetString());
        Assert.Equal("1f44d", (await Seen(p, p.CB, m)).GetProperty("sticker").GetString());
    }

    [Fact]
    public async Task A_sticker_taken_back_is_gone_for_everyone()
    {
        var p = await NewPair();
        var m = (await Sticker(p, p.CA, "2764")).GetProperty("id").GetGuid();
        using var r = await app.Call(Delete, $"/api/conversations/{p.Chat}/messages/{m}", cookie: p.CA);
        Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        var seen = await Seen(p, p.CB, m);
        Assert.True(seen.GetProperty("deleted").GetBoolean());
        Assert.True(!seen.TryGetProperty("sticker", out var s) || s.ValueKind == JsonValueKind.Null);
        await using var db = app.Db.NewContext();
        Assert.Null(await db.Messages.Where(x => x.Id == m).Select(x => x.Sticker).SingleAsync(TestContext.Current.CancellationToken));
    }

    [Fact]
    public async Task An_answer_to_a_sticker_quotes_the_sticker()
    {
        var p = await NewPair();
        var m = (await Sticker(p, p.CA, "1f382")).GetProperty("id").GetGuid();
        using var r = await Send(p, p.CB, new { clientId = Guid.NewGuid(), body = "cảm ơn", replyTo = m });
        var reply = (await AppFixture.Json(r)).GetProperty("reply");
        Assert.Equal("1f382", reply.GetProperty("sticker").GetString());
        Assert.Equal(p.A.Id, reply.GetProperty("sender").GetProperty("id").GetGuid());
    }

    [Fact]
    public async Task The_page_lists_the_same_stickers_as_the_server_and_each_picture_is_served()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "Gom.slnx"))) dir = dir.Parent;
        var page = await File.ReadAllTextAsync(Path.Combine(dir!.FullName, "src", "Gom.Web", "Scripts", "stickers.ts"), cancellationToken: TestContext.Current.CancellationToken);
        // Every code inside the packs' list, up to its closing "];".
        var listed = Regex.Match(page, @"STICKER_PACKS: readonly StickerPack\[\] = \[(.*?)\n\];", RegexOptions.Singleline).Groups[1].Value;
        var offered = Regex.Matches(listed, @"'([0-9a-f_]+)'").Select(m => m.Groups[1].Value).ToList();
        var notOffered = Regex.Matches(Regex.Match(page, @"NOT_OFFERED: readonly string\[\] = \[(.*?)\n\];", RegexOptions.Singleline).Groups[1].Value, @"'([0-9a-f_]+)'")
            .Select(m => m.Groups[1].Value).ToList();
        Assert.True(Stickers.NotOffered.SetEquals(notOffered));
        Assert.Empty(offered.Intersect(notOffered));
        List<string> codes = [.. offered, .. notOffered];
        Assert.Equal(Stickers.Allowed.Count, codes.Count);
        Assert.True(Stickers.Allowed.SetEquals(codes));

        var client = app.Factory.CreateClient();
        foreach (var code in codes)
        {
            using var r = await client.GetAsync($"/stickers/{code}.svg", cancellationToken: TestContext.Current.CancellationToken);
            Assert.Equal(HttpStatusCode.OK, r.StatusCode);
            Assert.Equal("image/svg+xml", r.Content.Headers.ContentType?.MediaType);
            Assert.Equal("public, max-age=604800", r.Headers.CacheControl?.ToString());
        }
    }

    /// <summary>
    /// A sticker is drawn from a file the server serves to everyone, so each must be plain drawing: well-formed, rooted in svg, with no
    /// script, no foreign content, no event attribute and no reference to anything outside the file (only "#id" inside it).
    /// </summary>
    [Fact]
    public void Every_sticker_file_is_a_plain_drawing_with_no_script_and_no_outside_reference()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "Gom.slnx"))) dir = dir.Parent;
        var stickers = Path.Combine(dir!.FullName, "src", "Gom.Web", "wwwroot", "stickers");
        var files = Directory.GetFiles(stickers, "*.svg");
        Assert.Equal(Stickers.Allowed.Count, files.Length);   // none missing, none left over
        var settings = new System.Xml.XmlReaderSettings { DtdProcessing = System.Xml.DtdProcessing.Parse, XmlResolver = null };   // Parse reads the file's own entities; with no resolver, nothing outside is fetched
        var bad = new List<string>();
        foreach (var file in files)
        {
            System.Xml.Linq.XDocument doc;
            using (var reader = System.Xml.XmlReader.Create(file, settings)) doc = System.Xml.Linq.XDocument.Load(reader);
            var name = Path.GetFileName(file);
            // Ten files from Adobe Illustrator name its namespaces as entities; any other entity is refused.
            var text = File.ReadAllText(file);
            var declared = System.Text.RegularExpressions.Regex.Matches(text, "<!ENTITY");
            var adobe = System.Text.RegularExpressions.Regex.Matches(text, "<!ENTITY\\s+ns_\\w+\\s+\"http://ns\\.adobe\\.com/[^\"]*\">");
            if (declared.Count != adobe.Count) bad.Add(name + ": declares an entity that is not Adobe's namespace");
            if (doc.Root?.Name.LocalName != "svg") bad.Add(name + ": not svg");
            foreach (var e in doc.Descendants())
            {
                if (e.Name.LocalName is "script" or "foreignObject" or "iframe" or "object" or "embed" or "animate" or "set") bad.Add(name + ": <" + e.Name.LocalName + ">");
                foreach (var a in e.Attributes())
                {
                    var key = a.Name.LocalName.ToLowerInvariant();
                    var value = a.Value.Trim();
                    if (key.StartsWith("on", StringComparison.Ordinal)) bad.Add(name + ": " + key);
                    if (value.Contains("javascript:", StringComparison.OrdinalIgnoreCase) || value.Contains("data:", StringComparison.OrdinalIgnoreCase)) bad.Add(name + ": " + key + " holds a script or data address");
                    if (key == "href" && !value.StartsWith('#')) bad.Add(name + ": href outside the file");
                    if (value.Contains("url(", StringComparison.OrdinalIgnoreCase) && !System.Text.RegularExpressions.Regex.IsMatch(value, @"^(?:[^()]*url\(#[^()]*\))+[^()]*$")) bad.Add(name + ": url() outside the file");
                }
            }
        }
        Assert.Empty(bad);
    }

    /// <summary>Noto Emoji's emoji_aliases.txt (commit 99701e0): each region it draws with another region's flag, and that region.</summary>
    private static readonly (string Alias, string Target)[] NotoFlagAliases =
    [
        ("1f1e7_1f1fb", "1f1f3_1f1f4"), ("1f1e8_1f1f5", "1f1eb_1f1f7"), ("1f1e9_1f1ec", "1f1ee_1f1f4"), ("1f1ea_1f1e6", "1f1ea_1f1f8"),
        ("1f1ed_1f1f2", "1f1e6_1f1fa"), ("1f1f2_1f1eb", "1f1eb_1f1f7"), ("1f1f8_1f1ef", "1f1f3_1f1f4"), ("1f1fa_1f1f2", "1f1fa_1f1f8"),
    ];

    [Fact]
    public void No_two_offered_stickers_share_a_picture_and_each_alias_not_offered_is_its_target_s_picture()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "Gom.slnx"))) dir = dir.Parent;
        var stickers = Path.Combine(dir!.FullName, "src", "Gom.Web", "wwwroot", "stickers");
        string Hash(string code) => Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(File.ReadAllBytes(Path.Combine(stickers, code + ".svg"))));

        var shared = Stickers.Allowed.Except(Stickers.NotOffered).GroupBy(Hash).Where(g => g.Count() > 1).Select(g => string.Join(" = ", g.Order()));
        Assert.Empty(shared);
        foreach (var (alias, target) in NotoFlagAliases)
        {
            Assert.True(Stickers.NotOffered.Contains(alias), alias);
            Assert.False(Stickers.NotOffered.Contains(target), target);
            Assert.Equal(Hash(target), Hash(alias));
        }
    }

    [Fact]
    public async Task A_flag_no_longer_offered_is_still_accepted_so_one_sent_before_still_draws()
    {
        var p = await NewPair();
        Assert.Equal("1f1fa_1f1f2", (await Sticker(p, p.CA, "1f1fa_1f1f2")).GetProperty("sticker").GetString());
    }

    [Fact]
    public async Task The_database_refuses_a_sticker_with_words()
    {
        var p = await NewPair();
        var m = (await Sticker(p, p.CA, "1f600")).GetProperty("id").GetGuid();
        await using var db = app.Db.NewContext();
        var e = await Assert.ThrowsAsync<PostgresException>(() => db.Messages.Where(x => x.Id == m).ExecuteUpdateAsync(s => s.SetProperty(x => x.Body, "chữ"), cancellationToken: TestContext.Current.CancellationToken));
        Assert.Equal("ck_messages_sticker", e.ConstraintName);
    }
}
