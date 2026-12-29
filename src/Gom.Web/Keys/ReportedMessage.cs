using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Gom.Web.Data;

namespace Gom.Web.Keys;

/// <summary>What one reported message says.</summary>
public sealed record Opened(string Text, bool Sticker);

/// <summary>
/// Opens one encrypted message with the key made for it alone, which its reporter sends (docs/encryption.md §3; the format is
/// Scripts/e2e/envelope.ts). The key opens no other message, and only what the server stored as sent is opened, so the words are
/// those the sender's session sent.
/// </summary>
public static partial class ReportedMessage
{
    private const int Nonce = 12, Tag = 16;

    public static Opened? Open(Message m, byte[]? key)
    {
        if (key is null || m.Ciphertext is not { Length: > Nonce + Tag } sealedBytes) return null;
        var plain = new byte[sealedBytes.Length - Nonce - Tag];
        try
        {
            using var aes = new AesGcm(key, Tag);
            aes.Decrypt(sealedBytes.AsSpan(0, Nonce), sealedBytes.AsSpan(Nonce, plain.Length), sealedBytes.AsSpan(sealedBytes.Length - Tag), plain,
                Framed(m.ConversationId.ToString(), m.SenderId.ToString(), m.ClientId.ToString(), m.ReplyToId?.ToString() ?? "", m.KeyNumber!.Value.ToString(System.Globalization.CultureInfo.InvariantCulture), m.Revision.ToString(System.Globalization.CultureInfo.InvariantCulture)));
            using var content = Read(plain);
            if (content.RootElement.ValueKind != JsonValueKind.Object) return null;
            if (content.RootElement.TryGetProperty("text", out var text) && text.ValueKind == JsonValueKind.String) return new(text.GetString()!, false);
            return content.RootElement.TryGetProperty("sticker", out var sticker) && sticker.ValueKind == JsonValueKind.String ? new("", true) : null;
        }
        catch (Exception e) when (e is CryptographicException or JsonException)
        {
            return null;
        }
    }

    /// <summary>
    /// Reads what the page reads (envelope.ts decodes and then parses): one byte-order mark dropped, any depth, and half of a
    /// two-part character taken as a broken one, so that nothing it shows is beyond reporting.
    /// </summary>
    private static JsonDocument Read(byte[] plain)
    {
        var json = Encoding.UTF8.GetString(plain);
        if (json is ['\uFEFF', ..]) json = json[1..];
        json = HalfCharacter().Replace(json, m => m.Groups["whole"].Success ? m.Value : "\\uFFFD");
        return JsonDocument.Parse(json, new JsonDocumentOptions { MaxDepth = int.MaxValue });
    }

    /// <summary>An escaped half of a surrogate pair standing alone; an escaped backslash and a whole pair are passed over.</summary>
    [GeneratedRegex(@"(?<whole>\\\\|\\u[dD][89abAB][0-9a-fA-F]{2}\\u[dD][c-fC-F][0-9a-fA-F]{2})|\\u[dD][89a-fA-F][0-9a-fA-F]{2}")]
    private static partial Regex HalfCharacter();

    /// <summary>Each part behind its length (envelope.ts `framed`).</summary>
    private static byte[] Framed(params string[] parts)
    {
        using var whole = new MemoryStream();
        Span<byte> length = stackalloc byte[4];
        foreach (var part in parts.Select(Encoding.UTF8.GetBytes))
        {
            BinaryPrimitives.WriteInt32BigEndian(length, part.Length);
            whole.Write(length);
            whole.Write(part);
        }
        return whole.ToArray();
    }
}
