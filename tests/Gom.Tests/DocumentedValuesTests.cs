using System.Globalization;
using System.Text.RegularExpressions;
using Gom.Web;
using Gom.Web.Auth;
using Gom.Web.Chat;
using Gom.Web.Data;
using Gom.Web.Push;
using Gom.Web.Uploads;

namespace Gom.Tests;

/// <summary>
/// The numbers and lists that the server's two reference documents copy from the code. Unlike other tests these read the
/// expected value from the code: what they check is that the documents still say it.
/// </summary>
// no requirement: the documents say what the code does
public partial class DocumentedValuesTests
{
    private static readonly string Configuration = Repo.Read("docs", "configuration.md");
    private static readonly string Operations = Repo.Read("docs", "operations.md");
    private static readonly Dictionary<string, object> Sections = new()
    {
        ["Uploads"] = new UploadOptions(), ["Push"] = new PushOptions(), ["Calls"] = new CallOptions(), ["Chat"] = new ChatOptions(),
        ["Turn"] = new TurnOptions(), ["Contact"] = new ContactOptions(), ["Server"] = new ServerLimits(),
    };

    /// <summary>A setting's name in backticks with its default in the brackets after it: `Calls__RingSeconds` (45).</summary>
    [GeneratedRegex(@"`(?:(?<section>[A-Za-z]+)__)?(?<name>[A-Za-z]+)`[^`()]{0,45}\((?<value>\d[\d,]*|`?true`?|`?false`?)(?<mb> MB)?")]
    private static partial Regex Documented();

    [Fact]
    public void Each_default_written_after_a_setting_is_the_one_in_the_code()
    {
        var wrong = new List<string>();
        var checkedCount = 0;
        foreach (var match in Documented().Matches(Configuration).Concat(Documented().Matches(Operations)))
        {
            var name = match.Groups["name"].Value;
            // Written short (`MaxFrames`), the name must belong to one section alone.
            var owners = Sections
                .Where(s => (!match.Groups["section"].Success || s.Key == match.Groups["section"].Value) && s.Value.GetType().GetProperty(name) is not null)
                .Select(s => s.Value).ToList();
            if (owners.Count == 0) continue;
            var owner = Assert.Single(owners);
            checkedCount++;
            var value = owner.GetType().GetProperty(name)!.GetValue(owner)!;
            var real = match.Groups["mb"].Success
                ? Number(Convert.ToInt64(value) / (1024 * 1024)) + " MB"
                : value is bool flag ? (flag ? "true" : "false") : Number(Convert.ToInt64(value));
            var written = match.Groups["value"].Value.Trim('`').Replace(",", "") + match.Groups["mb"].Value;
            if (written != real) wrong.Add($"{name}: the document says {written}, the code {real}");
        }
        Assert.Empty(wrong);
        // Fewer means the documents changed how they write a default, and the pattern no longer sees it.
        Assert.True(checkedCount >= 20, $"only {checkedCount} defaults were found to check");
    }

    [Fact]
    public void Other_numbers_and_lists_copied_from_the_code_are_still_the_same()
    {
        var upload = new UploadOptions();
        var push = new PushOptions();
        Assert.Contains($"at most {ConnectionSettings.DefaultMaxPoolSize} database connections", Operations, StringComparison.Ordinal);
        Assert.Contains($"plus {ServerLimits.FilesApartFromConnections}. Set the limit", Operations, StringComparison.Ordinal);
        Assert.All(push.Hosts, host => Assert.Contains($"`{host}`", Operations, StringComparison.Ordinal));
        Assert.Contains($"longer side at most {upload.ImageMaxEdge} px, plus a {upload.ThumbEdge} px small version", Configuration, StringComparison.Ordinal);
        Assert.Contains($"a {AvatarEndpoints.Edge} px WebP with a larger one beside it (at most {AvatarEndpoints.LargeEdge} px", Configuration, StringComparison.Ordinal);
        Assert.Contains($"at most {CoverEndpoints.Width}×{CoverEndpoints.Height}", Configuration, StringComparison.Ordinal);
        Assert.Contains($"a pack holds {StickerPacks.PerPack}.", Configuration, StringComparison.Ordinal);
        Assert.Contains($"({PasswordPolicy.MinLength} characters or more)", Configuration, StringComparison.Ordinal);
        Assert.Contains($"deleted by the server every {Disappearing.Every.TotalSeconds} seconds", Configuration, StringComparison.Ordinal);
    }

    private static string Number(long n) => n.ToString(CultureInfo.InvariantCulture);
}
