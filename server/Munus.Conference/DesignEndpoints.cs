using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Munus.Authorization;
using Munus.Persistence;

namespace Munus.Conference;

internal static class DesignEndpoints
{
    public static void MapDesignEndpoints(this RouteGroupBuilder workspace)
    {
        var templates = workspace.MapGroup("/instruction-templates").WithTags("Instruction templates");
        const string manage = WorkspaceAuthorization.ManageInstructionTemplates;
        templates.MapGet("", ListTemplatesAsync);
        templates.MapGet("/{id:guid}", GetTemplateAsync);
        templates.MapPost("", (Guid workspaceId, PublishTemplate request, PlatformDb db, ConferenceAudit audit, CancellationToken ct) =>
            PublishAsync(workspaceId, null, request, db, audit, ct)).RequireWorkspacePermission(manage);
        templates.MapPut("/{id:guid}", (Guid workspaceId, Guid id, PublishTemplate request, PlatformDb db, ConferenceAudit audit, CancellationToken ct) =>
            PublishAsync(workspaceId, id, request, db, audit, ct)).RequireWorkspacePermission(manage);
        templates.MapPut("/default", SetDefaultAsync).RequireWorkspacePermission(manage);
        templates.MapDelete("/{id:guid}", ArchiveAsync).RequireWorkspacePermission(manage);

        var tags = workspace.MapGroup("/message-tags").WithTags("Message tags");
        const string tagPermission = WorkspaceAuthorization.ManageMessageTemplates;
        tags.MapGet("", (Guid workspaceId, bool? includeArchived, PlatformDb db, CancellationToken ct) =>
            db.Set<MessageTag>().Where(t => t.ConferenceId == workspaceId && (includeArchived == true || !t.Archived))
                .OrderBy(t => t.Archived).ThenBy(t => t.Name).ToArrayAsync(ct));
        tags.MapPost("", (Guid workspaceId, TagName request, PlatformDb db, ConferenceAudit audit, CancellationToken ct) =>
            WriteTagAsync(workspaceId, null, request, db, audit, ct)).RequireWorkspacePermission(tagPermission);
        tags.MapPatch("/{id:guid}", (Guid workspaceId, Guid id, TagName request, PlatformDb db, ConferenceAudit audit, CancellationToken ct) =>
            WriteTagAsync(workspaceId, id, request, db, audit, ct)).RequireWorkspacePermission(tagPermission);
        tags.MapDelete("/{id:guid}", (Guid workspaceId, Guid id, PlatformDb db, ConferenceAudit audit, CancellationToken ct) =>
            WriteTagAsync(workspaceId, id, null, db, audit, ct)).RequireWorkspacePermission(tagPermission);
    }

    private static Task<TemplateListItem[]> ListTemplatesAsync(Guid workspaceId, PlatformDb db, CancellationToken ct) =>
        (from t in db.Set<InstructionTemplate>() join v in db.Set<TemplateVersion>()
            on new { t.ConferenceId, TemplateId = t.Id, t.Version } equals new { v.ConferenceId, v.TemplateId, v.Version }
         where t.ConferenceId == workspaceId && !t.Archived orderby t.IsDefault descending, v.Name, t.Id
         select new TemplateListItem(t.Id, t.Version, v.Name, t.IsDefault)).ToArrayAsync(ct);

    private static async Task<IResult> GetTemplateAsync(Guid workspaceId, Guid id, int? version, PlatformDb db, CancellationToken ct)
    {
        var t = await db.Set<InstructionTemplate>().FindAsync([workspaceId, id], ct);
        if (t == null) return TypedResults.NotFound();
        var v = await db.Set<TemplateVersion>().FindAsync([workspaceId, id, version ?? t.Version], ct);
        return v == null ? TypedResults.NotFound() : TypedResults.Ok(new { t.Id, v.Version, t.IsDefault, t.Archived, definition = TemplateDefinition.Read(v) });
    }

