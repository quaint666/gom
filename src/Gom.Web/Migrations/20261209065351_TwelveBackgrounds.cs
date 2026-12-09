using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Gom.Web.Migrations
{
    /// <inheritdoc />
    public partial class TwelveBackgrounds : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Twelve backgrounds replace thirty-four. The eight that carry over keep their code (the art under tiles, lotus and rice is new);
            // any other choice becomes plain, on the account, on a conversation (none for "each person's own") and on each member.
            const string kept = "('plain', 'men', 'tiles', 'terrazzo', 'chanh', 'nonla', 'banhchung', 'drum', 'lotus', 'blossom', 'dao', 'rice')";
            migrationBuilder.Sql($"UPDATE users SET pattern = 'plain' WHERE pattern NOT IN {kept}");
            migrationBuilder.Sql($"UPDATE conversations SET pattern = 'plain' WHERE pattern IS NOT NULL AND pattern NOT IN {kept}");
            migrationBuilder.Sql($"UPDATE conversation_members SET own_pattern = 'plain' WHERE own_pattern IS NOT NULL AND own_pattern NOT IN {kept}");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {

        }
    }
}
