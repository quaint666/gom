namespace Gom.Web.Keys;

/// <summary>
/// The switch for end-to-end encryption while it is being built (configuration section "Encryption"; docs/encryption.md §9). Off, the
/// key addresses are not there and pages show nothing. It goes once encryption is released, which has no switch.
/// </summary>
public sealed class EncryptionOptions
{
    public bool Enabled { get; set; }
}
