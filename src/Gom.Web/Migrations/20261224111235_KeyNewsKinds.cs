using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Gom.Web.Migrations
{
    /// <inheritdoc />
    public partial class KeyNewsKinds : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_account_notices_kind",
                table: "account_notices");

            migrationBuilder.AddCheckConstraint(
                name: "ck_account_notices_kind",
                table: "account_notices",
                sql: "kind BETWEEN 0 AND 8");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_account_notices_kind",
                table: "account_notices");

            migrationBuilder.AddCheckConstraint(
                name: "ck_account_notices_kind",
                table: "account_notices",
                sql: "kind BETWEEN 0 AND 5");
        }
    }
}
