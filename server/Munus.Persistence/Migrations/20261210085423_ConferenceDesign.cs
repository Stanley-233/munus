using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Munus.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class ConferenceDesign : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "FieldValuesJson",
                table: "InstructionRevisions",
                type: "TEXT",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "TemplateId",
                table: "InstructionRevisions",
                type: "TEXT",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "TemplateVersion",
                table: "InstructionRevisions",
                type: "INTEGER",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "InstructionTemplate",
                columns: table => new
                {
                    ConferenceId = table.Column<Guid>(type: "TEXT", nullable: false),
                    Id = table.Column<Guid>(type: "TEXT", nullable: false),
                    Version = table.Column<int>(type: "INTEGER", nullable: false),
                    IsDefault = table.Column<bool>(type: "INTEGER", nullable: false),
                    Archived = table.Column<bool>(type: "INTEGER", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_InstructionTemplate", x => new { x.ConferenceId, x.Id });
                    table.ForeignKey(
                        name: "FK_InstructionTemplate_Workspaces_ConferenceId",
                        column: x => x.ConferenceId,
                        principalTable: "Workspaces",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "MessageTag",
                columns: table => new
                {
                    ConferenceId = table.Column<Guid>(type: "TEXT", nullable: false),
                    Id = table.Column<Guid>(type: "TEXT", nullable: false),
                    Name = table.Column<string>(type: "TEXT", nullable: false, collation: "NOCASE"),
                    Archived = table.Column<bool>(type: "INTEGER", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_MessageTag", x => new { x.ConferenceId, x.Id });
                    table.ForeignKey(
                        name: "FK_MessageTag_Workspaces_ConferenceId",
                        column: x => x.ConferenceId,
                        principalTable: "Workspaces",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "TemplateVersion",
                columns: table => new
                {
                    ConferenceId = table.Column<Guid>(type: "TEXT", nullable: false),
                    TemplateId = table.Column<Guid>(type: "TEXT", nullable: false),
                    Version = table.Column<int>(type: "INTEGER", nullable: false),
                    Name = table.Column<string>(type: "TEXT", nullable: false),
                    DefinitionJson = table.Column<string>(type: "TEXT", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_TemplateVersion", x => new { x.ConferenceId, x.TemplateId, x.Version });
                    table.ForeignKey(
                        name: "FK_TemplateVersion_InstructionTemplate_ConferenceId_TemplateId",
                        columns: x => new { x.ConferenceId, x.TemplateId },
                        principalTable: "InstructionTemplate",
                        principalColumns: new[] { "ConferenceId", "Id" },
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "MessageTagLink",
                columns: table => new
                {
                    ConferenceId = table.Column<Guid>(type: "TEXT", nullable: false),
                    MessageId = table.Column<Guid>(type: "TEXT", nullable: false),
                    TagId = table.Column<Guid>(type: "TEXT", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_MessageTagLink", x => new { x.ConferenceId, x.MessageId, x.TagId });
                    table.ForeignKey(
                        name: "FK_MessageTagLink_MessageTag_ConferenceId_TagId",
                        columns: x => new { x.ConferenceId, x.TagId },
                        principalTable: "MessageTag",
                        principalColumns: new[] { "ConferenceId", "Id" },
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_MessageTagLink_Messages_ConferenceId_MessageId",
                        columns: x => new { x.ConferenceId, x.MessageId },
                        principalTable: "Messages",
                        principalColumns: new[] { "ConferenceId", "Id" },
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_InstructionRevisions_ConferenceId_TemplateId_TemplateVersion",
                table: "InstructionRevisions",
                columns: new[] { "ConferenceId", "TemplateId", "TemplateVersion" });

            migrationBuilder.CreateIndex(
                name: "IX_InstructionTemplate_ConferenceId",
                table: "InstructionTemplate",
                column: "ConferenceId",
                unique: true,
                filter: "\"IsDefault\" = 1");

            migrationBuilder.CreateIndex(
                name: "IX_MessageTag_ConferenceId_Name",
                table: "MessageTag",
                columns: new[] { "ConferenceId", "Name" },
                unique: true,
                filter: "\"Archived\" = 0");

            migrationBuilder.CreateIndex(
                name: "IX_MessageTagLink_ConferenceId_TagId",
                table: "MessageTagLink",
                columns: new[] { "ConferenceId", "TagId" });

            migrationBuilder.AddForeignKey(
                name: "FK_InstructionRevisions_TemplateVersion_ConferenceId_TemplateId_TemplateVersion",
                table: "InstructionRevisions",
                columns: new[] { "ConferenceId", "TemplateId", "TemplateVersion" },
                principalTable: "TemplateVersion",
                principalColumns: new[] { "ConferenceId", "TemplateId", "Version" },
                onDelete: ReferentialAction.Restrict);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_InstructionRevisions_TemplateVersion_ConferenceId_TemplateId_TemplateVersion",
                table: "InstructionRevisions");

            migrationBuilder.DropTable(
                name: "MessageTagLink");

            migrationBuilder.DropTable(
                name: "TemplateVersion");

            migrationBuilder.DropTable(
                name: "MessageTag");

            migrationBuilder.DropTable(
                name: "InstructionTemplate");

            migrationBuilder.DropIndex(
                name: "IX_InstructionRevisions_ConferenceId_TemplateId_TemplateVersion",
                table: "InstructionRevisions");

            migrationBuilder.DropColumn(
                name: "FieldValuesJson",
                table: "InstructionRevisions");

            migrationBuilder.DropColumn(
                name: "TemplateId",
                table: "InstructionRevisions");

            migrationBuilder.DropColumn(
                name: "TemplateVersion",
                table: "InstructionRevisions");
        }
    }
}
