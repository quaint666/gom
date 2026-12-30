using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Gom.Web.Migrations
{
    /// <inheritdoc />
    public partial class SonColour : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_users_palette",
                table: "users");

            migrationBuilder.DropCheckConstraint(
                name: "ck_conversations_palette",
                table: "conversations");

            migrationBuilder.DropCheckConstraint(
                name: "ck_conversation_members_palette",
                table: "conversation_members");

            migrationBuilder.AddCheckConstraint(
                name: "ck_users_palette",
                table: "users",
                sql: "palette IN ('ngoc', 'la', 'troi', 'man', 'nghe', 'son')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_conversations_palette",
                table: "conversations",
                sql: "palette IS NULL OR palette IN ('ngoc', 'la', 'troi', 'man', 'nghe', 'son')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_conversation_members_palette",
                table: "conversation_members",
                sql: "own_palette IS NULL OR own_palette IN ('ngoc', 'la', 'troi', 'man', 'nghe', 'son')");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_users_palette",
                table: "users");

            migrationBuilder.DropCheckConstraint(
                name: "ck_conversations_palette",
                table: "conversations");

            migrationBuilder.DropCheckConstraint(
                name: "ck_conversation_members_palette",
                table: "conversation_members");

            // Whoever chose the new pair has the default again, or the old check could not be put back.
            migrationBuilder.Sql("UPDATE users SET palette = 'ngoc' WHERE palette = 'son'");
            migrationBuilder.Sql("UPDATE conversations SET palette = NULL WHERE palette = 'son'");
            migrationBuilder.Sql("UPDATE conversation_members SET own_palette = NULL WHERE own_palette = 'son'");

            migrationBuilder.AddCheckConstraint(
                name: "ck_users_palette",
                table: "users",
                sql: "palette IN ('ngoc', 'la', 'troi', 'man', 'nghe')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_conversations_palette",
                table: "conversations",
                sql: "palette IS NULL OR palette IN ('ngoc', 'la', 'troi', 'man', 'nghe')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_conversation_members_palette",
                table: "conversation_members",
                sql: "own_palette IS NULL OR own_palette IN ('ngoc', 'la', 'troi', 'man', 'nghe')");
        }
    }
}
