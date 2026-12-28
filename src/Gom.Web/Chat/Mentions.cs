using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Web.Chat;

/// <summary>
/// Which people a message mentions. A mention is chosen by the sender from the group's members (the page sends their ids) and written
/// in the words as "@" and the name the member has now, so it reads the same wherever it is copied and no Gom ID is shown. The server
/// keeps only the mentions that are real: a current member of this group, not the sender, and written in the words (at the start,
/// or after a space or punctuation, and not run into another word), so nobody is mentioned without it showing. "@all" needs no id.
/// Only in a group: a one-to-one chat has nobody to single out.
/// </summary>
public static class Mentions
{
    /// <summary>The word that mentions everyone in a group. Reserved: no one may take it as their Gom ID.</summary>
    public const string All = "all";

    /// <summary>The most ids one message may name (a group is at most this many).</summary>
    private const int MostAsked = 100;

    private static bool IsWord(char c) => char.IsLetterOrDigit(c) || c == '_';

    /// <summary>
    /// Whether the words have "@name" in them, as written for a mention: not run into the word before ("a@b.com" is not a mention of
    /// "b") or after it ("@Maia" is not a mention of "Mai"), capitals ignored. "@ name" and "@.name" are not mentions.
    /// </summary>
    public static bool Has(string body, string name)
    {
        if (name.Length == 0) return false;
        var needle = "@" + name;
        for (var at = body.IndexOf(needle, StringComparison.OrdinalIgnoreCase); at >= 0; at = body.IndexOf(needle, at + 1, StringComparison.OrdinalIgnoreCase))
        {
            var end = at + needle.Length;
            if ((at == 0 || !IsWord(body[at - 1])) && (end == body.Length || !IsWord(body[end]))) return true;
        }
        return false;
    }

    /// <summary>What a message in this conversation mentions: the members named (that are real) and whether it says "@all".</summary>
    public static async Task<(Guid[] People, bool Everyone)> Resolve(GomDbContext db, Guid conversation, ConversationKind kind, Guid sender,
        string body, IEnumerable<Guid>? asked, CancellationToken ct)
    {
        if (kind is not (ConversationKind.Group or ConversationKind.Thread)) return ([], false);
        var named = await Named(db, conversation, sender, asked, ct);
        return (named.Where(p => Has(body, p.Name)).Select(p => p.Id).ToArray(), Has(body, All));
    }

    /// <summary>
    /// What an encrypted message mentions, told beside it: the members named who are real, and "@all" as said. Whether the words
    /// hold them is for the receiving device to check.
    /// </summary>
    public static async Task<(Guid[] People, bool Everyone)> Beside(GomDbContext db, Guid conversation, ConversationKind kind, Guid sender,
        IEnumerable<Guid>? asked, bool everyone, CancellationToken ct) =>
        kind is ConversationKind.Group or ConversationKind.Thread ? ((await Named(db, conversation, sender, asked, ct)).Select(p => p.Id).ToArray(), everyone) : ([], false);

    /// <summary>Those asked for who are current members, not locked and not the sender.</summary>
    private static async Task<List<(Guid Id, string Name)>> Named(GomDbContext db, Guid conversation, Guid sender, IEnumerable<Guid>? asked, CancellationToken ct)
    {
        var wanted = (asked ?? []).Where(id => id != sender).Distinct().Take(MostAsked).ToList();
        if (wanted.Count == 0) return [];
        var members = await (from m in db.Members.AsNoTracking()
                             where m.ConversationId == conversation && wanted.Contains(m.UserId)
                             join u in db.Users.Unlocked() on m.UserId equals u.Id
                             select new { u.Id, u.DisplayName }).ToListAsync(ct);
        return members.Select(p => (p.Id, p.DisplayName)).ToList();
    }
}
