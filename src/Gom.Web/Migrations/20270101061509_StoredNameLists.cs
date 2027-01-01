using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Gom.Web.Migrations
{
    /// <inheritdoc />
    public partial class StoredNameLists : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddCheckConstraint(
                name: "ck_reports_kind",
                table: "reports",
                sql: "kind IN ('message', 'person', 'group')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_moderation_actions_kind",
                table: "moderation_actions",
                sql: "kind IN ('removed', 'reported')");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_reports_kind",
                table: "reports");

            migrationBuilder.DropCheckConstraint(
                name: "ck_moderation_actions_kind",
                table: "moderation_actions");
        }
    }
}
