using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Munus.Authorization;
using Munus.Persistence;
using Munus.Plugin.Abstractions;

namespace Munus.Round;

public static class RoundModule
{
    public const string Manage = "conference.rounds.manage";

    public static void AddConferenceRounds(this IServiceCollection services)
    {
        services.AddSingleton(new PermissionDefinition(Manage, "管理回合", "编排回合计划、推进会期并控制回合倒计时。"));
        services.AddHostedService<RoundScheduler>();
    }

    public static void MapRoundEndpoints(this RouteGroupBuilder workspace)
    {
        var routes = workspace.MapGroup("/rounds").WithTags("Rounds");
        routes.MapGet("", (Guid workspaceId, PlatformDb db, CancellationToken ct) =>
            db.Rounds.Where(r => r.ConferenceId == workspaceId).OrderBy(r => r.Number)
                .Select(r => new { r.ConferenceId, r.Id, r.Number, r.Name, r.CycleNumber, r.StartedAt, Step = RoundPlan.Snapshot(r.PlanStepJson) }).ToArrayAsync(ct));
        routes.MapGet("/state", StateAsync);
        routes.MapGet("/plan", PlanAsync).RequireWorkspacePermission(Manage);
        routes.MapPut("/plan", PublishAsync).RequireWorkspacePermission(Manage).WithMetadata(new WorkspaceChanges.NotifyAfterCommit());
        routes.MapPost("/control", ControlAsync).RequireWorkspacePermission(Manage).WithMetadata(new WorkspaceChanges.NotifyAfterCommit());
        routes.MapPost("", ManualAsync).RequireWorkspacePermission(Manage).WithMetadata(new WorkspaceChanges.NotifyAfterCommit());
    }

    private static async Task<IResult> StateAsync(Guid workspaceId, PlatformDb db, TimeProvider clock, CancellationToken ct)
    {
        var schedule = await db.RoundSchedules.Where(s => s.ConferenceId == workspaceId)
            .Select(s => new { s.Status, s.Version, s.CurrentRoundId, s.DeadlineMs, s.RemainingMs }).SingleOrDefaultAsync(ct);
        var status = schedule?.Status ?? "manual";
        var current = status == "manual"
            ? await RoundRuntime.Current(db, workspaceId).FirstOrDefaultAsync(ct)
            : schedule?.CurrentRoundId is Guid id ? await db.Rounds.FindAsync([workspaceId, id], ct) : null;
        return TypedResults.Ok(new { version = schedule?.Version ?? 0, status, current, step = status == "manual" ? null : RoundPlan.Snapshot(current?.PlanStepJson),
            deadlineMs = schedule?.DeadlineMs, remainingMs = schedule?.RemainingMs, serverNowMs = clock.GetUtcNow().ToUnixTimeMilliseconds() });
    }

    private static async Task<IResult> PlanAsync(Guid workspaceId, PlatformDb db, CancellationToken ct)
    {
        var schedule = await db.RoundSchedules.FindAsync([workspaceId], ct);
        var steps = schedule == null ? [] : RoundPlan.Steps(schedule);
        return TypedResults.Ok(new { version = schedule?.Version ?? 0, steps, loop = schedule == null ? null : RoundPlan.Loop(schedule),
            lockedCount = schedule == null ? 0 : RoundPlan.LockedCount(schedule, steps) });
    }

    private static async Task<IResult> PublishAsync(Guid workspaceId, PublishPlan input, PlatformDb db, ConferenceAudit audit, CancellationToken ct)
    {
        if (RoundPlan.Validate(input.Steps, input.Loop) is string error) return TypedResults.BadRequest(error);
        var schedule = await db.RoundSchedules.FindAsync([workspaceId], ct);
        if (input.ExpectedVersion != (schedule?.Version ?? 0)) return Stale();
        var steps = input.Steps.Select(s => s with { Name = s.Name.Trim(), Task = s.Task?.Trim() ?? "",
            TemplateIds = s.TemplateIds?.Distinct().Order().ToArray() ?? [] }).ToArray();
        var previous = schedule == null ? [] : RoundPlan.Steps(schedule);
        var locked = schedule == null ? 0 : RoundPlan.LockedCount(schedule, previous);
        if (locked > 0)
        {
            if (RoundPlan.Encode(steps.Take(locked)) != RoundPlan.Encode(previous.Take(locked)))
                return TypedResults.Conflict("只能编辑尚未开始的计划项。");
            if (input.Loop != RoundPlan.Loop(schedule!))
                return TypedResults.Conflict("执行期间不能更改循环范围和轮数。");
        }
        var ids = steps.Skip(locked).SelectMany(s => s.TemplateIds!).Distinct().ToArray();
        if (ids.Length > 0 && await db.Set<InstructionTemplate>().CountAsync(t => t.ConferenceId == workspaceId &&
                !t.Archived && ids.Contains(t.Id), ct) != ids.Length)
            return TypedResults.BadRequest("请选择本会已启用的指令模板。");
        if (schedule == null)
        {
            schedule = new RoundSchedule { ConferenceId = workspaceId, StepsJson = "[]" };
            db.RoundSchedules.Add(schedule);
        }
        schedule.StepsJson = RoundPlan.Encode(steps);
        schedule.LoopJson = input.Loop == null ? null : RoundPlan.Encode(input.Loop);
        if (locked == 0)
        {
            schedule.Position = -1;
            schedule.CycleNumber = 0;
            schedule.Status = steps.Length == 0 ? "manual" : "ready";
        }
        schedule.Version++;
        audit.Record(workspaceId, "round.plan-published", "conference", workspaceId, details: new { schedule.Version, count = steps.Length, input.Loop });
        await db.SaveChangesAsync(ct);
        return TypedResults.Ok(new { schedule.Version });
    }

