using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Gom.Web.Migrations
{
    /// <inheritdoc />
    public partial class ChatKeys : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "chat_keys",
                columns: table => new
                {
                    conversation_id = table.Column<Guid>(type: "uuid", nullable: false),
                    suite = table.Column<int>(type: "integer", nullable: false),
                    number = table.Column<int>(type: "integer", nullable: false),
                    group_info = table.Column<byte[]>(type: "bytea", nullable: false),
                    devices = table.Column<Guid[]>(type: "uuid[]", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_chat_keys", x => x.conversation_id);
                    table.CheckConstraint("ck_chat_keys_values", "suite > 0 AND number > 0 AND length(group_info) > 0");
                    table.ForeignKey(
                        name: "fk_chat_keys_conversation_id",
                        column: x => x.conversation_id,
                        principalTable: "conversations",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "key_steps",
                columns: table => new
                {
                    conversation_id = table.Column<Guid>(type: "uuid", nullable: false),
                    number = table.Column<int>(type: "integer", nullable: false),
                    commit = table.Column<byte[]>(type: "bytea", nullable: true),
                    device_id = table.Column<Guid>(type: "uuid", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_key_steps", x => new { x.conversation_id, x.number });
                    table.CheckConstraint("ck_key_steps_commit", "number > 0 AND (number = 1) = (commit IS NULL)");
                    table.ForeignKey(
                        name: "fk_key_steps_conversation_id",
                        column: x => x.conversation_id,
                        principalTable: "chat_keys",
                        principalColumn: "conversation_id",
                        onDelete: ReferentialAction.Cascade);
                });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "key_steps");

            migrationBuilder.DropTable(
                name: "chat_keys");
        }
    }
}
