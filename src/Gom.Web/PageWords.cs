using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Extensions.FileProviders;

namespace Gom.Web;

/// <summary>
/// GET /api/pages/{language}: the words of the public pages (privacy, terms, account deletion, setup guide, what's new) for a
/// client that draws them itself (the Android app). The words are the pages' own, written as data by the web build
/// (Scripts/legal/pagedata.ts) with `{name}` for what this server decides; they are filled in once, at start-up.
/// </summary>
public static partial class PageWords
{
    private const string WordsFile = "page-words.json";

    public static void MapPageWords(this IEndpointRouteBuilder app, string limits, SiteOptions site, IFileProvider webRoot)
    {
        using var file = webRoot.GetFileInfo(WordsFile).CreateReadStream();
        var languages = JsonNode.Parse(file)!.AsObject();
        using var held = JsonDocument.Parse(limits);
        var facts = held.RootElement;
        foreach (var (language, pages) in languages)
        {
            var answer = Filled(pages!.DeepClone().AsObject(), facts, site).ToJsonString();
            app.MapGet($"/api/pages/{language}", () => Results.Content(answer, "application/json; charset=utf-8"));
        }
    }

    /// <summary>One language's words as this server says them.</summary>
    private static JsonNode Filled(JsonObject pages, JsonElement limits, SiteOptions site)
    {
        var values = limits.EnumerateObject().Where(p => p.Value.ValueKind == JsonValueKind.Number)
            .ToDictionary(p => p.Name, p => p.Value.GetRawText());
        var privacy = pages["privacy"]!.AsObject();
        var said = (string name) => (string)privacy[name]!;
        values["operator"] = site.OperatorName() is { Length: > 0 } named ? named : said("operatorFallback");
        values["proxy"] = site.ProxyName();
        values["backupDays"] = site.BackupDays();

        // Which of the two sets of words the page shows, and the lines that are only said when their setting is.
        var encryption = limits.GetProperty("encryption").GetBoolean();
        var sections = privacy[encryption ? "sectionsEncrypted" : "sections"]!.DeepClone().AsArray();
        foreach (var section in sections)
        {
            var about = (string?)section!["about"];
            if (about == "access" && values["proxy"].Length > 0) section["items"]!.AsArray().Add(said("proxy"));
            if (about == "keeping" && values["backupDays"].Length > 0) section["items"]!.AsArray().Add(said("backups"));
        }
        privacy["sections"] = sections;
        foreach (var spare in (string[])["sectionsEncrypted", "proxy", "backups", "operatorFallback"]) privacy.Remove(spare);

        pages["terms"]!["date"] = limits.GetProperty("termsVersion").GetString();
        var source = site.Source();
        if (source.Length == 0) privacy.Remove("source");
        else
        {
            privacy["source"]!["url"] = source;
            pages["help"]!["linux"]!["url"] = LinuxAppPage(source);
        }

        // "{date}" and "{version}" are the client's to fill: it writes them its own way.
        var text = pages.ToJsonString();
        // The one word whose form turns on its number.
        if (values.GetValueOrDefault("pendingHours") == "1") text = text.Replace("{pendingHours} hours", "1 hour", StringComparison.Ordinal);
        return JsonNode.Parse(Gap().Replace(text, m => values.TryGetValue(m.Groups[1].Value, out var v) ? JsonEncodedText.Encode(v).Value : m.Value))!;
    }

    /// <summary>Where a person gets the Linux app, from the project's address: the same rule as Scripts/pkgsite.ts.</summary>
    public static string LinuxAppPage(string source) => GitHub().Match(source) is { Success: true } found
        ? $"https://{found.Groups[1].Value.ToLowerInvariant()}.github.io/{found.Groups[2].Value}/"
        : $"{source}/releases/latest";

    [GeneratedRegex(@"\{(\w+)\}")]
    private static partial Regex Gap();

    [GeneratedRegex(@"^https://github\.com/([A-Za-z0-9-]+)/([A-Za-z0-9._-]+)/?$")]
    private static partial Regex GitHub();
}
