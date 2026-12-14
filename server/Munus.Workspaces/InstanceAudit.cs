using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Munus.Authorization;
using Munus.Persistence;
using Munus.Plugin.Abstractions;

namespace Munus.Workspaces;

public static class InstanceAudit
{
    private const string ConferenceAuditKey = "conference-audit";

    public static void AddInstanceAdministration(this IServiceCollection services)
    {
        services.AddSingleton<PluginCatalog>();
        services.AddSingleton(new PluginDefinition(ConferenceAuditKey, "跨会议审计",
            "在日志审计页查看各会议的操作人、时间、动作和对象。停用后保留历史记录，学团仍可查阅本会日志。"));
    }

    internal static void MapInstanceAudit(this RouteGroupBuilder admin)
    {
        admin.MapGet("/audit", InstanceAsync);
        admin.MapGet("/audit/conferences", ConferencesAsync).RequirePlugin(ConferenceAuditKey);
    }

    private static async Task<IResult> InstanceAsync(Guid? actorId, string? action, long? beforeId,
        int? limit, PlatformDb db, CancellationToken ct)
    {
        if (limit is < 1 or > 200) return TypedResults.BadRequest("每页 1–200 条。");
        var events = db.InstanceEvents.AsQueryable();
        if (actorId.HasValue) events = events.Where(e => e.ActorId == actorId);
        if (action != null) events = events.Where(e => e.Action == action);
        if (beforeId.HasValue) events = events.Where(e => e.Id < beforeId);
        var rows = await events.OrderByDescending(e => e.Id).Take(limit ?? 50)
            .Select(e => new { e.Id, e.OccurredAt, e.ActorId, e.Action, e.Target }).ToArrayAsync(ct);
        return TypedResults.Ok(rows);
    }

    private static async Task<IResult> ConferencesAsync(Guid? workspaceId, Guid? actorId, string? action,
        long? beforeId, int? limit, PlatformDb db, CancellationToken ct)
    {
        if (limit is < 1 or > 200) return TypedResults.BadRequest("每页 1–200 条。");
        var events = db.AuditEvents.AsQueryable();
        if (workspaceId.HasValue) events = events.Where(e => e.ConferenceId == workspaceId);
        if (actorId.HasValue) events = events.Where(e => e.ActorId == actorId);
        if (action != null) events = events.Where(e => e.Action == action);
        if (beforeId.HasValue) events = events.Where(e => e.Id < beforeId);
        // Only expose event metadata across workspaces, never the conference payload.
        var rows = await events.OrderByDescending(e => e.Id).Take(limit ?? 50)
            .Select(e => new { e.Id, e.OccurredAt, e.ActorId, e.Action, e.ConferenceId, e.Source, e.TargetType, e.TargetId })
            .ToArrayAsync(ct);
        return TypedResults.Ok(rows);
    }
}
