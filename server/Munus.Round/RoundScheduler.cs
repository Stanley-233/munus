using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Munus.Authorization;
using Munus.Persistence;

namespace Munus.Round;

internal sealed class RoundScheduler(IServiceScopeFactory scopes, TimeProvider clock, WorkspaceChanges changes,
    ILogger<RoundScheduler> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(1), clock);
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                var db = scope.ServiceProvider.GetRequiredService<PlatformDb>();
                var now = clock.GetUtcNow().ToUnixTimeMilliseconds();
                var ids = await db.RoundSchedules.Where(s => s.DeadlineMs <= now).Select(s => s.ConferenceId).ToArrayAsync(stoppingToken);
                foreach (var id in ids) await AdvanceDueAsync(id, stoppingToken);
            }
            catch (Exception ex) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogError(ex, "Could not check scheduled rounds");
            }
        }
    }

    private async Task AdvanceDueAsync(Guid id, CancellationToken ct)
    {
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDb>();
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        var schedule = await db.RoundSchedules.FindAsync([id], ct);
        var now = clock.GetUtcNow().ToUnixTimeMilliseconds();
        if (schedule?.DeadlineMs is not long due || due > now) return;
        var previous = schedule.CurrentRoundId!.Value;
        await RoundRuntime.AdvanceAsync(db, schedule, now, ct);
        db.AuditEvents.Add(new AuditEvent(0, id, null, "system", "round.auto-advanced", "round", previous,
            schedule.CurrentRoundId, now, null));
        await db.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);
        changes.Wake(id);
    }
}
