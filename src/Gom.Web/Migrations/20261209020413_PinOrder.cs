using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Gom.Web.Migrations
{
    /// <inheritdoc />
    public partial class PinOrder : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "pin_order",
                table: "conversation_members",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            // Existing pins keep the order people see now (the latest first). There are four places from here on, so a fifth,
            // the oldest, is unpinned.
            migrationBuilder.Sql("""
                WITH placed AS (
                    SELECT conversation_id, user_id,
                           row_number() OVER (PARTITION BY user_id ORDER BY pinned_at DESC, conversation_id) - 1 AS place
                    FROM conversation_members WHERE pinned_at IS NOT NULL)
                UPDATE conversation_members AS m
                SET pin_order = placed.place, pinned_at = CASE WHEN placed.place < 4 THEN m.pinned_at END
                FROM placed WHERE m.conversation_id = placed.conversation_id AND m.user_id = placed.user_id;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "pin_order",
                table: "conversation_members");
        }
    }
}
