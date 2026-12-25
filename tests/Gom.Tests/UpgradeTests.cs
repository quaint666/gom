using Gom.Web.Auth;
using System.Net;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Tests;

/// <summary>
/// An upgrade, not only a fresh install: a database as the first 3.0.0 made it, with a family's rows in it, takes every migration
/// since and keeps them. The rows are written as SQL against that first schema, so the test does not follow the model as it changes.
/// </summary>
public sealed class UpgradeTests(AppFixture app) : IClassFixture<AppFixture>
{
    private const string FirstSchema = "20261209175836_Initial";

    private const string Family = """
        INSERT INTO users (id, gom_id, display_name, password_hash, is_owner, created_at) VALUES
            ('00000000-0000-0000-0000-000000000001', 'mom', 'Mẹ', 'hash', true, '2026-12-10T00:00:00Z'),
            ('00000000-0000-0000-0000-000000000002', 'lan', 'Lan', 'hash', false, '2026-12-10T00:00:00Z');
        INSERT INTO conversations (id, kind, direct_key, created_by, created_at, last_seq) VALUES
            ('00000000-0000-0000-0000-00000000000c', 'direct', 'mom-lan', '00000000-0000-0000-0000-000000000001', '2026-12-10T00:00:00Z', 1);
        INSERT INTO conversation_members (conversation_id, user_id, joined_at, last_read_seq) VALUES
            ('00000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-000000000001', '2026-12-10T00:00:00Z', 1),
            ('00000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-000000000002', '2026-12-10T00:00:00Z', 0);
        INSERT INTO messages (id, conversation_id, seq, sender_id, client_id, body, created_at) VALUES
            ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000000c', 1, '00000000-0000-0000-0000-000000000001',
             '00000000-0000-0000-0000-0000000000b1', 'Con ăn cơm chưa?', '2026-12-10T00:00:00Z');
        """;

    [Fact]
    [Trait("Requirement", "OPS-8")]
    public async Task A_database_from_the_first_3_0_0_keeps_its_people_and_messages_through_every_migration_since()
    {
        await using var database = new TestDatabase { MigrateTo = FirstSchema };
        await database.InitializeAsync();
        await using (var old = database.NewContext())
            await old.Database.ExecuteSqlRawAsync(Family, TestContext.Current.CancellationToken);

        await using var db = database.NewContext();
        await db.Database.MigrateAsync(TestContext.Current.CancellationToken);

        Assert.Empty(await db.Database.GetPendingMigrationsAsync(TestContext.Current.CancellationToken));
        Assert.Equal(["Lan", "Mẹ"], await db.Users.OrderBy(u => u.DisplayName).Select(u => u.DisplayName).ToListAsync(TestContext.Current.CancellationToken));
        var message = await db.Messages.SingleAsync(TestContext.Current.CancellationToken);
        Assert.Equal(("Con ăn cơm chưa?", 1L), (message.Body, message.Seq));
        var conversation = await db.Conversations.SingleAsync(TestContext.Current.CancellationToken);
        Assert.Equal(1L, conversation.LastSeq);
        Assert.Equal([0L, 1L], await db.Members.OrderBy(m => m.LastReadSeq).Select(m => m.LastReadSeq).ToListAsync(TestContext.Current.CancellationToken));
    }

    /// <summary>The last schema that stored an account notice's kind as its number.</summary>
    private const string NumberedNotices = "20261225005132_KeyPackages";

    [Fact]
    [Trait("Requirement", "OPS-8")]
    public async Task Account_notices_already_there_keep_what_they_say_when_their_kinds_become_names()
    {
        var ct = TestContext.Current.CancellationToken;
        await using var database = new TestDatabase { MigrateTo = NumberedNotices };
        await database.InitializeAsync();
        await using (var old = database.NewContext())
            await old.Database.ExecuteSqlRawAsync("""
                INSERT INTO users (id, gom_id, display_name, password_hash, is_owner, created_at) VALUES
                    ('00000000-0000-0000-0000-000000000001', 'mom', 'Mẹ', 'hash', true, '2026-12-10T00:00:00Z');
                INSERT INTO account_notices (id, user_id, kind, device_label, at)
                    SELECT gen_random_uuid(), '00000000-0000-0000-0000-000000000001', n, '', timestamptz '2026-12-24T00:00:00Z' + n * interval '1 minute'
                    FROM generate_series(0, 8) AS n;
                """, ct);

        await using var db = database.NewContext();
        await db.Database.MigrateAsync(ct);

        Assert.Equal(["sign_in", "password_changed", "password_reset", "two_step_on", "two_step_off", "reset_link", "encryption_device", "keys_replaced", "recovery_key_changed"],
            await db.Database.SqlQueryRaw<string>("SELECT kind AS \"Value\" FROM account_notices ORDER BY at").ToListAsync(ct));
        Assert.Equal(AccountEvent.RecoveryKeyChanged, (await db.AccountNotices.OrderByDescending(n => n.At).FirstAsync(ct)).Kind);
    }

    /// <summary>
    /// A rollback puts the previous image back on the upgraded database, with what the newer version wrote there. The two deletes
    /// are what 3.7.0's builds run to take back a request to join: they know nothing of the tables added since.
    /// </summary>
    [Fact]
    [Trait("Requirement", "OPS-10")]
    public async Task The_previous_version_can_still_delete_a_join_request_made_on_this_one()
    {
        var ct = TestContext.Current.CancellationToken;
        var (_, owner) = await app.Owner();
        using (var r = await app.Call(HttpMethod.Put, "/api/sign-up-open", new { open = true }, owner))
            Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        using (var r = await app.Call(HttpMethod.Post, "/api/sign-up", new { gomId = "rolled_back", password = AppFixture.Password, note = "Con của cô Lan", acceptTerms = true, acceptTransfer = true, termsVersion = Terms.Version }))
            Assert.Equal(HttpStatusCode.OK, r.StatusCode);

        await using var db = app.Db.NewContext();
        await db.Database.ExecuteSqlRawAsync("DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE gom_id = 'rolled_back')", ct);
        var deleted = await db.Database.ExecuteSqlRawAsync("DELETE FROM users WHERE gom_id = 'rolled_back' AND requested_at IS NOT NULL", ct);

        Assert.Equal(1, deleted);
    }
}
