using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Munus.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class RoundPlanLoops : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "CycleNumber",
                table: "RoundSchedules",
                type: "INTEGER",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<string>(
                name: "LoopJson",
                table: "RoundSchedules",
                type: "TEXT",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "CycleNumber",
                table: "Rounds",
                type: "INTEGER",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "CycleNumber",
                table: "RoundSchedules");

            migrationBuilder.DropColumn(
                name: "LoopJson",
                table: "RoundSchedules");

            migrationBuilder.DropColumn(
                name: "CycleNumber",
                table: "Rounds");
        }
    }
}
