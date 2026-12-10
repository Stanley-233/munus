using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Munus.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class ReusableInvitations : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "MaxUses",
                table: "Invitations",
                type: "INTEGER",
                nullable: false,
                defaultValue: 1);

            migrationBuilder.AddColumn<int>(
                name: "UseCount",
                table: "Invitations",
                type: "INTEGER",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.Sql("UPDATE Invitations SET UseCount = 1 WHERE RedeemedAt IS NOT NULL");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // A previously used token cannot be offered as fresh by a single-use server.
            migrationBuilder.Sql("UPDATE Invitations SET RevokedAt = unixepoch() WHERE UseCount > 0 AND RedeemedAt IS NULL AND RevokedAt IS NULL");
            migrationBuilder.DropColumn(
                name: "MaxUses",
                table: "Invitations");

            migrationBuilder.DropColumn(
                name: "UseCount",
                table: "Invitations");
        }
    }
}
