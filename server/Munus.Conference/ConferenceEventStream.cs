using System.Security.Claims;
using System.Text.Json;
using System.Threading.Channels;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.EntityFrameworkCore;
using Munus.Authorization;
using Munus.Persistence;

namespace Munus.Conference;

internal static class ConferenceEventStream
{
    private sealed record InboxState(int Delivered, int Revoked, int Unread, int DirectDelivered, Guid? LatestDirectId, int TimelineVersion, int RoundVersion);
    private sealed record Sample(InboxState State, long? NextDelivery);
    private const int HeartbeatMs = 20_000;

    public static async Task StreamAsync(Guid workspaceId, HttpContext http, PlatformDb db,
        TimeProvider clock, WorkspaceChanges changes, CancellationToken ct)
    {
        var actor = http.ActorId();
        var session = http.User.FindFirstValue(Session.ClaimType);
        var wake = Channel.CreateBounded<bool>(1);
        using var subscription = changes.Listen(workspaceId, wake.Writer);
        http.Response.ContentType = "text/event-stream";
        http.Response.Headers.CacheControl = "no-store";
        http.Response.Headers["X-Accel-Buffering"] = "no";
        http.Features.Get<IHttpResponseBodyFeature>()?.DisableBuffering();
        InboxState? previous = null;
        long heartbeatAt = 0;
        try
        {
            while (!ct.IsCancellationRequested)
            {
                var now = clock.GetUtcNow().ToUnixTimeMilliseconds();
                var sample = await ReadAsync(workspaceId, actor, session, now, db, ct);
                if (sample == null) break;
                if (sample.State != previous || now >= heartbeatAt)
                {
                    var frame = sample.State != previous
                        ? "data: " + JsonSerializer.Serialize(sample.State, JsonSerializerOptions.Web) + "\n\n"
                        : ": heartbeat\n\n";
                    await http.Response.WriteAsync(frame, ct);
                    await http.Response.Body.FlushAsync(ct);
                    previous = sample.State;
                    heartbeatAt = now + HeartbeatMs;
                }
                var deadline = Math.Min(heartbeatAt, sample.NextDelivery ?? long.MaxValue);
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
                timeout.CancelAfter((int)Math.Clamp(deadline - clock.GetUtcNow().ToUnixTimeMilliseconds(), 1, HeartbeatMs));
                try { await wake.Reader.ReadAsync(timeout.Token); }
                catch (OperationCanceledException) when (!ct.IsCancellationRequested) { }
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
    }

    // One SQLite statement gives the authorization check, counters and next deadline the same snapshot.
    private static Task<Sample?> ReadAsync(Guid workspaceId, Guid actor, string? session, long now, PlatformDb db, CancellationToken ct)
    {
        var delivered = MessageEndpoints.DeliveredMessages(workspaceId, actor, now, db);
        var unread = delivered.Where(m => m.RevokedAt == null && m.SenderId != actor &&
            !db.Set<MessageRead>().Any(r => r.ConferenceId == workspaceId && r.UserId == actor && r.MessageId == m.Id));
        var recipients = db.MessageRecipients.Where(r => r.ConferenceId == workspaceId && r.UserId == actor);
        var direct = from m in unread join r in recipients on m.Id equals r.MessageId
                     orderby Math.Max(m.CreatedAt, r.ReadableAt) descending, m.Id descending select (Guid?)m.Id;
        var scheduled = from r in recipients join m in db.Messages.Where(m => m.ConferenceId == workspaceId) on r.MessageId equals m.Id
                        where r.ReadableAt > now && m.RevokedAt == null && m.SenderId != actor select (long?)r.ReadableAt;
        return db.Members.Where(m => m.WorkspaceId == workspaceId && m.UserId == actor &&
                db.Sessions.Any(s => s.TokenHash == session && s.UserId == actor && s.ExpiresAt > now / 1000))
            .Select(m => new Sample(new InboxState(delivered.Count(), delivered.Count(x => x.RevokedAt != null),
                unread.Count(), delivered.Count(x => !x.IsBroadcast && x.SenderId != actor), direct.FirstOrDefault(),
                db.TimeAnchors.Where(a => a.ConferenceId == workspaceId).Max(a => (int?)a.Version) ?? 0,
                db.Rounds.Count(r => r.ConferenceId == workspaceId) +
                (db.RoundSchedules.Where(s => s.ConferenceId == workspaceId).Select(s => (int?)s.Version).FirstOrDefault() ?? 0)), scheduled.Min()))
            .SingleOrDefaultAsync(ct);
    }
}
