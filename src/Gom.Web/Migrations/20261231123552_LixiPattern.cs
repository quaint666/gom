using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Gom.Web.Migrations
{
    /// <inheritdoc />
    public partial class LixiPattern : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_users_pattern",
                table: "users");

            migrationBuilder.DropCheckConstraint(
                name: "ck_conversations_pattern",
                table: "conversations");

            migrationBuilder.DropCheckConstraint(
                name: "ck_conversation_members_pattern",
                table: "conversation_members");

            migrationBuilder.AddCheckConstraint(
                name: "ck_users_pattern",
                table: "users",
                sql: "pattern IN ('plain', 'men', 'tiles', 'terrazzo', 'chanh', 'nonla', 'banhchung', 'drum', 'lotus', 'blossom', 'dao', 'rice', 'lixi')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_conversations_pattern",
                table: "conversations",
                sql: "pattern IS NULL OR pattern IN ('plain', 'men', 'tiles', 'terrazzo', 'chanh', 'nonla', 'banhchung', 'drum', 'lotus', 'blossom', 'dao', 'rice', 'lixi')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_conversation_members_pattern",
                table: "conversation_members",
                sql: "own_pattern IS NULL OR own_pattern IN ('plain', 'men', 'tiles', 'terrazzo', 'chanh', 'nonla', 'banhchung', 'drum', 'lotus', 'blossom', 'dao', 'rice', 'lixi')");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_users_pattern",
                table: "users");

            migrationBuilder.DropCheckConstraint(
                name: "ck_conversations_pattern",
                table: "conversations");

            migrationBuilder.DropCheckConstraint(
                name: "ck_conversation_members_pattern",
                table: "conversation_members");

            migrationBuilder.AddCheckConstraint(
                name: "ck_users_pattern",
                table: "users",
                sql: "pattern IN ('plain', 'men', 'tiles', 'terrazzo', 'chanh', 'nonla', 'banhchung', 'drum', 'lotus', 'blossom', 'dao', 'rice')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_conversations_pattern",
                table: "conversations",
                sql: "pattern IS NULL OR pattern IN ('plain', 'men', 'tiles', 'terrazzo', 'chanh', 'nonla', 'banhchung', 'drum', 'lotus', 'blossom', 'dao', 'rice')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_conversation_members_pattern",
                table: "conversation_members",
                sql: "own_pattern IS NULL OR own_pattern IN ('plain', 'men', 'tiles', 'terrazzo', 'chanh', 'nonla', 'banhchung', 'drum', 'lotus', 'blossom', 'dao', 'rice')");
        }
    }
}
