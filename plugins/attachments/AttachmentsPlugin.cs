using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Munus.Authorization;
using Munus.Conference;
using Munus.Persistence;
using Munus.Plugin.Hosting;

namespace Munus.Attachments;

internal sealed class AttachmentArea(PlatformDb db) : IFileArea
{
    public string PluginId => "attachments";
    public IQueryable<FileReference> Index => db.Database.SqlQueryRaw<FileReference>(
        "SELECT Id, ConferenceId AS WorkspaceId, Size FROM ConferenceAttachments");
}

public sealed class AttachmentsPlugin : IServerPlugin
{
    // Describe the multipart fields parsed by Upload<T>.BindAsync to OpenAPI clients.
    private sealed record AttachmentForm(string Data, IFormFile[] Files);

    public void ConfigureServices(IServiceCollection services) => services.AddScoped<AttachmentArea>();

    public Task InitializeAsync(IServiceProvider scopedServices) =>
        scopedServices.GetRequiredService<PlatformDb>().Database.ExecuteSqlRawAsync("""
            CREATE TABLE IF NOT EXISTS ConferenceAttachments (
                Id TEXT PRIMARY KEY NOT NULL,
                ConferenceId TEXT NOT NULL,
                MessageId TEXT,
                InstructionId TEXT,
                RevisionNumber INTEGER,
                Name TEXT NOT NULL,
                Size INTEGER NOT NULL,
                CHECK ((MessageId IS NOT NULL AND InstructionId IS NULL AND RevisionNumber IS NULL)
                    OR (MessageId IS NULL AND InstructionId IS NOT NULL AND RevisionNumber IS NOT NULL)),
                FOREIGN KEY (ConferenceId, MessageId) REFERENCES Messages(ConferenceId, Id) ON DELETE CASCADE,
                FOREIGN KEY (ConferenceId, InstructionId, RevisionNumber)
                    REFERENCES InstructionRevisions(ConferenceId, InstructionId, Number) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS IX_Attachments_Message ON ConferenceAttachments(ConferenceId, MessageId);
            CREATE INDEX IF NOT EXISTS IX_Attachments_Revision ON ConferenceAttachments(ConferenceId, InstructionId, RevisionNumber);
            """);

    public void MapEndpoints(RouteGroupBuilder pages, RouteGroupBuilder api, RouteGroupBuilder workspace)
    {
        workspace.WithTags("Attachments");
        workspace.MapPost("/messages", (Guid workspaceId, Upload<PublishMessageRequest> upload,
            HttpContext http, PlatformDb db, TimeProvider clock, ConferenceAudit audit, IPluginFiles<AttachmentArea> storage, CancellationToken ct) =>
            SaveAsync(workspaceId, db, storage, upload, data =>
                MessageEndpoints.PublishAsync(workspaceId, data, http, db, clock, audit, ct), ct))
            .Accepts<AttachmentForm>("multipart/form-data").Produces<ConferenceMessage>(201)
            .RequireWorkspacePermission(ConferenceEndpoints.Publish).WithMetadata(new WorkspaceChanges.NotifyAfterCommit());
        workspace.MapPost("/instructions", (Guid workspaceId, Upload<SubmitInstructionRequest> upload,
            HttpContext http, PlatformDb db, TimeProvider clock, ConferenceAudit audit, IPluginFiles<AttachmentArea> storage, CancellationToken ct) =>
            SaveAsync(workspaceId, db, storage, upload, data =>
                InstructionEndpoints.SubmitAsync(workspaceId, data with { HasAttachments = true }, http, db, clock, audit, ct), ct))
            .Accepts<AttachmentForm>("multipart/form-data").Produces<Instruction>(201);
        workspace.MapPost("/instructions/{id:guid}/revisions", (Guid workspaceId, Guid id, Upload<ResubmitInstructionRequest> upload,
            HttpContext http, PlatformDb db, TimeProvider clock, ConferenceAudit audit, IPluginFiles<AttachmentArea> storage, CancellationToken ct) =>
            SaveAsync(workspaceId, db, storage, upload, data =>
                InstructionEndpoints.ResubmitAsync(workspaceId, id, data with { HasAttachments = true }, http, db, clock, audit, ct), ct))
            .Accepts<AttachmentForm>("multipart/form-data").Produces<Instruction>();
        workspace.MapGet("/{kind}/{id:guid}", (Guid workspaceId, string kind, Guid id, HttpContext http,
            PlatformDb db, WorkspaceAccess access, TimeProvider clock, IPluginFiles<AttachmentArea> storage, CancellationToken ct) =>
            ReadAsync(workspaceId, kind, id, null, http, db, access, clock, storage, ct)).Produces<AttachmentInfo[]>();
        workspace.MapGet("/{kind}/{id:guid}/{fileId:guid}", ReadAsync).Produces(200, contentType: "application/octet-stream");
    }

