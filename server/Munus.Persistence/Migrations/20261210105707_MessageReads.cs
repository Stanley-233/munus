using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Munus.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class MessageReads : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_MessageRecipients_ConferenceId_UserId",
                table: "MessageRecipients");

            migrationBuilder.CreateTable(
                name: "MessageRead",
                columns: table => new
                {
                    ConferenceId = table.Column<Guid>(type: "TEXT", nullable: false),
                    MessageId = table.Column<Guid>(type: "TEXT", nullable: false),
                    UserId = table.Column<Guid>(type: "TEXT", nullable: false),
                    ReadAt = table.Column<long>(type: "INTEGER", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_MessageRead", x => new { x.ConferenceId, x.MessageId, x.UserId });
                    table.ForeignKey(
                        name: "FK_MessageRead_Members_ConferenceId_UserId",
                        columns: x => new { x.ConferenceId, x.UserId },
                        principalTable: "Members",
                        principalColumns: new[] { "WorkspaceId", "UserId" },
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_MessageRead_Messages_ConferenceId_MessageId",
                        columns: x => new { x.ConferenceId, x.MessageId },
                        principalTable: "Messages",
                        principalColumns: new[] { "ConferenceId", "Id" },
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_MessageRecipients_ConferenceId_UserId_ReadableAt",
                table: "MessageRecipients",
                columns: new[] { "ConferenceId", "UserId", "ReadableAt" });

            migrationBuilder.CreateIndex(
                name: "IX_MessageRead_ConferenceId_UserId",
                table: "MessageRead",
                columns: new[] { "ConferenceId", "UserId" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "MessageRead");

            migrationBuilder.DropIndex(
                name: "IX_MessageRecipients_ConferenceId_UserId_ReadableAt",
                table: "MessageRecipients");

            migrationBuilder.CreateIndex(
                name: "IX_MessageRecipients_ConferenceId_UserId",
                table: "MessageRecipients",
                columns: new[] { "ConferenceId", "UserId" });
        }
    }
}
