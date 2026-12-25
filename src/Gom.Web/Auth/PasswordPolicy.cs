using System.Reflection;

namespace Gom.Web.Auth;

public enum PasswordProblem { None, TooShort, TooLong, TooCommon, HasName }

/// <summary>
/// Length and a list, no composition rules (NIST SP 800-63B): at least 15 characters where the password is the only thing asked for,
/// 10 with two-step sign-in, at most 128; not a common or leaked one; not made of the person's Gom ID or "gom" with digits and signs.
/// Checked when a password is set, never at sign-in: one set before these rules keeps working.
/// </summary>
public static class PasswordPolicy
{
    public const int MinLength = 15;
    public const int MinLengthTwoStep = 10;
    public const int MaxLength = 128;

    private static readonly Lazy<HashSet<string>> Common = new(LoadCommon);

    public static int CommonCount => Common.Value.Count;

    /// <summary>What a person sees as characters, not UTF-16 units or bytes.</summary>
    public static int Length(string password) => new System.Globalization.StringInfo(password).LengthInTextElements;

    public static PasswordProblem Check(string password, string gomId, bool twoStep)
    {
        password = PasswordService.Composed(password);
        var length = Length(password);
        if (length < (twoStep ? MinLengthTwoStep : MinLength)) return PasswordProblem.TooShort;
        if (length > MaxLength) return PasswordProblem.TooLong;
        var lower = password.ToLowerInvariant();
        if (Common.Value.Contains(lower)) return PasswordProblem.TooCommon;
        return MadeOfNames(lower, gomId) ? PasswordProblem.HasName : PasswordProblem.None;
    }

    /// <summary>The Gom ID or "gom" is there, and with it taken out no letter is left.</summary>
    private static bool MadeOfNames(string lower, string gomId)
    {
        var rest = lower.Replace(gomId, "", StringComparison.Ordinal).Replace("gom", "", StringComparison.Ordinal);
        return rest.Length < lower.Length && !rest.Any(char.IsLetter);
    }

    private static HashSet<string> LoadCommon()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("Gom.Web.Auth.common-passwords.txt")
            ?? throw new InvalidOperationException("common-passwords.txt is not embedded.");
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd()
            .Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .ToHashSet(StringComparer.Ordinal);
    }
}
