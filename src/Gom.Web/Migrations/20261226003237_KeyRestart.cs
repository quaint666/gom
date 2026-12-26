using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Gom.Web.Migrations
{
    /// <inheritdoc />
    public partial class KeyRestart : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_key_steps_commit",
                table: "key_steps");

            migrationBuilder.AddColumn<bool>(
                name: "restart",
                table: "key_steps",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<bool>(
                name: "listed",
                table: "conversation_members",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddCheckConstraint(
                name: "ck_key_steps_commit",
                table: "key_steps",
                sql: "number > 0 AND (number = 1 OR restart) = (commit IS NULL)");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_key_steps_commit",
                table: "key_steps");

            migrationBuilder.DropColumn(
                name: "restart",
                table: "key_steps");

            migrationBuilder.DropColumn(
                name: "listed",
                table: "conversation_members");

            migrationBuilder.AddCheckConstraint(
                name: "ck_key_steps_commit",
                table: "key_steps",
                sql: "number > 0 AND (number = 1) = (commit IS NULL)");
        }
    }
}
