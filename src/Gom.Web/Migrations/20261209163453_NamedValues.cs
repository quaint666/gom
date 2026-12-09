using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Gom.Web.Migrations
{
    /// <inheritdoc />
    public partial class NamedValues : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_messages_notice",
                table: "messages");

            migrationBuilder.DropCheckConstraint(
                name: "ck_messages_notice_target",
                table: "messages");

            migrationBuilder.DropIndex(
                name: "ix_conversation_members_conversation_id",
                table: "conversation_members");

            migrationBuilder.DropCheckConstraint(
                name: "ck_conversation_members_role",
                table: "conversation_members");

            migrationBuilder.DropIndex(
                name: "ix_calls_state",
                table: "calls");

            migrationBuilder.DropCheckConstraint(
                name: "ck_calls_outcome",
                table: "calls");

            migrationBuilder.DropCheckConstraint(
                name: "ck_calls_state",
                table: "calls");

            migrationBuilder.DropCheckConstraint(
                name: "ck_attachments_kind",
                table: "attachments");

            // The integer codes become names (a row reads in a plain query). The checks and the index on them are dropped above and made again below.
            migrationBuilder.Sql("UPDATE conversation_members SET muted_until = NULL WHERE muted AND muted_until IS NOT NULL");   // for good, or until a time: not both
            migrationBuilder.Sql("ALTER TABLE conversation_members ALTER COLUMN role DROP DEFAULT");
            migrationBuilder.Sql("ALTER TABLE conversation_members ALTER COLUMN role TYPE character varying(10) USING CASE role WHEN 0 THEN 'member' WHEN 1 THEN 'deputy' WHEN 2 THEN 'leader' END");
            migrationBuilder.Sql("ALTER TABLE conversation_members ALTER COLUMN role SET DEFAULT 'member'");
            migrationBuilder.Sql("ALTER TABLE messages ALTER COLUMN notice TYPE character varying(20) USING CASE notice WHEN 1 THEN 'added' WHEN 2 THEN 'removed' WHEN 3 THEN 'left' WHEN 4 THEN 'renamed' WHEN 5 THEN 'files_trimmed' WHEN 6 THEN 'messages_trimmed' WHEN 7 THEN 'restyled' WHEN 8 THEN 'call' WHEN 9 THEN 'disappearing' WHEN 10 THEN 'pictured' END");
            migrationBuilder.Sql("ALTER TABLE calls ALTER COLUMN state TYPE character varying(10) USING CASE state WHEN 1 THEN 'ringing' WHEN 2 THEN 'active' WHEN 3 THEN 'ended' END");
            migrationBuilder.Sql("ALTER TABLE calls ALTER COLUMN outcome TYPE character varying(10) USING CASE outcome WHEN 1 THEN 'completed' WHEN 2 THEN 'missed' WHEN 3 THEN 'declined' WHEN 4 THEN 'busy' WHEN 5 THEN 'failed' END");
            migrationBuilder.Sql("ALTER TABLE attachments ALTER COLUMN kind TYPE character varying(10) USING CASE kind WHEN 0 THEN 'image' WHEN 1 THEN 'file' WHEN 2 THEN 'video' END");

            migrationBuilder.AddCheckConstraint(
                name: "ck_messages_notice",
                table: "messages",
                sql: "notice IS NULL OR notice IN ('added', 'removed', 'left', 'renamed', 'files_trimmed', 'messages_trimmed', 'restyled', 'call', 'disappearing', 'pictured')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_messages_notice_target",
                table: "messages",
                sql: "(notice IS NOT NULL AND notice IN ('added', 'removed')) = (notice_target_id IS NOT NULL)");

            migrationBuilder.CreateIndex(
                name: "ix_conversation_members_conversation_id",
                table: "conversation_members",
                column: "conversation_id",
                unique: true,
                filter: "role = 'leader'");

            migrationBuilder.AddCheckConstraint(
                name: "ck_conversation_members_mute",
                table: "conversation_members",
                sql: "NOT (muted AND muted_until IS NOT NULL)");

            migrationBuilder.AddCheckConstraint(
                name: "ck_conversation_members_pin",
                table: "conversation_members",
                sql: "pinned_at IS NOT NULL OR pin_order = 0");

            migrationBuilder.AddCheckConstraint(
                name: "ck_conversation_members_role",
                table: "conversation_members",
                sql: "role IN ('member', 'deputy', 'leader')");

            migrationBuilder.CreateIndex(
                name: "ix_calls_state",
                table: "calls",
                column: "state",
                filter: "state IN ('ringing', 'active')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_calls_outcome",
                table: "calls",
                sql: "(state = 'ended') = (outcome IS NOT NULL) AND (outcome IS NULL OR outcome IN ('completed', 'missed', 'declined', 'busy', 'failed'))");

            migrationBuilder.AddCheckConstraint(
                name: "ck_calls_state",
                table: "calls",
                sql: "state IN ('ringing', 'active', 'ended')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_attachments_kind",
                table: "attachments",
                sql: "kind IN ('image', 'file', 'video')");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_messages_notice",
                table: "messages");

            migrationBuilder.DropCheckConstraint(
                name: "ck_messages_notice_target",
                table: "messages");

            migrationBuilder.DropIndex(
                name: "ix_conversation_members_conversation_id",
                table: "conversation_members");

            migrationBuilder.DropCheckConstraint(
                name: "ck_conversation_members_mute",
                table: "conversation_members");

            migrationBuilder.DropCheckConstraint(
                name: "ck_conversation_members_pin",
                table: "conversation_members");

            migrationBuilder.DropCheckConstraint(
                name: "ck_conversation_members_role",
                table: "conversation_members");

            migrationBuilder.DropIndex(
                name: "ix_calls_state",
                table: "calls");

            migrationBuilder.DropCheckConstraint(
                name: "ck_calls_outcome",
                table: "calls");

            migrationBuilder.DropCheckConstraint(
                name: "ck_calls_state",
                table: "calls");

            migrationBuilder.DropCheckConstraint(
                name: "ck_attachments_kind",
                table: "attachments");

            migrationBuilder.Sql("ALTER TABLE conversation_members ALTER COLUMN role DROP DEFAULT");
            migrationBuilder.Sql("ALTER TABLE conversation_members ALTER COLUMN role TYPE integer USING CASE role WHEN 'member' THEN 0 WHEN 'deputy' THEN 1 WHEN 'leader' THEN 2 END");
            migrationBuilder.Sql("ALTER TABLE conversation_members ALTER COLUMN role SET DEFAULT 0");
            migrationBuilder.Sql("ALTER TABLE messages ALTER COLUMN notice TYPE integer USING CASE notice WHEN 'added' THEN 1 WHEN 'removed' THEN 2 WHEN 'left' THEN 3 WHEN 'renamed' THEN 4 WHEN 'files_trimmed' THEN 5 WHEN 'messages_trimmed' THEN 6 WHEN 'restyled' THEN 7 WHEN 'call' THEN 8 WHEN 'disappearing' THEN 9 WHEN 'pictured' THEN 10 END");
            migrationBuilder.Sql("ALTER TABLE calls ALTER COLUMN state TYPE integer USING CASE state WHEN 'ringing' THEN 1 WHEN 'active' THEN 2 WHEN 'ended' THEN 3 END");
            migrationBuilder.Sql("ALTER TABLE calls ALTER COLUMN outcome TYPE integer USING CASE outcome WHEN 'completed' THEN 1 WHEN 'missed' THEN 2 WHEN 'declined' THEN 3 WHEN 'busy' THEN 4 WHEN 'failed' THEN 5 END");
            migrationBuilder.Sql("ALTER TABLE attachments ALTER COLUMN kind TYPE integer USING CASE kind WHEN 'image' THEN 0 WHEN 'file' THEN 1 WHEN 'video' THEN 2 END");

            migrationBuilder.AddCheckConstraint(
                name: "ck_messages_notice",
                table: "messages",
                sql: "notice IS NULL OR notice IN (1, 2, 3, 4, 5, 6, 7, 8, 9, 10)");

            migrationBuilder.AddCheckConstraint(
                name: "ck_messages_notice_target",
                table: "messages",
                sql: "(notice IS NOT NULL AND notice IN (1, 2)) = (notice_target_id IS NOT NULL)");

            migrationBuilder.CreateIndex(
                name: "ix_conversation_members_conversation_id",
                table: "conversation_members",
                column: "conversation_id",
                unique: true,
                filter: "role = 2");

            migrationBuilder.AddCheckConstraint(
                name: "ck_conversation_members_role",
                table: "conversation_members",
                sql: "role IN (0, 1, 2)");

            migrationBuilder.CreateIndex(
                name: "ix_calls_state",
                table: "calls",
                column: "state",
                filter: "state IN (1, 2)");

            migrationBuilder.AddCheckConstraint(
                name: "ck_calls_outcome",
                table: "calls",
                sql: "(state = 3) = (outcome IS NOT NULL) AND (outcome IS NULL OR outcome IN (1, 2, 3, 4, 5))");

            migrationBuilder.AddCheckConstraint(
                name: "ck_calls_state",
                table: "calls",
                sql: "state IN (1, 2, 3)");

            migrationBuilder.AddCheckConstraint(
                name: "ck_attachments_kind",
                table: "attachments",
                sql: "kind in (0, 1, 2)");
        }
    }
}
