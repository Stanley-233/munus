using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Munus.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class MeetingRegistration : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "SignupForm",
                columns: table => new
                {
                    WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                    PublicId = table.Column<Guid>(type: "TEXT", nullable: false),
                    Enabled = table.Column<bool>(type: "INTEGER", nullable: false),
                    Published = table.Column<bool>(type: "INTEGER", nullable: false),
                    Version = table.Column<int>(type: "INTEGER", nullable: false),
                    DefinitionJson = table.Column<string>(type: "TEXT", nullable: true),
                    ClosesAt = table.Column<long>(type: "INTEGER", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_SignupForm", x => x.WorkspaceId);
                    table.ForeignKey(
                        name: "FK_SignupForm_Workspaces_WorkspaceId",
                        column: x => x.WorkspaceId,
                        principalTable: "Workspaces",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "SignupEntry",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "TEXT", nullable: false),
                    WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                    Version = table.Column<int>(type: "INTEGER", nullable: false),
                    SubmittedAt = table.Column<long>(type: "INTEGER", nullable: false),
                    AnswersJson = table.Column<string>(type: "TEXT", nullable: false),
                    Decision = table.Column<string>(type: "TEXT", nullable: false),
                    AccountId = table.Column<Guid>(type: "TEXT", nullable: true),
                    InvitationId = table.Column<Guid>(type: "TEXT", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_SignupEntry", x => x.Id);
                    table.ForeignKey(
                        name: "FK_SignupEntry_AspNetUsers_AccountId",
                        column: x => x.AccountId,
                        principalTable: "AspNetUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_SignupEntry_Invitations_InvitationId",
                        column: x => x.InvitationId,
                        principalTable: "Invitations",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_SignupEntry_SignupForm_WorkspaceId",
                        column: x => x.WorkspaceId,
                        principalTable: "SignupForm",
                        principalColumn: "WorkspaceId",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "SignupFile",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "TEXT", nullable: false),
                    WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                    EntryId = table.Column<Guid>(type: "TEXT", nullable: true),
                    Name = table.Column<string>(type: "TEXT", nullable: false),
                    Bytes = table.Column<byte[]>(type: "BLOB", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_SignupFile", x => x.Id);
                    table.ForeignKey(
                        name: "FK_SignupFile_SignupEntry_EntryId",
                        column: x => x.EntryId,
                        principalTable: "SignupEntry",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_SignupFile_SignupForm_WorkspaceId",
                        column: x => x.WorkspaceId,
                        principalTable: "SignupForm",
                        principalColumn: "WorkspaceId",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_SignupEntry_AccountId",
                table: "SignupEntry",
                column: "AccountId");

            migrationBuilder.CreateIndex(
                name: "IX_SignupEntry_InvitationId",
                table: "SignupEntry",
                column: "InvitationId");

            migrationBuilder.CreateIndex(
                name: "IX_SignupEntry_WorkspaceId_SubmittedAt",
                table: "SignupEntry",
                columns: new[] { "WorkspaceId", "SubmittedAt" });

            migrationBuilder.CreateIndex(
                name: "IX_SignupFile_EntryId",
                table: "SignupFile",
                column: "EntryId");

            migrationBuilder.CreateIndex(
                name: "IX_SignupFile_WorkspaceId",
                table: "SignupFile",
                column: "WorkspaceId");

            migrationBuilder.CreateIndex(
                name: "IX_SignupForm_PublicId",
                table: "SignupForm",
                column: "PublicId",
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "SignupFile");

            migrationBuilder.DropTable(
                name: "SignupEntry");

            migrationBuilder.DropTable(
                name: "SignupForm");
        }
    }
}