    private static async Task<IResult> ManualAsync(Guid workspaceId, AdvanceRoundRequest request, PlatformDb db,
        TimeProvider clock, ConferenceAudit audit, CancellationToken ct)
    {
        if (await db.RoundSchedules.AnyAsync(s => s.ConferenceId == workspaceId && s.Status != "manual", ct))
            return TypedResults.Conflict("本会已发布回合计划，请使用计划推进。");
        var current = await RoundRuntime.Current(db, workspaceId).Select(r => (Guid?)r.Id).FirstOrDefaultAsync(ct);
        if (request.PreviousRoundId != current) return Stale();
        var name = request.Name?.Trim();
        if (name?.Length is 0 or > 100) return TypedResults.BadRequest("回合名称长度须为 1–100 字。");
        var round = await RoundRuntime.AppendAsync(db, workspaceId, clock.GetUtcNow().ToUnixTimeMilliseconds(), name, null, ct);
        audit.Record(workspaceId, "round.started", "round", round.Id, details: new { round.Number });
        await db.SaveChangesAsync(ct);
        return TypedResults.Json(round, statusCode: 201);
    }

    private static IResult Stale() => TypedResults.Conflict("回合已变更，请刷新后重试。");

    private static async Task<IResult> ControlAsync(Guid workspaceId, ControlRound input, PlatformDb db,
        ConferenceAudit audit, TimeProvider clock, CancellationToken ct)
    {
        var schedule = await db.RoundSchedules.FindAsync([workspaceId], ct);
        if (schedule == null || schedule.Version != input.ExpectedVersion) return Stale();
        var now = clock.GetUtcNow().ToUnixTimeMilliseconds();
        if (schedule.DeadlineMs <= now) return Stale();
        var prior = schedule.CurrentRoundId;
        switch (input.Action)
        {
            case "start" when schedule.Status == "ready":
            case "advance" when prior != null:
                await RoundRuntime.AdvanceAsync(db, schedule, now, ct);
                break;
            case "finish" when prior != null:
                RoundRuntime.Finish(schedule);
                break;
            case "exitLoop" when prior != null:
                if (!await db.Rounds.AnyAsync(r => r.ConferenceId == workspaceId && r.Id == prior && r.CycleNumber != null, ct))
                    return TypedResults.BadRequest("当前回合不在循环内。");
                await RoundRuntime.AdvanceAsync(db, schedule, now, ct, exitLoop: true);
                break;
            case "pause" when schedule.DeadlineMs is long deadline:
                schedule.RemainingMs = deadline - now;
                schedule.DeadlineMs = null;
                schedule.Status = "paused";
                schedule.Version++;
                break;
            case "resume" when schedule.Status == "paused":
                schedule.DeadlineMs = now + schedule.RemainingMs;
                schedule.RemainingMs = null;
                schedule.Status = "running";
                schedule.Version++;
                break;
            case "extend" when input.Seconds is > 0 && (schedule.DeadlineMs != null || schedule.RemainingMs != null):
                if (schedule.DeadlineMs != null) schedule.DeadlineMs += input.Seconds * 1000L;
                else schedule.RemainingMs += input.Seconds * 1000L;
                schedule.Version++;
                break;
            default:
                return TypedResults.BadRequest("当前状态不支持此回合操作。");
        }
        audit.Record(workspaceId, "round." + input.Action, "round", schedule.CurrentRoundId ?? prior ?? workspaceId,
            details: new { schedule.Version, input.Seconds });
        await db.SaveChangesAsync(ct);
        return TypedResults.Ok(new { schedule.Version, schedule.Status });
    }
}
