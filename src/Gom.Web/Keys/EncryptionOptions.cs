namespace Gom.Web.Keys;

/// <summary>
/// The settings of end-to-end encryption (configuration section "Encryption"; docs/encryption.md §9). It is on; off, the key
/// addresses are not there and pages show nothing, which the tests of readable chats use.
/// </summary>
public sealed class EncryptionOptions
{
    public bool Enabled { get; set; } = true;

    /// <summary>The most devices of one person a group's keys hold (E2E-87).</summary>
    public int DevicesPerPerson { get; set; } = 5;

    /// <summary>A device whose session has not been used for this long is not wanted in a group's keys (E2E-87).</summary>
    public int UnusedDeviceDays { get; set; } = 30;

    /// <summary>
    /// A step's welcome is deleted this long after it (E2E-92): as long as a key package is good for, so none made then can still
    /// be joined with.
    /// </summary>
    public int WelcomeDays { get; set; } = 83;

    /// <summary>A device makes a new key step before sealing when the newest is older than this (E2E-88).</summary>
    public int KeyRefreshDays { get; set; } = 7;
}
