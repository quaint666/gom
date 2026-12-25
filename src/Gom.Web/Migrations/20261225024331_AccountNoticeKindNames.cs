using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Gom.Web.Migrations
{
    /// <summary>
    /// An account notice's kind becomes its name. Written as SQL: the rows already there hold numbers, which a plain change of type
    /// would turn into "0", "1" and so on. The build production ran then cannot use the table afterwards (the OPS-10 exception).
    /// </summary>
    public partial class AccountNoticeKindNames : Migration
    {
        /// <summary>In the order their numbers had.</summary>
        private const string Names = "'sign_in', 'password_changed', 'password_reset', 'two_step_on', 'two_step_off', 'reset_link', 'encryption_device', 'keys_replaced', 'recovery_key_changed'";

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(name: "ck_account_notices_kind", table: "account_notices");
            migrationBuilder.Sql($"ALTER TABLE account_notices ALTER COLUMN kind TYPE character varying(20) USING (ARRAY[{Names}])[kind + 1];");
            migrationBuilder.AddCheckConstraint(name: "ck_account_notices_kind", table: "account_notices", sql: $"kind IN ({Names})");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(name: "ck_account_notices_kind", table: "account_notices");
            migrationBuilder.Sql($"ALTER TABLE account_notices ALTER COLUMN kind TYPE integer USING array_position(ARRAY[{Names}], kind::text) - 1;");
            migrationBuilder.AddCheckConstraint(name: "ck_account_notices_kind", table: "account_notices", sql: "kind BETWEEN 0 AND 8");
        }
    }
}
