using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Gom.Web.Migrations
{
    /// <inheritdoc />
    public partial class Threads : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_conversations_kind",
                table: "conversations");

            migrationBuilder.AddColumn<Guid>(
                name: "parent_id",
                table: "conversations",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "root_message_id",
                table: "conversations",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "thread_closed_at",
                table: "conversations",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "ix_conversations_parent_id",
                table: "conversations",
                column: "parent_id");

            migrationBuilder.AddCheckConstraint(
                name: "ck_conversations_kind",
                table: "conversations",
                sql: "kind IN ('direct', 'group', 'announce', 'thread')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_conversations_parent",
                table: "conversations",
                sql: "(kind = 'thread') = (parent_id IS NOT NULL)");

            migrationBuilder.AddForeignKey(
                name: "fk_conversations_parent_id",
                table: "conversations",
                column: "parent_id",
                principalTable: "conversations",
                principalColumn: "id",
                onDelete: ReferentialAction.Restrict);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "fk_conversations_parent_id",
                table: "conversations");

            migrationBuilder.DropIndex(
                name: "ix_conversations_parent_id",
                table: "conversations");

            migrationBuilder.DropCheckConstraint(
                name: "ck_conversations_kind",
                table: "conversations");

            migrationBuilder.DropCheckConstraint(
                name: "ck_conversations_parent",
                table: "conversations");

            migrationBuilder.DropColumn(
                name: "parent_id",
                table: "conversations");

            migrationBuilder.DropColumn(
                name: "root_message_id",
                table: "conversations");

            migrationBuilder.DropColumn(
                name: "thread_closed_at",
                table: "conversations");

            migrationBuilder.AddCheckConstraint(
                name: "ck_conversations_kind",
                table: "conversations",
                sql: "kind IN ('direct', 'group', 'announce')");
        }
    }
}
