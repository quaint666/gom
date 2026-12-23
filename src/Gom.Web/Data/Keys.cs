namespace Gom.Web.Data;

/// <summary>
/// The public half of a person's account key (docs/encryption.md §3): what says "this device is mine", and what friends compare.
/// The server keeps it and never checks anything with it.
/// </summary>
public class AccountKey
{
    public Guid UserId { get; set; }
    public byte[] PublicKey { get; set; } = [];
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
    /// <summary>Signed out, or ended from Settings: never taken again.</summary>
    public DateTimeOffset? RemovedAt { get; set; }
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
