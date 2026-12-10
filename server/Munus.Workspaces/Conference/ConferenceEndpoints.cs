using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Munus.Authorization;
using Munus.Persistence;
using Munus.Plugin.Abstractions;

namespace Munus.Workspaces;

public static class ConferenceEndpoints
{
    internal const string Review = "conference.instructions.review";
    internal const string ManageRounds = "conference.rounds.manage";
    internal const string Publish = "conference.messages.publish";
    internal const string ReadAudit = "conference.audit.read";

    public static void AddConferencePermissions(this IServiceCollection services)
    {
        services.AddSingleton(new PermissionDefinition(Review, "批改指令", "查看全会指令、回复代表并记录内部备注。"));
        services.AddSingleton(new PermissionDefinition(ManageRounds, "推进会期", "开始本场会议的下一会期。"));
        services.AddSingleton(new PermissionDefinition(Publish, "发布会议消息", "发布全会公告和定向消息，撤回自己发布的消息。"));
        services.AddSingleton(new PermissionDefinition(ReadAudit, "查看会议审计", "按账号或对象查询会议操作记录。"));
        services.AddSingleton(new PermissionBundle("conference.chair", "主席团", "处理会期、指令和消息。",
            "主席团", [Review, ManageRounds, Publish]));
    }

    public static void MapConferenceEndpoints(this RouteGroupBuilder workspace)
    {
        var rounds = workspace.MapGroup("/rounds").WithTags("Rounds");
        rounds.MapGet("", (Guid workspaceId, PlatformDb db, CancellationToken ct) =>
            db.Rounds.Where(x => x.ConferenceId == workspaceId).OrderBy(x => x.Number).ToArrayAsync(ct));
        rounds.MapPost("", AdvanceAsync).RequireWorkspacePermission(ManageRounds);
        workspace.MapInstructionEndpoints();
        workspace.MapMessageEndpoints();
        workspace.MapGet("/audit", ListAuditAsync).RequireWorkspacePermission(ReadAudit).WithTags("Audit");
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

    private static async Task<IResult> ListAuditAsync(Guid workspaceId, Guid? actorId, string? targetType,
        Guid? targetId, long? beforeId, int? limit, PlatformDb db, CancellationToken ct)
    {
        if (limit is < 1 or > 200) return TypedResults.BadRequest("Limit must be 1–200.");
        var query = db.AuditEvents.Where(x => x.ConferenceId == workspaceId);
        if (actorId.HasValue) query = query.Where(x => x.ActorId == actorId);
        if (targetType != null) query = query.Where(x => x.TargetType == targetType);
        if (targetId.HasValue) query = query.Where(x => x.TargetId == targetId);
        if (beforeId.HasValue) query = query.Where(x => x.Id < beforeId);
        return TypedResults.Ok(await query.OrderByDescending(x => x.Id).Take(limit ?? 100).ToArrayAsync(ct));
    }

    internal static async Task<bool> RoundExistsAsync(PlatformDb db, Guid conferenceId, Guid? roundId, CancellationToken ct) =>
        roundId == null || await db.Rounds.AnyAsync(x => x.ConferenceId == conferenceId && x.Id == roundId, ct);
}

public sealed record AdvanceRoundRequest(Guid? PreviousRoundId, string? Name);
