using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Gom.Web.Migrations
{
    /// <inheritdoc />
    public partial class RoomTalk : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_messages_notice",
                table: "messages");

            migrationBuilder.AddColumn<Guid>(
                name: "talk_line_id",
                table: "audio_rooms",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "told_at",
                table: "audio_rooms",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddCheckConstraint(
                name: "ck_messages_notice",
                table: "messages",
                sql: "notice IS NULL OR notice IN ('added', 'removed', 'left', 'renamed', 'files_trimmed', 'messages_trimmed', 'restyled', 'call', 'disappearing', 'pictured', 'talk')");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_messages_notice",
                table: "messages");

            migrationBuilder.DropColumn(
                name: "talk_line_id",
                table: "audio_rooms");

            migrationBuilder.DropColumn(
                name: "told_at",
                table: "audio_rooms");

            migrationBuilder.AddCheckConstraint(
                name: "ck_messages_notice",
                table: "messages",
                sql: "notice IS NULL OR notice IN ('added', 'removed', 'left', 'renamed', 'files_trimmed', 'messages_trimmed', 'restyled', 'call', 'disappearing', 'pictured')");
        }
    }
}
