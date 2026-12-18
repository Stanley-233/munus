using System.Text;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Munus.Authorization;
using Munus.Persistence;

namespace Munus.Conference;

internal static class MessageTemplateEndpoints
{
    private const string Manage = WorkspaceAuthorization.ManageMessageTemplates;

    public static void MapMessageTemplateEndpoints(this RouteGroupBuilder workspace)
    {
        var templates = workspace.MapGroup("/message-templates").WithTags("Message templates");
        templates.MapGet("", ListAsync).Produces<MessageTemplate[]>();
        templates.MapPost("", (Guid workspaceId, SaveMessageTemplate request, PlatformDb db, ConferenceAudit audit, CancellationToken ct) =>
            SaveAsync(workspaceId, null, request, db, audit, ct)).RequireWorkspacePermission(Manage);
        templates.MapPut("/{id:guid}", (Guid workspaceId, Guid id, SaveMessageTemplate request, PlatformDb db, ConferenceAudit audit, CancellationToken ct) =>
            SaveAsync(workspaceId, id, request, db, audit, ct)).RequireWorkspacePermission(Manage);
        templates.MapDelete("/{id:guid}", ArchiveAsync).RequireWorkspacePermission(Manage);
    }

    private static async Task<IResult> ListAsync(Guid workspaceId, HttpContext http, WorkspaceAccess access, PlatformDb db, CancellationToken ct)
    {
        var member = await access.FindAsync(workspaceId, http.ActorId(), ct);
        if (member == null || !(await access.HasPermissionAsync(member, Manage, ct) ||
            await access.HasPermissionAsync(member, ConferenceEndpoints.Publish, ct))) return TypedResults.Forbid();
        return TypedResults.Ok(await db.Set<MessageTemplate>().Where(t => t.ConferenceId == workspaceId && !t.Archived)
            .OrderBy(t => t.Name).ToArrayAsync(ct));
    }

    private static async Task<IResult> SaveAsync(Guid workspaceId, Guid? id, SaveMessageTemplate request,
        PlatformDb db, ConferenceAudit audit, CancellationToken ct)
    {
        var name = request.Name?.Trim();
        if (string.IsNullOrEmpty(name) || name.Length > 60 ||
            string.IsNullOrWhiteSpace(request.Title) || request.Title.Length > MessageText.TitleLimit ||
            string.IsNullOrWhiteSpace(request.Content) || request.Content.Length > MessageText.ContentLimit)
            return TypedResults.BadRequest("请填写模板名称、标题和正文，分别最多 60、250 和 100000 个字符。");
        var templates = db.Set<MessageTemplate>();
        if (await templates.AnyAsync(t => t.ConferenceId == workspaceId && !t.Archived && t.Id != id && t.Name == name, ct))
            return TypedResults.Conflict("这个消息模板名称已被使用。");
        MessageTemplate template;
        if (id.HasValue)
        {
            var existing = await templates.FindAsync([workspaceId, id.Value], ct);
            if (existing == null) return TypedResults.NotFound();
            if (existing.Archived || existing.Version != request.ExpectedVersion)
                return TypedResults.Conflict("消息模板已更新或归档，请刷新后重试。");
            template = existing;
            template.Name = name;
            template.Title = request.Title.Trim();
            template.Content = request.Content;
            template.Version++;
        }
        else
        {
            template = new MessageTemplate { ConferenceId = workspaceId, Name = name,
                Title = request.Title.Trim(), Content = request.Content };
            templates.Add(template);
        }
        audit.Record(workspaceId, id.HasValue ? "message-template.updated" : "message-template.created",
            "message-template", template.Id, details: new { template.Name, template.Version });
        await db.SaveChangesAsync(ct);
        return TypedResults.Ok(template);
    }

    private static async Task<IResult> ArchiveAsync(Guid workspaceId, Guid id, PlatformDb db, ConferenceAudit audit, CancellationToken ct)
    {
        var template = await db.Set<MessageTemplate>().FindAsync([workspaceId, id], ct);
        if (template == null) return TypedResults.NotFound();
        if (!template.Archived)
        {
            template.Archived = true;
            audit.Record(workspaceId, "message-template.archived", "message-template", id, details: new { template.Name });
            await db.SaveChangesAsync(ct);
        }
        return TypedResults.Ok(template);
    }
}

internal static partial class MessageText
{
    internal const int TitleLimit = 250;
    internal const int ContentLimit = 100_000;

    // Keep in sync with messageTemplate.ts. Substitute once, never interpret a field's value as a pattern.
    [GeneratedRegex(@"\{\{|\}\}|\{([A-Za-z0-9_\u4e00-\u9fff.-]{1,64})\}")]
    private static partial Regex Token();

    internal static string? Render(string pattern, Dictionary<string, string?>? values, int limit, out string? error)
    {
        var result = new StringBuilder();
        var offset = 0;
        foreach (Match match in Token().Matches(pattern))
        {
            var key = match.Groups[1];
            string? value;
            if (!key.Success) value = match.Value[..1];
            else if (values == null || !values.TryGetValue(key.Value, out value) || value == null)
            {
                error = $"缺少消息模板字段 {match.Value}。";
                return null;
            }
            result.Append(pattern, offset, match.Index - offset);
            if (value.Length > limit - result.Length)
            {
                error = $"替换后的消息超出 {limit} 个字符。";
                return null;
            }
            result.Append(value);
            offset = match.Index + match.Length;
        }
        error = null;
        return result.Append(pattern, offset, pattern.Length - offset).ToString();
    }
}

public sealed record SaveMessageTemplate(string Name, string Title, string Content, int? ExpectedVersion = null);
