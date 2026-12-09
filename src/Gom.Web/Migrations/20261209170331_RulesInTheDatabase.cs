using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Gom.Web.Migrations
{
    /// <inheritdoc />
    public partial class RulesInTheDatabase : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // What the new rules would refuse, made right first (on a database kept by the rules so far this changes nothing).
            migrationBuilder.Sql("UPDATE users SET display_name = gom_id WHERE btrim(display_name) = ''");
            migrationBuilder.Sql("UPDATE conversations SET title = NULL WHERE title IS NOT NULL AND btrim(title) = ''");
            migrationBuilder.Sql("UPDATE messages SET edited_at = created_at WHERE edited_at < created_at");
            migrationBuilder.Sql("UPDATE messages SET deleted_at = created_at WHERE deleted_at < created_at");
            migrationBuilder.Sql("UPDATE messages SET expires_at = created_at + interval '1 second' WHERE expires_at <= created_at");
            // A token that is not a SHA-256 never matched anything; a push registration with other keys never worked.
            migrationBuilder.Sql("DELETE FROM sessions WHERE length(token_hash) <> 32");
            migrationBuilder.Sql("DELETE FROM invite_uses WHERE link_id IN (SELECT id FROM one_time_links WHERE length(token_hash) <> 32)");
            migrationBuilder.Sql("DELETE FROM one_time_links WHERE length(token_hash) <> 32");
            migrationBuilder.Sql("DELETE FROM push_subscriptions WHERE length(p256dh) <> 65 OR length(auth) <> 16");
            // A message is in one conversation: the upload or the pin that says another is put right (the upload) or dropped (the pin).
            migrationBuilder.Sql("UPDATE attachments a SET conversation_id = m.conversation_id FROM messages m WHERE m.id = a.message_id AND a.conversation_id <> m.conversation_id");
            migrationBuilder.Sql("DELETE FROM message_pins p USING messages m WHERE m.id = p.message_id AND p.conversation_id <> m.conversation_id");
            // Two stickers of one pack in one place: the pack is numbered again, in the order it was.
            migrationBuilder.Sql(@"UPDATE custom_stickers c SET position = r.n FROM (
                SELECT id, row_number() OVER (PARTITION BY pack_id ORDER BY position, created_at, id) - 1 AS n FROM custom_stickers
                WHERE pack_id IN (SELECT pack_id FROM custom_stickers GROUP BY pack_id, position HAVING count(*) > 1)) r
                WHERE c.id = r.id AND c.position <> r.n");

            migrationBuilder.DropForeignKey(
                name: "fk_attachments_message_id",
                table: "attachments");

            migrationBuilder.DropForeignKey(
                name: "fk_message_pins_message_id",
                table: "message_pins");

            migrationBuilder.DropIndex(
                name: "ix_message_pins_message_id",
                table: "message_pins");

            migrationBuilder.DropIndex(
                name: "ix_custom_stickers_pack_id_position",
                table: "custom_stickers");

            migrationBuilder.AddUniqueConstraint(
                name: "ak_messages_id_conversation_id",
                table: "messages",
                columns: new[] { "id", "conversation_id" });

            migrationBuilder.AddCheckConstraint(
                name: "ck_users_name",
                table: "users",
                sql: "btrim(display_name) <> ''");

            migrationBuilder.AddCheckConstraint(
                name: "ck_sessions_token",
                table: "sessions",
                sql: "length(token_hash) = 32");

            migrationBuilder.AddCheckConstraint(
                name: "ck_push_keys",
                table: "push_subscriptions",
                sql: "length(p256dh) = 65 AND length(auth) = 16");

            migrationBuilder.AddCheckConstraint(
                name: "ck_links_token",
                table: "one_time_links",
                sql: "length(token_hash) = 32");

            migrationBuilder.AddCheckConstraint(
                name: "ck_messages_times",
                table: "messages",
                sql: "(edited_at IS NULL OR edited_at >= created_at) AND (deleted_at IS NULL OR deleted_at >= created_at) AND (expires_at IS NULL OR expires_at > created_at)");

            migrationBuilder.CreateIndex(
                name: "ix_message_pins_message_id_conversation_id",
                table: "message_pins",
                columns: new[] { "message_id", "conversation_id" });

            migrationBuilder.CreateIndex(
                name: "ix_custom_stickers_pack_id_position",
                table: "custom_stickers",
                columns: new[] { "pack_id", "position" },
                unique: true);

            migrationBuilder.AddCheckConstraint(
                name: "ck_conversations_title",
                table: "conversations",
                sql: "title IS NULL OR btrim(title) <> ''");

            migrationBuilder.CreateIndex(
                name: "ix_attachments_message_id_conversation_id",
                table: "attachments",
                columns: new[] { "message_id", "conversation_id" });

            migrationBuilder.AddForeignKey(
                name: "fk_attachments_message_id",
                table: "attachments",
                columns: new[] { "message_id", "conversation_id" },
                principalTable: "messages",
                principalColumns: new[] { "id", "conversation_id" },
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.AddForeignKey(
                name: "fk_message_pins_message_id",
                table: "message_pins",
                columns: new[] { "message_id", "conversation_id" },
                principalTable: "messages",
                principalColumns: new[] { "id", "conversation_id" },
                onDelete: ReferentialAction.Restrict);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "fk_attachments_message_id",
                table: "attachments");

            migrationBuilder.DropForeignKey(
                name: "fk_message_pins_message_id",
                table: "message_pins");

            migrationBuilder.DropCheckConstraint(
                name: "ck_users_name",
                table: "users");

            migrationBuilder.DropCheckConstraint(
                name: "ck_sessions_token",
                table: "sessions");

            migrationBuilder.DropCheckConstraint(
                name: "ck_push_keys",
                table: "push_subscriptions");

            migrationBuilder.DropCheckConstraint(
                name: "ck_links_token",
                table: "one_time_links");

            migrationBuilder.DropUniqueConstraint(
                name: "ak_messages_id_conversation_id",
                table: "messages");

            migrationBuilder.DropCheckConstraint(
                name: "ck_messages_times",
                table: "messages");

            migrationBuilder.DropIndex(
                name: "ix_message_pins_message_id_conversation_id",
                table: "message_pins");

            migrationBuilder.DropIndex(
                name: "ix_custom_stickers_pack_id_position",
                table: "custom_stickers");

            migrationBuilder.DropCheckConstraint(
                name: "ck_conversations_title",
                table: "conversations");

            migrationBuilder.DropIndex(
                name: "ix_attachments_message_id_conversation_id",
                table: "attachments");

            migrationBuilder.CreateIndex(
                name: "ix_message_pins_message_id",
                table: "message_pins",
                column: "message_id");

            migrationBuilder.CreateIndex(
                name: "ix_custom_stickers_pack_id_position",
                table: "custom_stickers",
                columns: new[] { "pack_id", "position" });

            migrationBuilder.AddForeignKey(
                name: "fk_attachments_message_id",
                table: "attachments",
                column: "message_id",
                principalTable: "messages",
                principalColumn: "id",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.AddForeignKey(
                name: "fk_message_pins_message_id",
                table: "message_pins",
                column: "message_id",
                principalTable: "messages",
                principalColumn: "id",
                onDelete: ReferentialAction.Restrict);
        }
    }
}
