namespace Gom.Web.Uploads;

public static class AttachmentFiles
{
    /// <summary>After a name: the small version, and a profile picture's larger one.</summary>
    public const string Small = ".t", Large = ".l";

    /// <summary>Removes the bytes of uploads (and profile pictures) whose rows are gone. Called after the database commit, so a failed commit never loses a file.</summary>
    public static void Forget(IBlobStore store, IEnumerable<Guid> ids)
    {
        foreach (var id in ids) { store.Delete(id.ToString()); store.Delete(id + Small); store.Delete(id + Large); }
    }
}
