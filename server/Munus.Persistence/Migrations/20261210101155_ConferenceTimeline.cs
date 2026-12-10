using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Munus.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class ConferenceTimeline : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<long>(
                name: "SimulationAtMs",
                table: "Messages",
                type: "INTEGER",
                nullable: true);

            migrationBuilder.AddColumn<long>(
                name: "SimulationAtMs",
                table: "InstructionRevisions",
                type: "INTEGER",
                nullable: true);

            migrationBuilder.AddColumn<long>(
                name: "SimulationAtMs",
                table: "InstructionReviews",
                type: "INTEGER",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "TimeAnchors",
                columns: table => new
                {
                    ConferenceId = table.Column<Guid>(type: "TEXT", nullable: false),
                    Version = table.Column<int>(type: "INTEGER", nullable: false),
                    RealAtMs = table.Column<long>(type: "INTEGER", nullable: false),
                    SimulationAtMs = table.Column<long>(type: "INTEGER", nullable: false),
                    Rate = table.Column<double>(type: "REAL", nullable: false),
                    Action = table.Column<string>(type: "TEXT", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_TimeAnchors", x => new { x.ConferenceId, x.Version });
                    table.ForeignKey(
                        name: "FK_TimeAnchors_Workspaces_ConferenceId",
                        column: x => x.ConferenceId,
                        principalTable: "Workspaces",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "TimeAnchors");

            migrationBuilder.DropColumn(
                name: "SimulationAtMs",
                table: "Messages");

            migrationBuilder.DropColumn(
                name: "SimulationAtMs",
                table: "InstructionRevisions");

            migrationBuilder.DropColumn(
                name: "SimulationAtMs",
                table: "InstructionReviews");
        }
    }
}
