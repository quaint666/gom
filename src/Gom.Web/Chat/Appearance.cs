namespace Gom.Web.Chat;

/// <summary>
/// The six pairs a person can choose for their pages (Ngọc, Lá, Trời, Mận, Nghệ, Son). A code names a block in the stylesheet (`Styles/00-tokens.css`; <c>[data-palette="la"]</c>; the default is also the :root block), and Scripts/theme.ts lists the same codes in the same order; a test keeps the three together.
/// </summary>
public static class Appearance
{
    public const string DefaultPalette = "ngoc";

    public static readonly IReadOnlyList<string> Palettes = ["ngoc", "la", "troi", "man", "nghe", "son"];

    public const string DefaultPattern = "plain";

    /// <summary>
    /// The backgrounds behind the messages. "plain" has none; each other is wwwroot/patterns/{code}.svg, drawn in the colour's own
    /// pattern tone (<c>--pat</c>) through a mask, and named in both string tables; a test keeps them together.
    /// </summary>
    public static readonly IReadOnlyList<string> Patterns = ["plain", "men", "tiles", "terrazzo", "chanh", "nonla", "banhchung", "drum", "lotus", "blossom", "dao", "rice", "lixi"];

    /// <summary>The longest code, for the column.</summary>
    public const int CodeMaxLength = 16;
}
