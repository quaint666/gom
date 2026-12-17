using System.Text.Json;
using System.Text.RegularExpressions;
using Gom.Web.Chat;
using Gom.Web.Chat.Live;
using Gom.Web.Uploads;

namespace Gom.Tests;

/// <summary>
/// The page's types for what the server sends (api.ts) are written by hand, and the page reads a response as that type without
/// checking it. A field renamed on one side broke the other only when someone used the page. For each of the records below, the names
/// of its JSON fields and those of the page's interface must be the same: a rename or a new field on either side fails here, as an
/// error code missing from the page does (<see cref="ErrorCodeTests"/>). What this does not check: a field's type, or whether it may be
/// null, and the answers the server builds as anonymous objects, which have no type to look at.
/// </summary>
public class ApiShapeTests
{
    /// <summary>The server's record and the page's interface that reads it.</summary>
    private static readonly (Type Server, string Page)[] Shapes =
    [
        (typeof(MessageDto), "ChatMessage"),
        (typeof(PersonDto), "Sender"),
        (typeof(ReplyDto), "Reply"),
        (typeof(ReactionDto), "Reaction"),
        (typeof(NoticeDto), "Notice"),
        (typeof(CallNoticeDto), "CallLine"),
        (typeof(EventDto), "ChatEvent"),
        (typeof(AttachmentDto), "Attachment"),
        (typeof(AttachmentEndpoints.MediaItem), "MediaItem"),
        (typeof(StorageEndpoints.StorageDto), "Storage"),
        (typeof(StorageEndpoints.GroupDto), "GroupUse"),
        (typeof(StorageEndpoints.PersonDto), "PersonUse"),
        (typeof(StorageEndpoints.Totals), "Totals"),
        (typeof(FileTrim.TrimResult), "TrimResult"),
        (typeof(MessageTrim.TrimResult), "MessageTrimResult"),
    ];

    private static string ApiTs()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "Gom.slnx"))) dir = dir.Parent;
        return File.ReadAllText(Path.Combine(dir!.FullName, "src", "Gom.Web", "Scripts", "api.ts"));
    }

    /// <summary>The field names of an interface in api.ts, with those of the interfaces it extends.</summary>
    internal static SortedSet<string> PageFields(string api, string name)
    {
        var header = Regex.Match(api, @"export interface " + name + @"\b([^{]*)\{");
        Assert.True(header.Success, $"api.ts has no interface {name}");
        var fields = new SortedSet<string>(StringComparer.Ordinal);
        foreach (var parent in Regex.Matches(header.Groups[1].Value, @"\bextends\s+([\w\s,]+)").SelectMany(m => m.Groups[1].Value.Split(',', StringSplitOptions.TrimEntries)).Where(p => p.Length > 0))
            fields.UnionWith(PageFields(api, parent));

        var depth = 1;
        var at = header.Index + header.Length;
        var body = new System.Text.StringBuilder();
        while (depth > 0) { var c = api[at++]; depth += c == '{' ? 1 : c == '}' ? -1 : 0; if (depth > 0) body.Append(c); }
        var text = Regex.Replace(Regex.Replace(body.ToString(), @"/\*.*?\*/", "", RegexOptions.Singleline), @"//[^\n]*", "");

        // A field starts at the top level of the braces, after a ";", a "," or a new line, as "name:" or "name?:".
        depth = 0;
        var current = new System.Text.StringBuilder();
        void Take()
        {
            var m = Regex.Match(current.ToString(), @"^\s*(\w+)\??\s*:");
            if (m.Success) fields.Add(m.Groups[1].Value);
            current.Clear();
        }
        foreach (var c in text)
        {
            if (c is '{' or '<' or '(' or '[') depth++;
            if (c is '}' or '>' or ')' or ']') depth--;
            if (depth == 0 && c is ';' or ',' or '\n') Take(); else current.Append(c);
        }
        Take();
        return fields;
    }

    private static SortedSet<string> ServerFields(Type record) =>
        new(record.GetProperties().Select(p => JsonNamingPolicy.CamelCase.ConvertName(p.Name)), StringComparer.Ordinal);

    // no requirement: the server and the page agree on field names
    [Fact]
    public void The_page_reads_each_record_the_server_sends_by_the_same_field_names()
    {
        var api = ApiTs();
        Assert.Contains("id", PageFields(api, "Sender"));   // the reading of api.ts finds fields at all
        Assert.True(PageFields(api, "MessageTrimResult").Contains("conversations"), "an interface's parent was not read");

        var problems = new List<string>();
        foreach (var (server, page) in Shapes)
        {
            var onServer = ServerFields(server);
            var onPage = PageFields(api, page);
            if (onServer.Count == 0) problems.Add($"{server.Name} has no fields to read");
            foreach (var f in onServer.Except(onPage)) problems.Add($"{server.Name}.{f} is sent, but api.ts's {page} has no {f}");
            foreach (var f in onPage.Except(onServer)) problems.Add($"api.ts's {page}.{f} is read, but {server.Name} does not send {f}");
        }
        Assert.Empty(problems);
    }
}