    private static async Task<IResult> PublishAsync(Guid workspaceId, Guid? id, PublishTemplate request,
        PlatformDb db, ConferenceAudit audit, CancellationToken ct)
    {
        if (id == null && request.ExpectedVersion.HasValue) return TypedResults.BadRequest("更新模板时请指定模板 ID。");
        if (request.Definition == null) return TypedResults.BadRequest("缺少模板。");
        if (request.Definition.Validate() is string error) return TypedResults.BadRequest(error);
        InstructionTemplate t;
        if (id.HasValue)
        {
            var existing = await db.Set<InstructionTemplate>().FindAsync([workspaceId, id.Value], ct);
            if (existing == null) return TypedResults.NotFound();
            if (existing.Archived || existing.Version != request.ExpectedVersion) return TypedResults.Conflict("模板已更新或归档，请重新读取。");
            t = existing;
        }
        else
        {
            t = new InstructionTemplate { ConferenceId = workspaceId, IsDefault = !await db.Set<InstructionTemplate>()
                .AnyAsync(x => x.ConferenceId == workspaceId && !x.Archived, ct) };
            db.Add(t);
        }
        t.Version++;
        db.Add(new TemplateVersion(workspaceId, t.Id, t.Version, request.Definition.Name.Trim(),
            JsonSerializer.Serialize(request.Definition, TemplateDefinition.Json)));
        audit.Record(workspaceId, "instruction-template.published", "instruction-template", t.Id, details: new { t.Version });
        await db.SaveChangesAsync(ct);
        return TypedResults.Ok(new { t.Id, t.Version, t.IsDefault });
    }

    private static async Task<IResult> SetDefaultAsync(Guid workspaceId, DefaultTemplate request, PlatformDb db, ConferenceAudit audit, CancellationToken ct)
    {
        var t = await db.Set<InstructionTemplate>().FindAsync([workspaceId, request.Id], ct);
        if (t == null || t.Archived) return TypedResults.NotFound();
        if (!t.IsDefault)
        {
            await db.Set<InstructionTemplate>().Where(x => x.ConferenceId == workspaceId && x.IsDefault)
                .ExecuteUpdateAsync(s => s.SetProperty(x => x.IsDefault, false), ct);
            t.IsDefault = true;
            audit.Record(workspaceId, "instruction-template.default", "instruction-template", t.Id);
            await db.SaveChangesAsync(ct);
        }
        return TypedResults.Ok(new { t.Id, t.IsDefault });
    }

    private static async Task<IResult> ArchiveAsync(Guid workspaceId, Guid id, PlatformDb db, ConferenceAudit audit, CancellationToken ct)
    {
        var t = await db.Set<InstructionTemplate>().FindAsync([workspaceId, id], ct);
        if (t == null) return TypedResults.NotFound();
        if (!t.Archived)
        {
            var wasDefault = t.IsDefault;
            t.Archived = true;
            t.IsDefault = false;
            audit.Record(workspaceId, "instruction-template.archived", "instruction-template", id);
            await db.SaveChangesAsync(ct);
            if (wasDefault && await db.Set<InstructionTemplate>().Where(x => x.ConferenceId == workspaceId && !x.Archived)
                .OrderBy(x => x.Id).FirstOrDefaultAsync(ct) is { } next)
                await SetDefaultAsync(workspaceId, new DefaultTemplate(next.Id), db, audit, ct);
        }
        return TypedResults.Ok(new { t.Id, t.Archived });
    }

    private static async Task<IResult> WriteTagAsync(Guid workspaceId, Guid? id, TagName? request,
        PlatformDb db, ConferenceAudit audit, CancellationToken ct)
    {
        var name = request?.Name?.Trim();
        if (request != null && (string.IsNullOrEmpty(name) || name.Length > 60)) return TypedResults.BadRequest("标签名称需为 1–60 字符。");
        if (request != null && await db.Set<MessageTag>().AnyAsync(t => t.ConferenceId == workspaceId &&
            !t.Archived && t.Id != id && t.Name == name, ct)) return TypedResults.Conflict("这个标签名称已被使用。");
        MessageTag tag;
        if (id.HasValue)
        {
            var existing = await db.Set<MessageTag>().FindAsync([workspaceId, id.Value], ct);
            if (existing == null) return TypedResults.NotFound();
            if (existing.Archived) return request == null ? TypedResults.Ok(existing) : TypedResults.Conflict("标签已归档。");
            tag = existing;
            if (request == null) tag.Archived = true;
            else tag.Name = name!;
        }
        else
        {
            tag = new MessageTag { ConferenceId = workspaceId, Name = name! };
            db.Add(tag);
        }
        var action = request == null ? "archived" : id == null ? "created" : "renamed";
        audit.Record(workspaceId, "message-tag." + action, "message-tag", tag.Id, details: new { tag.Name });
        await db.SaveChangesAsync(ct);
        return TypedResults.Ok(tag);
    }
}

public sealed record TemplateListItem(Guid Id, int Version, string Name, bool IsDefault);
public sealed record PublishTemplate(TemplateDefinition? Definition, int? ExpectedVersion);
public sealed record DefaultTemplate(Guid Id);
public sealed record TagName(string? Name);
