using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Munus.Authorization;
using Munus.Persistence;
using Munus.Plugin.Abstractions;

namespace Munus.Time;

public static class TimelineEndpoints
{
    public static void AddTimelinePermissions(this IServiceCollection services) =>
        services.AddSingleton(new PermissionDefinition(WorkspaceAuthorization.ManageTimeline, "管理时间轴", "设定会议模拟时间、调整流速和查看锚点历史。", GrantedToOwner: true));

    public static void MapTimelineEndpoints(this RouteGroupBuilder workspace)
    {
        var timeline = workspace.MapGroup("/timeline").WithTags("Timeline");
        timeline.MapGet("", ReadAsync);
        timeline.MapGet("/anchors", HistoryAsync).RequireWorkspacePermission(WorkspaceAuthorization.ManageTimeline);
        timeline.MapPost("/anchors", ChangeAsync).RequireWorkspacePermission(WorkspaceAuthorization.ManageTimeline)
            .WithMetadata(new WorkspaceChanges.NotifyAfterCommit());
    }

    private static async Task<TimelineState> ReadAsync(Guid workspaceId, PlatformDb db, TimeProvider clock, CancellationToken ct)
    {
        var anchor = await ConferenceClock.Anchors(db, workspaceId).FirstOrDefaultAsync(ct);
        return TimelineState.At(anchor, clock.GetUtcNow().ToUnixTimeMilliseconds());
    }

    private static async Task<IResult> HistoryAsync(Guid workspaceId, int? beforeVersion, int? limit, PlatformDb db, CancellationToken ct)
    {
        if (limit is < 1 or > 100 || beforeVersion is <= 0) return TypedResults.BadRequest("分页参数无效。");
        var size = limit ?? 20;
        var rows = await ConferenceClock.Anchors(db, workspaceId).Where(a => beforeVersion == null || a.Version < beforeVersion)
            .Take(size + 1).ToListAsync(ct);
        return TypedResults.Ok(new { items = rows.Take(size), nextBeforeVersion = rows.Count > size ? (int?)rows[size - 1].Version : null });
    }

    private static async Task<IResult> ChangeAsync(Guid workspaceId, TimelineChange change, PlatformDb db,
        TimeProvider clock, ConferenceAudit audit, CancellationToken ct)
    {
        var anchors = ConferenceClock.Anchors(db, workspaceId);
        var current = await anchors.FirstOrDefaultAsync(ct);
        var version = current?.Version ?? 0;
        if (change.ExpectedVersion != version) return TypedResults.Conflict("时间轴已更新，请查看最新时间后重试。");
        if (current is null && change.Action != "setTime") return TypedResults.BadRequest("请先设定起始时间。");
        if (change.Rate is double r && (!double.IsFinite(r) || r < 0)) return TypedResults.BadRequest("流速须为非负数。");
        if (change.Action != "setTime" && change.Time is not null) return TypedResults.BadRequest("仅设定时间时可传入日期。");
        if (change.Action is "pause" or "resume" && change.Rate != null) return TypedResults.BadRequest("暂停或恢复时无需指定流速。");

        var now = clock.GetUtcNow().ToUnixTimeMilliseconds();
        long simulation = current is null ? 0 : ConferenceClock.Project(current, now);
        double rate = current?.Rate ?? 1;
        switch (change.Action)
        {
            case "setTime":
                if (change.Time is null || !change.Time.TryGetMilliseconds(out simulation))
                    return TypedResults.BadRequest("模拟日期无效，请检查纪元、年月日和时间。");
                rate = change.Rate ?? rate;
                break;
            case "setRate":
                if (change.Rate is null) return TypedResults.BadRequest("请输入时间流速。");
                rate = change.Rate.Value;
                break;
            case "pause":
                rate = 0;
                break;
            case "resume":
                if (rate == 0)
                    rate = await anchors.Where(a => a.Rate > 0).Select(a => (double?)a.Rate).FirstOrDefaultAsync(ct) ?? 1;
                break;
            default:
                return TypedResults.BadRequest("未知的时间轴操作。");
        }

        if (change.Action != "setTime" && rate == current?.Rate) return TypedResults.Ok(TimelineState.At(current, now));
        var action = change.Action == "setRate" && rate == 0 ? "pause" : change.Action;
        var anchor = new TimeAnchor(workspaceId, version + 1, now, simulation, rate, action);
        db.TimeAnchors.Add(anchor);
        audit.Record(workspaceId, "timeline." + action, "timeline", workspaceId,
            details: new { anchor.Version, anchor.SimulationAtMs, anchor.Rate });
        await db.SaveChangesAsync(ct);
        return TypedResults.Ok(TimelineState.At(anchor, now));
    }
}

public sealed record TimelineChange([property: JsonRequired] int ExpectedVersion, string Action, SimulationDate? Time, double? Rate);

public sealed record TimelineState(int Version, long ServerNowMs, TimeAnchor? Anchor, SimulationDate? SimulationTime)
{
    internal static TimelineState At(TimeAnchor? anchor, long now) => new(anchor?.Version ?? 0, now, anchor,
        anchor is null ? null : SimulationDate.FromMilliseconds(ConferenceClock.Project(anchor, now)));
}