    // The original endpoint and file metadata share the workspace write transaction.
    private static async Task<IResult> SaveAsync<T>(Guid workspaceId, PlatformDb db, IPluginFiles<AttachmentArea> storage, Upload<T> upload,
        Func<T, Task<IResult>> submit, CancellationToken ct) where T : class
    {
        if (upload.Data is null)
            return TypedResults.BadRequest(new { detail = "请检查提交内容。最多 5 个附件，支持 PDF、DOCX、XLSX、JPG、PNG，单个不超过 5 MB，合计不超过 10 MB。" });
        if (!await storage.HasRoomAsync(workspaceId, upload.Files.Sum(f => f.Bytes.Length), ct))
            return TypedResults.Conflict(new { detail = "本会消息与指令附件总量不能超过 256 MB。" });

        var result = await submit(upload.Data);
        if (result is IStatusCodeHttpResult { StatusCode: >= 400 }) return result;
        if (result is not IValueHttpResult { Value: ConferenceEntry entry })
            throw new InvalidOperationException("Expected a saved conference entry.");
        var message = entry as ConferenceMessage;
        var instruction = entry as Instruction;
        foreach (var file in upload.Files)
        {
            var id = await storage.WriteAsync(workspaceId, file, ct);
            await db.Database.ExecuteSqlAsync($"""
                INSERT INTO ConferenceAttachments (Id, ConferenceId, MessageId, InstructionId, RevisionNumber, Name, Size)
                VALUES ({id}, {workspaceId}, {message?.Id}, {instruction?.Id}, {instruction?.RevisionNumber}, {file.Name}, {file.Bytes.Length})
                """, ct);
        }
        return result;
    }

    private sealed record AttachmentInfo(Guid Id, string Name, long Size, int? RevisionNumber);

    private static async Task<IResult> ReadAsync(Guid workspaceId, string kind, Guid id, Guid? fileId,
        HttpContext http, PlatformDb db, WorkspaceAccess access, TimeProvider clock, IPluginFiles<AttachmentArea> storage, CancellationToken ct)
    {
        http.Response.Headers.CacheControl = "private, no-store";
        var actor = http.ActorId();
        var visible = kind switch
        {
            "messages" => await MessageEndpoints.VisibleMessages(workspaceId, actor, clock.GetUtcNow().ToUnixTimeMilliseconds(), db)
                .AnyAsync(m => m.Id == id, ct),
            "instructions" => await (await InstructionEndpoints.VisibleInstructionsAsync(workspaceId, actor, access, db, ct))
                .AnyAsync(i => i.Id == id, ct),
            _ => false
        };
        if (!visible) return TypedResults.NotFound();

        Guid? message = kind == "messages" ? id : null;
        Guid? instruction = kind == "instructions" ? id : null;
        var files = db.Database.SqlQuery<AttachmentInfo>($"""
            SELECT Id, Name, Size, RevisionNumber FROM ConferenceAttachments
            WHERE ConferenceId = {workspaceId} AND (MessageId = {message} OR InstructionId = {instruction})
            ORDER BY rowid
            """);
        if (fileId is null) return TypedResults.Ok(await files.ToArrayAsync(ct));
        var file = await files.SingleOrDefaultAsync(f => f.Id == fileId, ct);
        return file == null ? TypedResults.NotFound() : storage.Download(http, workspaceId, file.Id, file.Name);
    }
}
