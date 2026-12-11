using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Munus.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class RoundPlans : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "PlanStepJson",
                table: "Rounds",
                type: "TEXT",
                nullable: true);

            SetAuditActorNullability(migrationBuilder, optional: true);

            migrationBuilder.CreateTable(
                name: "RoundSchedules",
                columns: table => new
                {
                    ConferenceId = table.Column<Guid>(type: "TEXT", nullable: false),
                    Version = table.Column<int>(type: "INTEGER", nullable: false),
                    StepsJson = table.Column<string>(type: "TEXT", nullable: false),
                    Status = table.Column<string>(type: "TEXT", nullable: false),
                    Position = table.Column<int>(type: "INTEGER", nullable: false),
                    CurrentRoundId = table.Column<Guid>(type: "TEXT", nullable: true),
                    DeadlineMs = table.Column<long>(type: "INTEGER", nullable: true),
                    RemainingMs = table.Column<long>(type: "INTEGER", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_RoundSchedules", x => x.ConferenceId);
                    table.ForeignKey(
                        name: "FK_RoundSchedules_Workspaces_ConferenceId",
                        column: x => x.ConferenceId,
                        principalTable: "Workspaces",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_RoundSchedules_DeadlineMs",
                table: "RoundSchedules",
                column: "DeadlineMs");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            SetAuditActorNullability(migrationBuilder, optional: false);
            migrationBuilder.DropTable(name: "RoundSchedules");
            migrationBuilder.Sql("ALTER TABLE Rounds DROP COLUMN PlanStepJson");
        }

        // AuditEvents is a leaf table. Rebuilding it here keeps the entire upgrade inside one
        // transaction. The old schema cannot represent system events; a downgrade with such
        // events rolls back instead of discarding records or attributing them to an account.
        private static void SetAuditActorNullability(MigrationBuilder migrationBuilder, bool optional)
        {
            var constraint = optional ? "NULL" : "NOT NULL";
            migrationBuilder.Sql($"""
                CREATE TABLE AuditEvents_new (
                    Id INTEGER CONSTRAINT PK_AuditEvents PRIMARY KEY AUTOINCREMENT,
                    ConferenceId TEXT NOT NULL REFERENCES Workspaces(Id) ON DELETE RESTRICT,
                    ActorId TEXT {constraint} REFERENCES AspNetUsers(Id) ON DELETE RESTRICT,
                    Source TEXT NOT NULL, Action TEXT NOT NULL, TargetType TEXT NOT NULL,
                    TargetId TEXT NOT NULL, RelatedId TEXT, OccurredAt INTEGER NOT NULL, DetailsJson TEXT
                );
                INSERT INTO AuditEvents_new (Id, ConferenceId, ActorId, Source, Action, TargetType, TargetId, RelatedId, OccurredAt, DetailsJson)
                    SELECT Id, ConferenceId, ActorId, Source, Action, TargetType, TargetId, RelatedId, OccurredAt, DetailsJson FROM AuditEvents;
                DROP TABLE AuditEvents;
                ALTER TABLE AuditEvents_new RENAME TO AuditEvents;
                CREATE INDEX IX_AuditEvents_ActorId ON AuditEvents(ActorId);
                CREATE INDEX IX_AuditEvents_ConferenceId_Id ON AuditEvents(ConferenceId, Id);
                CREATE INDEX IX_AuditEvents_ConferenceId_TargetType_TargetId_Id ON AuditEvents(ConferenceId, TargetType, TargetId, Id);
                """);
        }
    }
}
