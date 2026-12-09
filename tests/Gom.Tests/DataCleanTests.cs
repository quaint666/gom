using Gom.Web.Auth;
using Gom.Web.Chat;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Tests;

/// <summary>What has ended is swept away after a grace; the database refuses values the code never writes; one limit, one source.</summary>
public class DataCleanTests(AppFixture app) : IClassFixture<AppFixture>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static Session Made(Guid user, DateTimeOffset created, DateTimeOffset expires, DateTimeOffset? revoked = null) => new()
    {
        Id = Guid.NewGuid(), UserId = user, TokenHash = Guid.NewGuid().ToByteArray(), DeviceLabel = "test", CreatedAt = created, LastSeenAt = created, ExpiresAt = expires, RevokedAt = revoked,
    };

    [Fact]
    public async Task Sessions_and_links_that_ended_long_ago_are_deleted_and_the_rest_are_kept()
    {
        var (person, _) = await app.Member();
        var (owner, _) = await app.Owner();
        var now = DateTimeOffset.UtcNow;
        var old = now.AddDays(-40);
        Session oldRevoked = Made(person.Id, now.AddDays(-60), now.AddDays(30), old), oldExpired = Made(person.Id, now.AddDays(-80), old);
        Session recentRevoked = Made(person.Id, now.AddDays(-5), now.AddDays(30), now.AddDays(-2)), live = Made(person.Id, now.AddDays(-1), now.AddDays(29));
        OneTimeLink Link(DateTimeOffset expires, DateTimeOffset? revoked = null, DateTimeOffset? consumed = null) => new()
        { Id = Guid.NewGuid(), Kind = LinkKind.Invite, TokenHash = Guid.NewGuid().ToByteArray(), CreatedBy = owner.Id, CreatedAt = now.AddDays(-90), ExpiresAt = expires, RevokedAt = revoked, ConsumedAt = consumed };
        OneTimeLink expiredLong = Link(old), revokedLong = Link(now.AddDays(5), old), usedLong = Link(now.AddDays(5), null, old), expiredRecent = Link(now.AddDays(-3)), open = Link(now.AddDays(5));
        await using (var db = app.Db.NewContext())
        {
            db.Sessions.AddRange(oldRevoked, oldExpired, recentRevoked, live);
            db.Links.AddRange(expiredLong, revokedLong, usedLong, expiredRecent, open);
            await db.SaveChangesAsync(Ct);
            db.InviteUses.Add(new InviteUse { LinkId = expiredLong.Id, UserId = person.Id, UsedAt = now.AddDays(-85) });   // an invite's uses go with it
            await db.SaveChangesAsync(Ct);
        }

        await using (var db = app.Db.NewContext()) await EndedCleaner.RunOnce(db, now, 30, Ct);

        await using var check = app.Db.NewContext();
        var sessions = await check.Sessions.Where(s => s.UserId == person.Id).Select(s => s.Id).ToListAsync(Ct);
        Assert.DoesNotContain(oldRevoked.Id, sessions);
        Assert.DoesNotContain(oldExpired.Id, sessions);
        Assert.Contains(recentRevoked.Id, sessions);   // still within its grace
        Assert.Contains(live.Id, sessions);
        var ids = new[] { expiredLong.Id, revokedLong.Id, usedLong.Id, expiredRecent.Id, open.Id };
        var links = await check.Links.Where(l => ids.Contains(l.Id)).Select(l => l.Id).ToListAsync(Ct);
        Assert.Equal(new[] { expiredRecent.Id, open.Id }.Order(), links.Order());
        Assert.False(await check.InviteUses.AnyAsync(u => u.LinkId == expiredLong.Id, Ct));
    }

    [Theory]
    [InlineData("UPDATE users SET palette = 'tim' WHERE gom_id = '{0}'")]
    [InlineData("UPDATE users SET pattern = 'none' WHERE gom_id = '{0}'")]
    [InlineData("UPDATE sessions SET expires_at = created_at - interval '1 second' WHERE user_id = (SELECT id FROM users WHERE gom_id = '{0}')")]
    [InlineData("UPDATE attachments SET size = -1 WHERE uploader_id = (SELECT id FROM users WHERE gom_id = '{0}')")]
    [InlineData("UPDATE attachments SET width = 0 WHERE uploader_id = (SELECT id FROM users WHERE gom_id = '{0}')")]
    [InlineData("UPDATE attachments SET duration_ms = -5 WHERE uploader_id = (SELECT id FROM users WHERE gom_id = '{0}')")]
    [InlineData("UPDATE conversations SET disappear_seconds = 0 WHERE created_by = (SELECT id FROM users WHERE gom_id = '{0}')")]
    [InlineData("UPDATE conversations SET palette = 'tim' WHERE created_by = (SELECT id FROM users WHERE gom_id = '{0}')")]
    [InlineData("UPDATE conversation_members SET own_pattern = 'none' WHERE user_id = (SELECT id FROM users WHERE gom_id = '{0}')")]
    public async Task The_database_refuses_a_value_the_code_never_writes(string sql)
    {
        var (person, _) = await app.Member();
        var (other, _) = await app.Member();
        await app.Befriend(person, other);
        var chat = await app.OpenChat(await app.SignIn(person.GomId), other.GomId);
        await using var db = app.Db.NewContext();
        // Rows for the update to hit: a session (the sign-in made one), a conversation and its members, and a file.
        db.Attachments.Add(new Attachment { Id = Guid.NewGuid(), ConversationId = chat, UploaderId = person.Id, Name = "a", ContentType = "image/png", Size = 1, CreatedAt = DateTimeOffset.UtcNow });
        await db.SaveChangesAsync(Ct);
        await db.Database.ExecuteSqlRawAsync("UPDATE conversations SET created_by = {0} WHERE id = {1}", [person.Id, chat], Ct);
        var refused = await Assert.ThrowsAnyAsync<Exception>(() => db.Database.ExecuteSqlRawAsync(sql.Replace("{0}", person.GomId), Ct));
        Assert.Contains("violates check constraint", refused.ToString());
    }

    [Fact]
    public void One_limit_has_one_source()
    {
        using var db = app.Db.NewContext();
        Assert.Equal(MessageEndpoints.MaxUnits, db.Model.FindEntityType(typeof(Message))!.FindProperty(nameof(Message.Body))!.GetMaxLength());
        Assert.Equal(ContactEndpoints.BodyUnits, db.Model.FindEntityType(typeof(ContactMessage))!.FindProperty(nameof(ContactMessage.Body))!.GetMaxLength());
        Assert.True(ContactEndpoints.BodyUnits >= ContactEndpoints.MaxChars);
    }

    [Fact]
    public async Task A_new_message_and_a_new_call_get_ids_that_sort_by_time()
    {
        var (a, ca) = await app.Member(); var (b, _) = await app.Member();
        await app.Befriend(a, b);
        var chat = await app.OpenChat(ca, b.GomId);
        var ids = new List<Guid>();
        for (var i = 0; i < 3; i++)
        {
            using var r = await app.Call(HttpMethod.Post, $"/api/conversations/{chat}/messages", new { clientId = Guid.NewGuid(), body = "x" + i }, ca);
            ids.Add((await AppFixture.Json(r)).GetProperty("id").GetGuid());
            await Task.Delay(3, Ct);
        }
        Assert.Equal(7, ids[0].Version);
        Assert.Equal(ids.Order(), ids);   // version 7 puts a later one after an earlier one
    }
}
