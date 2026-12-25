using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Gom.Web.Migrations
{
    /// <inheritdoc />
    public partial class EncryptedMessages : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<byte[]>(
                name: "ciphertext",
                table: "messages",
                type: "bytea",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "device_id",
                table: "messages",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "key_number",
                table: "messages",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<byte[]>(
                name: "signature",
                table: "messages",
                type: "bytea",
                nullable: true);

            migrationBuilder.AddCheckConstraint(
                name: "ck_messages_sealed",
                table: "messages",
                sql: "(key_number IS NULL) = (device_id IS NULL) AND (ciphertext IS NULL) = (signature IS NULL) AND (ciphertext IS NULL OR (key_number IS NOT NULL AND body = '' AND sticker IS NULL AND notice IS NULL))");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_messages_sealed",
                table: "messages");

            migrationBuilder.DropColumn(
                name: "ciphertext",
                table: "messages");

            migrationBuilder.DropColumn(
                name: "device_id",
                table: "messages");

            migrationBuilder.DropColumn(
                name: "key_number",
                table: "messages");

            migrationBuilder.DropColumn(
                name: "signature",
                table: "messages");
        }
    }
}
