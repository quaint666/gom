namespace Gom.Web.Data;

/// <summary>
/// The public half of a person's account key (docs/encryption.md §3): what says "this device is mine", and what friends compare.
/// The server keeps it and never checks anything with it.
/// </summary>
public class AccountKey
{
    public Guid UserId { get; set; }
    public byte[] PublicKey { get; set; } = [];
    /// <summary>1 for the first keys, one more after each start-over.</summary>
    public int Generation { get; set; } = 1;
    public DateTimeOffset CreatedAt { get; set; }
    /// <summary>What others seal to when handing this person earlier keys, and the account key's signature over it (E2E-54).</summary>
    public byte[]? EncryptionKey { get; set; }
    public byte[]? EncryptionCertificate { get; set; }
}

/// <summary>An account key that was started over: it does nothing any more, and stays so what it vouched for can still be checked.</summary>
public class RetiredAccountKey
{
    public Guid UserId { get; set; }
    public int Generation { get; set; }
    public byte[] PublicKey { get; set; } = [];
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset RetiredAt { get; set; }
}

/// <summary>
/// One chat's content key, sealed on a device of one person under their backup key. Added, never changed: a backup that any device
/// could rewrite could lose keys another had put there.
/// </summary>
public class ContentKey
{
    public Guid UserId { get; set; }
    /// <summary>The <see cref="AccountKey.Generation"/> whose backup key sealed it.</summary>
    public int Generation { get; set; }
    public Guid ConversationId { get; set; }
    /// <summary>The chat's key number.</summary>
    public int Number { get; set; }
    public byte[] Sealed { get; set; } = [];
}

/// <summary>
/// One content key another member's device sealed to a person who had no other way to it, and signed. Added, never changed.
/// </summary>
public class KeyHandover
{
    public Guid UserId { get; set; }
    /// <summary>The <see cref="AccountKey.Generation"/> it was sealed for.</summary>
    public int Generation { get; set; }
    public Guid ConversationId { get; set; }
    public int Number { get; set; }
    /// <summary>The device that sealed and signed it.</summary>
    public Guid DeviceId { get; set; }
    public byte[] Sealed { get; set; } = [];
    public byte[] Signature { get; set; } = [];
}

/// <summary>
/// The same in a group, one for each device that handed it (E2E-86): a member who hands a wrong key does not take the place of
/// another's right one. The receiver tries each.
/// </summary>
public class GroupHandover
{
    public Guid UserId { get; set; }
    /// <summary>The <see cref="AccountKey.Generation"/> it was sealed for.</summary>
    public int Generation { get; set; }
    public Guid ConversationId { get; set; }
    public int Number { get; set; }
    /// <summary>The device that sealed and signed it.</summary>
    public Guid DeviceId { get; set; }
    public byte[] Sealed { get; set; } = [];
    public byte[] Signature { get; set; } = [];
}

/// <summary>
/// What a person's devices keep about one other person's account key, sealed under their backup key (E2E-60). The newest replaces
/// the one before: the devices merge, so an older row does no harm.
/// </summary>
public class KeptPin
{
    public Guid UserId { get; set; }
    /// <summary>The <see cref="AccountKey.Generation"/> whose backup key sealed it.</summary>
    public int Generation { get; set; }
    public Guid AboutId { get; set; }
    public byte[] Sealed { get; set; } = [];
}

/// <summary>
/// The keys a chat agrees on by MLS (docs/encryption.md §3, §4), as far as the server holds them: it cannot read or check any of
/// it, it only keeps the steps in one order.
/// </summary>
public class ChatKeys
{
    public Guid ConversationId { get; set; }
    /// <summary>The MLS suite, fixed when the chat's keys are made.</summary>
    public int Suite { get; set; }
    /// <summary>The number of the last step, which is the key number messages are sealed under.</summary>
    public int Number { get; set; }
    /// <summary>What a device needs to add itself (MLS GroupInfo with the tree).</summary>
    public byte[] GroupInfo { get; set; } = [];
    /// <summary>The devices in the group, as the device that made the last step says.</summary>
    public Guid[] Devices { get; set; } = [];
    /// <summary>A group's people as the last step lists them; none for a one-to-one chat.</summary>
    public Guid[] People { get; set; } = [];
    /// <summary>Someone has come or gone since the last step, so the next message needs a new one.</summary>
    public bool Renew { get; set; }
}

/// <summary>One step of a chat's keys. The first makes the group and carries no commit; nor does one that starts them again.</summary>
public class KeyStep
{
    public Guid ConversationId { get; set; }
    public int Number { get; set; }
    public byte[]? Commit { get; set; }
    /// <summary>What the devices this step adds need to join at it (MLS Welcome).</summary>
    public byte[]? Welcome { get; set; }
    /// <summary>The devices it adds that way.</summary>
    public Guid[] Added { get; set; } = [];
    /// <summary>A new group of its maker's device alone, in place of one that is stuck (E2E-89).</summary>
    public bool Restart { get; set; }
    public Guid DeviceId { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
}

/// <summary>One browser or app that holds a person's keys, under an id it chose itself and keeps.</summary>
public class Device
{
    public Guid Id { get; set; }
    public Guid UserId { get; set; }
    /// <summary>The session it last used; null once that session's row is deleted.</summary>
    public Guid? SessionId { get; set; }
    public byte[] PublicKey { get; set; } = [];
    /// <summary>The account key's signature over this device's key.</summary>
    public byte[] Certificate { get; set; } = [];
    public DateTimeOffset CreatedAt { get; set; }
    /// <summary>Signed out, or ended from Settings: never taken again, and it wipes its keys.</summary>
    public DateTimeOffset? RemovedAt { get; set; }
    /// <summary>Started over, or replaced on its own session: never taken again, but it keeps what it holds (E2E-25).</summary>
    public DateTimeOffset? RetiredAt { get; set; }
    /// <summary>Its MLS key package: with it another device adds this one to a chat's keys while it is away.</summary>
    public byte[]? KeyPackage { get; set; }
    /// <summary>The <see cref="AccountKey.Generation"/> its certificate chains to.</summary>
    public int Generation { get; set; } = 1;
}

/// <summary>What a new device needs, sealed on the person's own devices: the server cannot open either half.</summary>
public class KeyBackup
{
    public Guid UserId { get; set; }
    /// <summary>The backup key, sealed under the recovery key.</summary>
    public byte[] WrappedKey { get; set; } = [];
    /// <summary>The account key and the content keys, sealed under the backup key.</summary>
    public byte[] Data { get; set; } = [];
    /// <summary>Goes up with each new recovery key, so two devices changing it at once cannot undo each other unseen.</summary>
    public int Version { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
}
