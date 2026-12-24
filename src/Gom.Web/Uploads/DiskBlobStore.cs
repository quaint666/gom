using System.Text.RegularExpressions;

namespace Gom.Web.Uploads;

/// <summary>Uploads as files in one folder tree: root/ab/ab12... (the first two letters spread them over folders).</summary>
public sealed partial class DiskBlobStore : IBlobStore
{
    private readonly string _root;

    public DiskBlobStore(string root)
    {
        if (string.IsNullOrWhiteSpace(root)) throw new ArgumentException("The uploads folder is not set.", nameof(root));
        _root = Path.GetFullPath(root);
        Directory.CreateDirectory(_root);
        RemoveStaleTemps(StaleTempAge);
    }

    /// <summary>A temporary file older than this was left by a write that never finished (the process was killed); no live write takes this long.</summary>
    public static readonly TimeSpan StaleTempAge = TimeSpan.FromHours(1);

    /// <summary>Deletes the temporary files an interrupted write left behind, so they do not pile up in the uploads folder (and its backup).</summary>
    public void RemoveStaleTemps(TimeSpan olderThan)
    {
        foreach (var file in Directory.EnumerateFiles(_root, "*.tmp", SearchOption.AllDirectories))
        {
            try { if (DateTime.UtcNow - File.GetLastWriteTimeUtc(file) > olderThan) File.Delete(file); }
            catch (IOException) { }   // in use or already gone: the next start tries again
        }
    }

    // Only what this server makes: a GUID, and optionally ".t", ".l" or ".c" (AttachmentFiles.Small, Large, Cover). Anything else (a slash, "..", a drive) never reaches the disk.
    [GeneratedRegex(@"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(\.[tlc])?$")]
    private static partial Regex Valid();

    private string PathOf(string name)
    {
        if (!Valid().IsMatch(name)) throw new ArgumentException("Not a name this store makes.", nameof(name));
        return Path.Combine(_root, name[..2], name);
    }

    /// <summary>
    /// Every way in puts a file where it belongs like this: <paramref name="fill"/> writes it beside the final place, and only if it
    /// says true is it moved into place, so a reader never sees half a file, a crash leaves no broken upload, and a refused one (false,
    /// or an exception) leaves nothing behind.
    /// </summary>
    private static async Task<bool> PlaceAsync(string path, Func<string, Task<bool>> fill)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var temp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            if (!await fill(temp)) return false;
            File.Move(temp, path, overwrite: true);
            return true;
        }
        finally { if (File.Exists(temp)) File.Delete(temp); }
    }

    public async Task WriteAsync(string name, ReadOnlyMemory<byte> bytes, CancellationToken ct) =>
        await PlaceAsync(PathOf(name), async temp =>
        {
            await File.WriteAllBytesAsync(temp, bytes, ct);
            return true;
        });

    public async Task<long?> WriteStreamAsync(string name, ReadOnlyMemory<byte> head, Stream rest, long limit, CancellationToken ct)
    {
        long? stored = null;
        // Over the limit, the part written is thrown away.
        await PlaceAsync(PathOf(name), async temp =>
        {
            long written = head.Length;
            if (written > limit) return false;
            await using (var output = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None, 81_920, FileOptions.Asynchronous))
            {
                await output.WriteAsync(head, ct);
                var chunk = new byte[81_920];
                int n;
                while ((n = await rest.ReadAsync(chunk, ct)) > 0)
                {
                    written += n;
                    if (written > limit) return false;
                    await output.WriteAsync(chunk.AsMemory(0, n), ct);
                }
            }
            stored = written;
            return true;
        });
        return stored;
    }

    public async Task<bool> CopyAsync(string from, string to, CancellationToken ct)
    {
        var source = PathOf(from);
        var path = PathOf(to);
        if (!File.Exists(source)) return false;
        return await PlaceAsync(path, async temp =>
        {
            try
            {
                await using var input = new FileStream(source, FileMode.Open, FileAccess.Read, FileShare.Read, 81_920, FileOptions.Asynchronous | FileOptions.SequentialScan);
                await using var output = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None, 81_920, FileOptions.Asynchronous);
                await input.CopyToAsync(output, ct);
                return true;
            }
            catch (FileNotFoundException) { return false; }   // taken back while it was being copied
        });
    }

    public Stream? OpenRead(string name)
    {
        var path = PathOf(name);
        return File.Exists(path) ? new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read, 4096, FileOptions.Asynchronous | FileOptions.SequentialScan) : null;
    }

    public Stream? OpenEdit(string name)
    {
        var path = PathOf(name);
        return File.Exists(path) ? new FileStream(path, FileMode.Open, FileAccess.ReadWrite, FileShare.None) : null;
    }

    public IEnumerable<StoredBlob> List() =>
        Directory.EnumerateFiles(_root, "*", SearchOption.AllDirectories)
            .Where(file => Valid().IsMatch(Path.GetFileName(file)) && file == PathOf(Path.GetFileName(file)))
            .Select(file => new StoredBlob(Path.GetFileName(file), File.GetLastWriteTimeUtc(file)));

    public void Delete(string name)
    {
        var path = PathOf(name);
        if (File.Exists(path)) File.Delete(path);
    }
}
