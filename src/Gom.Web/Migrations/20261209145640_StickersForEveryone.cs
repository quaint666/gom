using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Gom.Web.Migrations
{
    /// <inheritdoc />
    public partial class StickersForEveryone : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "maker_id",
                table: "sticker_packs",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "removed_at",
                table: "sticker_packs",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "standard",
                table: "sticker_packs",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.CreateTable(
                name: "sticker_pack_hidden",
                columns: table => new
                {
                    pack_id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_sticker_pack_hidden", x => new { x.user_id, x.pack_id });
                    table.ForeignKey(
                        name: "fk_sticker_pack_hidden_pack_id",
                        column: x => x.pack_id,
                        principalTable: "sticker_packs",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_sticker_pack_hidden_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "sticker_pack_saved",
                columns: table => new
                {
                    pack_id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    saved_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_sticker_pack_saved", x => new { x.user_id, x.pack_id });
                    table.ForeignKey(
                        name: "fk_sticker_pack_saved_pack_id",
                        column: x => x.pack_id,
                        principalTable: "sticker_packs",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_sticker_pack_saved_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "ix_sticker_packs_maker_id",
                table: "sticker_packs",
                column: "maker_id");

            migrationBuilder.CreateIndex(
                name: "ix_sticker_pack_hidden_pack_id",
                table: "sticker_pack_hidden",
                column: "pack_id");

            migrationBuilder.CreateIndex(
                name: "ix_sticker_pack_saved_pack_id",
                table: "sticker_pack_saved",
                column: "pack_id");

            migrationBuilder.AddForeignKey(
                name: "fk_sticker_packs_maker_id",
                table: "sticker_packs",
                column: "maker_id",
                principalTable: "users",
                principalColumn: "id",
                onDelete: ReferentialAction.Restrict);

            // The packs everyone had stay in everyone's picker, as standard ones; a pack chosen for some people becomes saved by those people. (A pack
            // chosen only for conversations is the owner's alone from now on: the per-person and per-conversation choice is gone.)
            migrationBuilder.Sql("UPDATE sticker_packs SET standard = everywhere");
            migrationBuilder.Sql("INSERT INTO sticker_pack_saved (user_id, pack_id, saved_at) SELECT x.user_id, x.pack_id, p.created_at FROM sticker_pack_people x JOIN sticker_packs p ON p.id = x.pack_id");

            migrationBuilder.DropTable(
                name: "sticker_pack_chats");

            migrationBuilder.DropTable(
                name: "sticker_pack_people");

            migrationBuilder.DropColumn(
                name: "everywhere",
                table: "sticker_packs");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "fk_sticker_packs_maker_id",
                table: "sticker_packs");

            migrationBuilder.DropTable(
                name: "sticker_pack_hidden");

            migrationBuilder.DropTable(
                name: "sticker_pack_saved");

            migrationBuilder.DropIndex(
                name: "ix_sticker_packs_maker_id",
                table: "sticker_packs");

            migrationBuilder.DropColumn(
                name: "maker_id",
                table: "sticker_packs");

            migrationBuilder.DropColumn(
                name: "removed_at",
                table: "sticker_packs");

            migrationBuilder.DropColumn(
                name: "standard",
                table: "sticker_packs");

            migrationBuilder.AddColumn<bool>(
                name: "everywhere",
                table: "sticker_packs",
                type: "boolean",
                nullable: false,
                defaultValue: true);

            migrationBuilder.CreateTable(
                name: "sticker_pack_chats",
                columns: table => new
                {
                    pack_id = table.Column<Guid>(type: "uuid", nullable: false),
                    conversation_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_sticker_pack_chats", x => new { x.pack_id, x.conversation_id });
                    table.ForeignKey(
                        name: "fk_sticker_pack_chats_conversation_id",
                        column: x => x.conversation_id,
                        principalTable: "conversations",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_sticker_pack_chats_pack_id",
                        column: x => x.pack_id,
                        principalTable: "sticker_packs",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "sticker_pack_people",
                columns: table => new
                {
                    pack_id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_sticker_pack_people", x => new { x.pack_id, x.user_id });
                    table.ForeignKey(
                        name: "fk_sticker_pack_people_pack_id",
                        column: x => x.pack_id,
                        principalTable: "sticker_packs",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_sticker_pack_people_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "ix_sticker_pack_chats_conversation_id",
                table: "sticker_pack_chats",
                column: "conversation_id");

            migrationBuilder.CreateIndex(
                name: "ix_sticker_pack_people_user_id",
                table: "sticker_pack_people",
                column: "user_id");
        }
    }
}
