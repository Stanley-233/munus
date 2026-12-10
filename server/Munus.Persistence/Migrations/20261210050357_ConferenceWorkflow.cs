using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Munus.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class ConferenceWorkflow : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "Representation",
                table: "Members",
                type: "TEXT",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "RoleName",
                table: "Members",
                type: "TEXT",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "AuditEvents",
                columns: table => new
                {
                    Id = table.Column<long>(type: "INTEGER", nullable: false)
                        .Annotation("Sqlite:Autoincrement", true),
                    ConferenceId = table.Column<Guid>(type: "TEXT", nullable: false),
                    ActorId = table.Column<Guid>(type: "TEXT", nullable: false),
                    Source = table.Column<string>(type: "TEXT", nullable: false),
                    Action = table.Column<string>(type: "TEXT", nullable: false),
                    TargetType = table.Column<string>(type: "TEXT", nullable: false),
                    TargetId = table.Column<Guid>(type: "TEXT", nullable: false),
                    RelatedId = table.Column<Guid>(type: "TEXT", nullable: true),
                    OccurredAt = table.Column<long>(type: "INTEGER", nullable: false),
                    DetailsJson = table.Column<string>(type: "TEXT", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_AuditEvents", x => x.Id);
                    table.ForeignKey(
                        name: "FK_AuditEvents_AspNetUsers_ActorId",
                        column: x => x.ActorId,
                        principalTable: "AspNetUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_AuditEvents_Workspaces_ConferenceId",
                        column: x => x.ConferenceId,
                        principalTable: "Workspaces",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "Rounds",
                columns: table => new
                {
                    ConferenceId = table.Column<Guid>(type: "TEXT", nullable: false),
                    Id = table.Column<Guid>(type: "TEXT", nullable: false),
                    Number = table.Column<int>(type: "INTEGER", nullable: false),
                    Name = table.Column<string>(type: "TEXT", nullable: false),
                    StartedAt = table.Column<long>(type: "INTEGER", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Rounds", x => new { x.ConferenceId, x.Id });
                    table.ForeignKey(
                        name: "FK_Rounds_Workspaces_ConferenceId",
                        column: x => x.ConferenceId,
                        principalTable: "Workspaces",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "Instructions",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "TEXT", nullable: false),
                    ConferenceId = table.Column<Guid>(type: "TEXT", nullable: false),
                    SubmitterId = table.Column<Guid>(type: "TEXT", nullable: false),
                    Status = table.Column<string>(type: "TEXT", nullable: false),
                    Version = table.Column<int>(type: "INTEGER", nullable: false),
                    RevisionNumber = table.Column<int>(type: "INTEGER", nullable: false),
                    RoundId = table.Column<Guid>(type: "TEXT", nullable: true),
                    CreatedAt = table.Column<long>(type: "INTEGER", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Instructions", x => new { x.ConferenceId, x.Id });
                    table.ForeignKey(
                        name: "FK_Instructions_Members_ConferenceId_SubmitterId",
                        columns: x => new { x.ConferenceId, x.SubmitterId },
                        principalTable: "Members",
                        principalColumns: new[] { "WorkspaceId", "UserId" },
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_Instructions_Rounds_ConferenceId_RoundId",
                        columns: x => new { x.ConferenceId, x.RoundId },
                        principalTable: "Rounds",
                        principalColumns: new[] { "ConferenceId", "Id" },
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_Instructions_Workspaces_ConferenceId",
                        column: x => x.ConferenceId,
                        principalTable: "Workspaces",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "Messages",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "TEXT", nullable: false),
                    ConferenceId = table.Column<Guid>(type: "TEXT", nullable: false),
                    SenderId = table.Column<Guid>(type: "TEXT", nullable: false),
                    Title = table.Column<string>(type: "TEXT", nullable: false),
                    Content = table.Column<string>(type: "TEXT", nullable: false),
                    IsBroadcast = table.Column<bool>(type: "INTEGER", nullable: false),
                    RevokedAt = table.Column<long>(type: "INTEGER", nullable: true),
                    RoundId = table.Column<Guid>(type: "TEXT", nullable: true),
                    CreatedAt = table.Column<long>(type: "INTEGER", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Messages", x => new { x.ConferenceId, x.Id });
                    table.ForeignKey(
                        name: "FK_Messages_Members_ConferenceId_SenderId",
                        columns: x => new { x.ConferenceId, x.SenderId },
                        principalTable: "Members",
                        principalColumns: new[] { "WorkspaceId", "UserId" },
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_Messages_Rounds_ConferenceId_RoundId",
                        columns: x => new { x.ConferenceId, x.RoundId },
                        principalTable: "Rounds",
                        principalColumns: new[] { "ConferenceId", "Id" },
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_Messages_Workspaces_ConferenceId",
                        column: x => x.ConferenceId,
                        principalTable: "Workspaces",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "InstructionRevisions",
                columns: table => new
                {
                    ConferenceId = table.Column<Guid>(type: "TEXT", nullable: false),
                    InstructionId = table.Column<Guid>(type: "TEXT", nullable: false),
                    Number = table.Column<int>(type: "INTEGER", nullable: false),
                    Title = table.Column<string>(type: "TEXT", nullable: false),
                    Content = table.Column<string>(type: "TEXT", nullable: false),
                    Type = table.Column<string>(type: "TEXT", nullable: true),
                    SubmittedAt = table.Column<long>(type: "INTEGER", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_InstructionRevisions", x => new { x.ConferenceId, x.InstructionId, x.Number });
                    table.ForeignKey(
                        name: "FK_InstructionRevisions_Instructions_ConferenceId_InstructionId",
                        columns: x => new { x.ConferenceId, x.InstructionId },
                        principalTable: "Instructions",
                        principalColumns: new[] { "ConferenceId", "Id" },
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "MessageRecipients",
                columns: table => new
                {
                    ConferenceId = table.Column<Guid>(type: "TEXT", nullable: false),
                    MessageId = table.Column<Guid>(type: "TEXT", nullable: false),
                    UserId = table.Column<Guid>(type: "TEXT", nullable: false),
                    ReadableAt = table.Column<long>(type: "INTEGER", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_MessageRecipients", x => new { x.ConferenceId, x.MessageId, x.UserId });
                    table.ForeignKey(
                        name: "FK_MessageRecipients_Members_ConferenceId_UserId",
                        columns: x => new { x.ConferenceId, x.UserId },
                        principalTable: "Members",
                        principalColumns: new[] { "WorkspaceId", "UserId" },
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_MessageRecipients_Messages_ConferenceId_MessageId",
                        columns: x => new { x.ConferenceId, x.MessageId },
                        principalTable: "Messages",
                        principalColumns: new[] { "ConferenceId", "Id" },
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "InstructionReviews",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "TEXT", nullable: false),
                    ConferenceId = table.Column<Guid>(type: "TEXT", nullable: false),
                    InstructionId = table.Column<Guid>(type: "TEXT", nullable: false),
                    RevisionNumber = table.Column<int>(type: "INTEGER", nullable: false),
                    Version = table.Column<int>(type: "INTEGER", nullable: false),
                    ReviewerId = table.Column<Guid>(type: "TEXT", nullable: false),
                    FromStatus = table.Column<string>(type: "TEXT", nullable: false),
                    ToStatus = table.Column<string>(type: "TEXT", nullable: false),
                    Feedback = table.Column<string>(type: "TEXT", nullable: true),
                    InternalNote = table.Column<string>(type: "TEXT", nullable: true),
                    IsInternalOnly = table.Column<bool>(type: "INTEGER", nullable: false),
                    CreatedAt = table.Column<long>(type: "INTEGER", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_InstructionReviews", x => x.Id);
                    table.ForeignKey(
                        name: "FK_InstructionReviews_InstructionRevisions_ConferenceId_InstructionId_RevisionNumber",
                        columns: x => new { x.ConferenceId, x.InstructionId, x.RevisionNumber },
                        principalTable: "InstructionRevisions",
                        principalColumns: new[] { "ConferenceId", "InstructionId", "Number" },
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_InstructionReviews_Members_ConferenceId_ReviewerId",
                        columns: x => new { x.ConferenceId, x.ReviewerId },
                        principalTable: "Members",
                        principalColumns: new[] { "WorkspaceId", "UserId" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_AuditEvents_ActorId",
                table: "AuditEvents",
                column: "ActorId");

            migrationBuilder.CreateIndex(
                name: "IX_AuditEvents_ConferenceId_Id",
                table: "AuditEvents",
                columns: new[] { "ConferenceId", "Id" });

            migrationBuilder.CreateIndex(
                name: "IX_AuditEvents_ConferenceId_TargetType_TargetId_Id",
                table: "AuditEvents",
                columns: new[] { "ConferenceId", "TargetType", "TargetId", "Id" });

            migrationBuilder.CreateIndex(
                name: "IX_InstructionReviews_ConferenceId_InstructionId_RevisionNumber",
                table: "InstructionReviews",
                columns: new[] { "ConferenceId", "InstructionId", "RevisionNumber" });

            migrationBuilder.CreateIndex(
                name: "IX_InstructionReviews_ConferenceId_InstructionId_Version",
                table: "InstructionReviews",
                columns: new[] { "ConferenceId", "InstructionId", "Version" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_InstructionReviews_ConferenceId_ReviewerId",
                table: "InstructionReviews",
                columns: new[] { "ConferenceId", "ReviewerId" });

            migrationBuilder.CreateIndex(
                name: "IX_Instructions_ConferenceId_RoundId",
                table: "Instructions",
                columns: new[] { "ConferenceId", "RoundId" });

            migrationBuilder.CreateIndex(
                name: "IX_Instructions_ConferenceId_Status_CreatedAt",
                table: "Instructions",
                columns: new[] { "ConferenceId", "Status", "CreatedAt" });

            migrationBuilder.CreateIndex(
                name: "IX_Instructions_ConferenceId_SubmitterId",
                table: "Instructions",
                columns: new[] { "ConferenceId", "SubmitterId" });

            migrationBuilder.CreateIndex(
                name: "IX_MessageRecipients_ConferenceId_UserId",
                table: "MessageRecipients",
                columns: new[] { "ConferenceId", "UserId" });

            migrationBuilder.CreateIndex(
                name: "IX_Messages_ConferenceId_RoundId",
                table: "Messages",
                columns: new[] { "ConferenceId", "RoundId" });

            migrationBuilder.CreateIndex(
                name: "IX_Messages_ConferenceId_SenderId",
                table: "Messages",
                columns: new[] { "ConferenceId", "SenderId" });

            migrationBuilder.CreateIndex(
                name: "IX_Rounds_ConferenceId_Number",
                table: "Rounds",
                columns: new[] { "ConferenceId", "Number" },
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "AuditEvents");

            migrationBuilder.DropTable(
                name: "InstructionReviews");

            migrationBuilder.DropTable(
                name: "MessageRecipients");

            migrationBuilder.DropTable(
                name: "InstructionRevisions");

            migrationBuilder.DropTable(
                name: "Messages");

            migrationBuilder.DropTable(
                name: "Instructions");

            migrationBuilder.DropTable(
                name: "Rounds");

            migrationBuilder.DropColumn(
                name: "Representation",
                table: "Members");

            migrationBuilder.DropColumn(
                name: "RoleName",
                table: "Members");
        }
    }
}
