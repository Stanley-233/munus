using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Munus.Persistence;

namespace Munus.Authorization;

public sealed class ConferenceAudit(PlatformDb db, TimeProvider clock, IHttpContextAccessor context)
{
    // The actor always comes from authentication. Source is a client-reported label only.
    public void Record(Guid conferenceId, string action, string targetType, Guid targetId,
        Guid? relatedId = null, object? details = null, Guid? joiningAccountId = null)
    {
        var http = context.HttpContext!;
        var source = http.Request.Path.StartsWithSegments("/api/v1/admin") ? "admin" :
            http.Request.Headers["X-Munus-Client"].ToString() switch
        {
            "agent" => "agent",
            "ui" => "ui",
            _ => "api"
        };
        db.AuditEvents.Add(new AuditEvent(0, conferenceId, joiningAccountId ?? http.ActorId(), source, action,
            targetType, targetId, relatedId, clock.GetUtcNow().ToUnixTimeMilliseconds(),
            details is null ? null : JsonSerializer.Serialize(details)));
    }
}
