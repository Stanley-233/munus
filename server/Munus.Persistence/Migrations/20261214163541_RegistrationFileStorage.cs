using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Munus.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class RegistrationFileStorage : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Startup drains the staging table only after all files have been written.
            migrationBuilder.Sql("""
                CREATE TABLE SignupFileMigration AS SELECT WorkspaceId, Id, Bytes FROM SignupFile;
                ALTER TABLE SignupFile ADD COLUMN Size INTEGER NOT NULL DEFAULT 0;
                UPDATE SignupFile SET Size = length(Bytes);
                ALTER TABLE SignupFile DROP COLUMN Bytes;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            throw new System.NotSupportedException("Restore the pre-upgrade database backup to recover inline registration files.");
        }
    }
}
