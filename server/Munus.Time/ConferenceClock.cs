using Microsoft.EntityFrameworkCore;
using Munus.Persistence;

namespace Munus.Time;

public static class ConferenceClock
{
    internal static IOrderedQueryable<TimeAnchor> Anchors(PlatformDb db, Guid workspaceId) =>
        db.TimeAnchors.AsNoTracking().Where(a => a.ConferenceId == workspaceId).OrderByDescending(a => a.Version);

    // Called inside the business write transaction with the same instant as its real timestamp.
    public static async Task<long?> CaptureAsync(PlatformDb db, Guid workspaceId, long realAtMs, CancellationToken ct)
    {
        var anchor = await Anchors(db, workspaceId).FirstOrDefaultAsync(ct);
        return anchor is null ? null : Project(anchor, realAtMs);
    }

    internal static long Project(TimeAnchor anchor, long now)
    {
        var elapsed = Math.Max(0, now - anchor.RealAtMs);
        var advance = Math.Truncate(elapsed * anchor.Rate);
        var remaining = SimulationDate.LimitMs - anchor.SimulationAtMs;
        return advance >= remaining ? SimulationDate.LimitMs : anchor.SimulationAtMs + (long)advance;
    }
}
