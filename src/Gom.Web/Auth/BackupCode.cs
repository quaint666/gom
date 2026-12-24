using System.Security.Cryptography;
using System.Text;

namespace Gom.Web.Auth;

/// <summary>
/// The one code that stands in for the phone's 6 digits: 23 characters, 115 random bits, so a plain SHA-256 of it is enough to
/// keep (OWASP ASVS 6.5.2). Crockford's alphabet has no I, L, O or U: what is read off paper is read back right.
/// </summary>
public static class BackupCode
{
    public const int Length = 23;
    private const string Alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

    public static string New() => new(RandomNumberGenerator.GetItems<char>(Alphabet, Length));

    public static byte[] Hash(string code) => SHA256.HashData(Encoding.ASCII.GetBytes(code));

    /// <summary>What was typed, as it was made: any case, with or without spaces and dashes; null when it is no backup code.</summary>
    public static string? Read(string? typed)
    {
        if (typed is null) return null;
        var code = typed.Replace(" ", "", StringComparison.Ordinal).Replace("-", "", StringComparison.Ordinal).ToUpperInvariant()
            .Replace('O', '0').Replace('I', '1').Replace('L', '1');
        return code.Length == Length && code.All(Alphabet.Contains) ? code : null;
    }
}
