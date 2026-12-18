using System.Net;
using Gom.Web.Data;
using Gom.Web.Uploads;
using Microsoft.Extensions.Logging.Abstractions;

namespace Gom.Tests;

/// <summary>Files no database row names (a delete that never reached the disk) are swept away after a day, but never most of a folder.</summary>
public class OrphanSweepTests(AppFixture app) : IClassFixture<AppFixture>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    /// <summary>A day and an hour from now: everything written during the test counts as old.</summary>
    private static DateTimeOffset NextDay => DateTimeOffset.UtcNow.AddHours(25);

    private string PathIn(string dir, string name) => Path.Combine(dir, name[..2], name);

    private async Task<int> Sweep(string dir, DateTimeOffset now)
    {
        await using var db = app.Db.NewContext();
        return await OrphanCleaner.RunOnce(db, new DiskBlobStore(dir), now, NullLogger.Instance, Ct);
    }

    private static async Task<string> Put(string dir, string? name = null)
    {
        name ??= Guid.NewGuid().ToString();
        await new DiskBlobStore(dir).WriteAsync(name, new byte[] { 1 }, Ct);
        return name;
    }

    private async Task<Guid> SentFile()
    {
        var (a, ca) = await app.Member(); var (b, _) = await app.Member();
        await app.Befriend(a, b);
        using var group = await app.Call(HttpMethod.Post, "/api/conversations/group", new { title = "Nhà", members = new[] { b.GomId } }, ca);
        var chat = (await AppFixture.Json(group)).GetProperty("id").GetGuid();
        using var up = await app.CallBytes(HttpMethod.Post, $"/api/conversations/{chat}/attachments?name=a.txt", [1, 2, 3], ca);
        Assert.Equal(HttpStatusCode.Created, up.StatusCode);
        var id = (await AppFixture.Json(up)).GetProperty("id").GetGuid();
        using var sent = await app.Call(HttpMethod.Post, $"/api/conversations/{chat}/messages", new { clientId = Guid.NewGuid(), body = "x", attachments = new[] { id } }, ca);
        Assert.Equal(HttpStatusCode.OK, sent.StatusCode);
        return id;
    }

    [Fact]
    [Trait("Requirement", "OWN-10")]
    public async Task An_old_file_with_no_row_goes_and_a_young_one_stays()
    {
        var dir = Path.Combine(app.UploadsDir, "..", "gom-sweep-" + Guid.NewGuid().ToString("N"));
        try
        {
            var kept = await Put(dir, (await SentFile()).ToString());
            var orphan = await Put(dir);
            var thumb = await Put(dir, orphan + ".t");

            Assert.Equal(0, await Sweep(dir, DateTimeOffset.UtcNow.AddHours(23)));
            Assert.True(File.Exists(PathIn(dir, orphan)));

            Assert.Equal(2, await Sweep(dir, NextDay));
            Assert.False(File.Exists(PathIn(dir, orphan)));
            Assert.False(File.Exists(PathIn(dir, thumb)));
            Assert.True(File.Exists(PathIn(dir, kept)));
        }
        finally { if (Directory.Exists(dir)) Directory.Delete(dir, recursive: true); }
    }

    [Fact]
    [Trait("Requirement", "OWN-10")]
    public async Task Every_kind_of_row_keeps_its_file_and_a_trimmed_row_does_not()
    {
        var dir = Path.Combine(app.UploadsDir, "..", "gom-sweep-" + Guid.NewGuid().ToString("N"));
        try
        {
            var sent = await SentFile();
            var trimmed = await SentFile();
            Guid avatar = Guid.NewGuid(), groupPicture = Guid.NewGuid(), sticker = Guid.NewGuid(), cover = Guid.NewGuid();
            await using (var db = app.Db.NewContext())
            {
                var file = db.Attachments.Single(a => a.Id == trimmed);
                file.RemovedAt = DateTimeOffset.UtcNow;
                db.Users.First().AvatarId = avatar;
                db.Users.First().CoverId = cover;
                db.Conversations.First(c => c.Kind == ConversationKind.Group).AvatarId = groupPicture;
                var pack = new StickerPack { Id = Guid.NewGuid(), Name = "p" + sticker.ToString("N")[..8], CreatedAt = DateTimeOffset.UtcNow };
                db.StickerPacks.Add(pack);
                db.CustomStickers.Add(new CustomSticker { Id = sticker, PackId = pack.Id, ContentType = "image/webp", CreatedAt = DateTimeOffset.UtcNow, DeletedAt = DateTimeOffset.UtcNow });
                await db.SaveChangesAsync(Ct);
            }
            string[] named = [sent.ToString(), sent + ".t", avatar.ToString(), avatar + ".l", groupPicture.ToString(), groupPicture + ".l", sticker.ToString(), cover + ".c"];
            foreach (var name in named) await Put(dir, name);
            await Put(dir, trimmed.ToString());
            // Not a name the store makes: never touched.
            var other = Path.Combine(dir, "copied-20261203T000000Z");
            await File.WriteAllTextAsync(other, "", Ct);

            Assert.Equal(1, await Sweep(dir, NextDay));
            Assert.False(File.Exists(PathIn(dir, trimmed.ToString())));
            Assert.All(named, name => Assert.True(File.Exists(PathIn(dir, name))));
            Assert.True(File.Exists(other));
        }
        finally { if (Directory.Exists(dir)) Directory.Delete(dir, recursive: true); }
    }

    [Theory]
    [Trait("Requirement", "OWN-10")]
    [InlineData(20, 0, 20)]    // few: swept even when they are everything
    [InlineData(21, 0, 0)]     // more than 20 and more than half: nothing, the database may be the wrong one
    [InlineData(21, 20, 0)]
    [InlineData(21, 21, 21)]   // more than 20 but only half: swept
    public async Task Most_of_a_folder_is_never_swept(int orphans, int young, int swept)
    {
        var dir = Path.Combine(app.UploadsDir, "..", "gom-sweep-" + Guid.NewGuid().ToString("N"));
        try
        {
            var now = NextDay;
            for (var i = 0; i < orphans; i++) await Put(dir);
            // The rest of the folder: files too young to judge.
            for (var i = 0; i < young; i++) File.SetLastWriteTimeUtc(PathIn(dir, await Put(dir)), now.UtcDateTime);

            Assert.Equal(swept, await Sweep(dir, now));
            Assert.Equal(orphans + young - swept, Directory.EnumerateFiles(dir, "*", SearchOption.AllDirectories).Count());
        }
        finally { if (Directory.Exists(dir)) Directory.Delete(dir, recursive: true); }
    }
}
