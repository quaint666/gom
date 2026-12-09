using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Gom.Web.Migrations
{
    /// <inheritdoc />
    public partial class DataClean : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Whatever the new checks would refuse is made right first (none is expected: the code never wrote such a value).
            const string palettes = "('ngoc', 'la', 'troi', 'man', 'nghe')";
            const string patterns = "('plain', 'men', 'tiles', 'terrazzo', 'chanh', 'nonla', 'banhchung', 'drum', 'lotus', 'blossom', 'dao', 'rice')";
            migrationBuilder.Sql($"UPDATE users SET palette = 'ngoc' WHERE palette NOT IN {palettes}");
            migrationBuilder.Sql($"UPDATE users SET pattern = 'plain' WHERE pattern NOT IN {patterns}");
            migrationBuilder.Sql($"UPDATE conversations SET palette = NULL WHERE palette IS NOT NULL AND palette NOT IN {palettes}");
            migrationBuilder.Sql($"UPDATE conversations SET pattern = NULL WHERE pattern IS NOT NULL AND pattern NOT IN {patterns}");
            migrationBuilder.Sql($"UPDATE conversation_members SET own_palette = NULL WHERE own_palette IS NOT NULL AND own_palette NOT IN {palettes}");
            migrationBuilder.Sql($"UPDATE conversation_members SET own_pattern = NULL WHERE own_pattern IS NOT NULL AND own_pattern NOT IN {patterns}");
            migrationBuilder.Sql("UPDATE conversations SET disappear_seconds = NULL WHERE disappear_seconds <= 0");
            migrationBuilder.Sql("UPDATE sessions SET expires_at = created_at WHERE expires_at < created_at");
            migrationBuilder.Sql("UPDATE attachments SET size = 0 WHERE size < 0");
            migrationBuilder.Sql("UPDATE attachments SET width = NULL WHERE width <= 0");
            migrationBuilder.Sql("UPDATE attachments SET height = NULL WHERE height <= 0");
            migrationBuilder.Sql("UPDATE attachments SET duration_ms = NULL WHERE duration_ms < 0");
            migrationBuilder.Sql("UPDATE custom_stickers SET position = 0 WHERE position < 0");

            migrationBuilder.DropForeignKey(
                name: "fk_one_time_links_consumed_by",
                table: "one_time_links");

            migrationBuilder.DropIndex(
                name: "ix_one_time_links_consumed_by",
                table: "one_time_links");

            migrationBuilder.DropIndex(
                name: "ix_calls_state",
                table: "calls");

            migrationBuilder.DropIndex(
                name: "ix_attachments_message_id",
                table: "attachments");

            migrationBuilder.DropColumn(
                name: "consumed_by",
                table: "one_time_links");

            migrationBuilder.AlterColumn<string>(
                name: "reply_to",
                table: "contact_messages",
                type: "character varying(1600)",
                maxLength: 1600,
                nullable: true,
                oldClrType: typeof(string),
                oldType: "text",
                oldNullable: true);

            migrationBuilder.AlterColumn<string>(
                name: "body",
                table: "contact_messages",
                type: "character varying(16000)",
                maxLength: 16000,
                nullable: false,
                oldClrType: typeof(string),
                oldType: "text");

            migrationBuilder.AddCheckConstraint(
                name: "ck_users_palette",
                table: "users",
                sql: "palette IN ('ngoc', 'la', 'troi', 'man', 'nghe')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_users_pattern",
                table: "users",
                sql: "pattern IN ('plain', 'men', 'tiles', 'terrazzo', 'chanh', 'nonla', 'banhchung', 'drum', 'lotus', 'blossom', 'dao', 'rice')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_sessions_expiry",
                table: "sessions",
                sql: "expires_at >= created_at");

            migrationBuilder.AddCheckConstraint(
                name: "ck_custom_stickers_position",
                table: "custom_stickers",
                sql: "position >= 0");

            migrationBuilder.AddCheckConstraint(
                name: "ck_custom_stickers_type",
                table: "custom_stickers",
                sql: "content_type IN ('image/webp', 'image/gif')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_conversations_disappear",
                table: "conversations",
                sql: "disappear_seconds IS NULL OR disappear_seconds > 0");

            migrationBuilder.AddCheckConstraint(
                name: "ck_conversations_palette",
                table: "conversations",
                sql: "palette IS NULL OR palette IN ('ngoc', 'la', 'troi', 'man', 'nghe')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_conversations_pattern",
                table: "conversations",
                sql: "pattern IS NULL OR pattern IN ('plain', 'men', 'tiles', 'terrazzo', 'chanh', 'nonla', 'banhchung', 'drum', 'lotus', 'blossom', 'dao', 'rice')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_conversation_members_palette",
                table: "conversation_members",
                sql: "own_palette IS NULL OR own_palette IN ('ngoc', 'la', 'troi', 'man', 'nghe')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_conversation_members_pattern",
                table: "conversation_members",
                sql: "own_pattern IS NULL OR own_pattern IN ('plain', 'men', 'tiles', 'terrazzo', 'chanh', 'nonla', 'banhchung', 'drum', 'lotus', 'blossom', 'dao', 'rice')");

            migrationBuilder.CreateIndex(
                name: "ix_calls_state",
                table: "calls",
                column: "state",
                filter: "state IN (1, 2)");

            migrationBuilder.AddCheckConstraint(
                name: "ck_attachments_duration",
                table: "attachments",
                sql: "duration_ms IS NULL OR duration_ms >= 0");

            migrationBuilder.AddCheckConstraint(
                name: "ck_attachments_picture",
                table: "attachments",
                sql: "(width IS NULL OR width > 0) AND (height IS NULL OR height > 0)");

            migrationBuilder.AddCheckConstraint(
                name: "ck_attachments_size",
                table: "attachments",
                sql: "size >= 0");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_users_palette",
                table: "users");

            migrationBuilder.DropCheckConstraint(
                name: "ck_users_pattern",
                table: "users");

            migrationBuilder.DropCheckConstraint(
                name: "ck_sessions_expiry",
                table: "sessions");

            migrationBuilder.DropCheckConstraint(
                name: "ck_custom_stickers_position",
                table: "custom_stickers");

            migrationBuilder.DropCheckConstraint(
                name: "ck_custom_stickers_type",
                table: "custom_stickers");

            migrationBuilder.DropCheckConstraint(
                name: "ck_conversations_disappear",
                table: "conversations");

            migrationBuilder.DropCheckConstraint(
                name: "ck_conversations_palette",
                table: "conversations");

            migrationBuilder.DropCheckConstraint(
                name: "ck_conversations_pattern",
                table: "conversations");

            migrationBuilder.DropCheckConstraint(
                name: "ck_conversation_members_palette",
                table: "conversation_members");

            migrationBuilder.DropCheckConstraint(
                name: "ck_conversation_members_pattern",
                table: "conversation_members");

            migrationBuilder.DropIndex(
                name: "ix_calls_state",
                table: "calls");

            migrationBuilder.DropCheckConstraint(
                name: "ck_attachments_duration",
                table: "attachments");

            migrationBuilder.DropCheckConstraint(
                name: "ck_attachments_picture",
                table: "attachments");

            migrationBuilder.DropCheckConstraint(
                name: "ck_attachments_size",
                table: "attachments");

            migrationBuilder.AddColumn<Guid>(
                name: "consumed_by",
                table: "one_time_links",
                type: "uuid",
                nullable: true);

            migrationBuilder.AlterColumn<string>(
                name: "reply_to",
                table: "contact_messages",
                type: "text",
                nullable: true,
                oldClrType: typeof(string),
                oldType: "character varying(1600)",
                oldMaxLength: 1600,
                oldNullable: true);

            migrationBuilder.AlterColumn<string>(
                name: "body",
                table: "contact_messages",
                type: "text",
                nullable: false,
                oldClrType: typeof(string),
                oldType: "character varying(16000)",
                oldMaxLength: 16000);

            migrationBuilder.CreateIndex(
                name: "ix_one_time_links_consumed_by",
                table: "one_time_links",
                column: "consumed_by");

            migrationBuilder.CreateIndex(
                name: "ix_calls_state",
                table: "calls",
                column: "state");

            migrationBuilder.CreateIndex(
                name: "ix_attachments_message_id",
                table: "attachments",
                column: "message_id");

            migrationBuilder.AddForeignKey(
                name: "fk_one_time_links_consumed_by",
                table: "one_time_links",
                column: "consumed_by",
                principalTable: "users",
                principalColumn: "id",
                onDelete: ReferentialAction.Restrict);
        }
    }
}
