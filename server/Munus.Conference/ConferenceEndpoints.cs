using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Munus.Authorization;
using Munus.Persistence;
using Munus.Plugin.Abstractions;

namespace Munus.Conference;

public static class ConferenceEndpoints
{
    internal const string Review = "conference.instructions.review";
    internal const string ManageRounds = "conference.rounds.manage";
    internal const string Publish = "conference.messages.publish";
    internal const string ReadAudit = "conference.audit.read";

    public static void AddConferencePermissions(this IServiceCollection services)
    {
        services.AddSingleton(new PermissionDefinition(WorkspaceAuthorization.ManageInstructionIntake, "管理指令提交", "暂停或恢复本场会议的指令提交。"));
        services.AddSingleton(new PermissionDefinition(WorkspaceAuthorization.ManageInstructionTemplates, "管理指令模板", "发布、更新、归档指令模板及设置默认模板。"));
        services.AddSingleton(new PermissionDefinition(WorkspaceAuthorization.ManageMessageTemplates, "管理消息模板", "创建、改名或归档本会的消息标签。"));
        services.AddSingleton(new PermissionDefinition(Review, "批改指令", "查看全会指令、回复代表并记录内部备注。"));
        services.AddSingleton(new PermissionDefinition(ManageRounds, "推进会期", "开始本场会议的下一会期。"));
        services.AddSingleton(new PermissionDefinition(Publish, "发布会议消息", "发布公开消息和非对称消息，撤回自己发布的消息。"));
        services.AddSingleton(new PermissionDefinition(ReadAudit, "查看会议审计", "按操作用户、操作类型或对象查询会议日志。"));
        services.AddSingleton(new PermissionBundle("conference.chair", "主席团", "处理会期、指令和消息。",
            "主席团", [Review, WorkspaceAuthorization.ManageInstructionIntake, ManageRounds, Publish]));
    }

    public static void MapConferenceEndpoints(this RouteGroupBuilder workspace)
    {
        var rounds = workspace.MapGroup("/rounds").WithTags("Rounds");
        rounds.MapGet("", (Guid workspaceId, PlatformDb db, CancellationToken ct) =>
            db.Rounds.Where(x => x.ConferenceId == workspaceId).OrderBy(x => x.Number).ToArrayAsync(ct));
        rounds.MapPost("", AdvanceAsync).RequireWorkspacePermission(ManageRounds);
        workspace.MapDesignEndpoints();
        workspace.MapInstructionEndpoints();
        workspace.MapMessageEndpoints();
        workspace.MapGet("/events", ConferenceEventStream.StreamAsync).Produces(200, contentType: "text/event-stream");
        workspace.MapGet("/audit", ListAuditAsync).RequireWorkspacePermission(ReadAudit).WithTags("Audit");
        workspace.MapGet("/audit/filters", AuditFiltersAsync).RequireWorkspacePermission(ReadAudit).WithTags("Audit");
    }

    private static async Task<IResult> AdvanceAsync(Guid workspaceId, AdvanceRoundRequest request,
        PlatformDb db, ConferenceAudit audit, TimeProvider clock, CancellationToken ct)
    {
        var current = await db.Rounds.Where(x => x.ConferenceId == workspaceId)
            .OrderByDescending(x => x.Number).FirstOrDefaultAsync(ct);
        if (request.PreviousRoundId != current?.Id)
            return TypedResults.Conflict("The current round has changed.");
        var number = (current?.Number ?? 0) + 1;
        var name = request.Name?.Trim() ?? $"第 {number} 会期";
        if (name.Length is 0 or > 100) return TypedResults.BadRequest("Invalid round name.");
        var round = new ConferenceRound(workspaceId, Guid.NewGuid(), number, name, clock.GetUtcNow().ToUnixTimeMilliseconds());
        db.Rounds.Add(round);
        audit.Record(workspaceId, "round.started", "round", round.Id, details: new { number });
        await db.SaveChangesAsync(ct);
        return TypedResults.Json(round, statusCode: 201);
    }

    private static async Task<IResult> AuditFiltersAsync(Guid workspaceId, PlatformDb db, CancellationToken ct)
    {
        var events = db.AuditEvents.Where(x => x.ConferenceId == workspaceId);
        var actors = await (from id in events.Select(x => x.ActorId).Distinct()
                            join user in db.Users on id equals user.Id into accounts
                            from account in accounts.DefaultIfEmpty()
                            orderby account.UserName, id
                            select new { ActorId = id, ActorName = account.UserName }).ToArrayAsync(ct);
        var actions = await events.Select(x => x.Action).Distinct().OrderBy(action => action).ToArrayAsync(ct);
        return TypedResults.Ok(new { actors, actions });
    }

    private static async Task<IResult> ListAuditAsync(Guid workspaceId, Guid? actorId, string? action, string? targetType,
        Guid? targetId, long? beforeId, int? limit, PlatformDb db, CancellationToken ct)
    {
        if (limit is < 1 or > 200) return TypedResults.BadRequest("Limit must be 1–200.");
        var query = db.AuditEvents.Where(x => x.ConferenceId == workspaceId);
        if (actorId.HasValue) query = query.Where(x => x.ActorId == actorId);
        if (action != null) query = query.Where(x => x.Action == action);
        if (targetType != null) query = query.Where(x => x.TargetType == targetType);
        if (targetId.HasValue) query = query.Where(x => x.TargetId == targetId);
        if (beforeId.HasValue) query = query.Where(x => x.Id < beforeId);
        var entries = query.OrderByDescending(x => x.Id).Take(limit ?? 100)
            .Select(x => new
            {
                x.Id, x.ConferenceId, x.ActorId, ActorName = db.Users.Where(u => u.Id == x.ActorId).Select(u => u.UserName).FirstOrDefault(),
                x.Source, x.Action, x.TargetType, x.TargetId, x.RelatedId, x.OccurredAt, x.DetailsJson
            });
        return TypedResults.Ok(await entries.ToArrayAsync(ct));
    }

    internal static async Task<bool> RoundExistsAsync(PlatformDb db, Guid conferenceId, Guid? roundId, CancellationToken ct) =>
        roundId == null || await db.Rounds.AnyAsync(x => x.ConferenceId == conferenceId && x.Id == roundId, ct);
}

public sealed record AdvanceRoundRequest(Guid? PreviousRoundId, string? Name);
