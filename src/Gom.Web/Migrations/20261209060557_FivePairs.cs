using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Gom.Web.Migrations
{
    /// <inheritdoc />
    public partial class FivePairs : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AlterColumn<string>(
                name: "palette",
                table: "users",
                type: "character varying(16)",
                maxLength: 16,
                nullable: false,
                defaultValue: "ngoc",
                oldClrType: typeof(string),
                oldType: "character varying(16)",
                oldMaxLength: 16,
                oldDefaultValue: "sage");

            // Every old colour choice is reset (decided: users will not mind a mapping's absence): the account's own colour, a conversation's
            // shared colour and each member's own colour. The backgrounds are untouched here.
            migrationBuilder.Sql("UPDATE users SET palette = 'ngoc'");
            migrationBuilder.Sql("UPDATE conversations SET palette = NULL");
            migrationBuilder.Sql("UPDATE conversation_members SET own_palette = NULL");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AlterColumn<string>(
                name: "palette",
                table: "users",
                type: "character varying(16)",
                maxLength: 16,
                nullable: false,
                defaultValue: "sage",
                oldClrType: typeof(string),
                oldType: "character varying(16)",
                oldMaxLength: 16,
                oldDefaultValue: "ngoc");
        }
    }
}
