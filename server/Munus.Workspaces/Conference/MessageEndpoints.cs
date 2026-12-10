using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Munus.Authorization;
using Munus.Persistence;

namespace Munus.Workspaces;

internal static class MessageEndpoints
{
    public static void MapMessageEndpoints(this RouteGroupBuilder workspace)
    {
        var messages = workspace.MapGroup("/messages").WithTags("Messages");
        messages.MapGet("", ListAsync);
        messages.MapGet("/{id:guid}", GetAsync);
        messages.MapPost("", PublishAsync).RequireWorkspacePermission(ConferenceEndpoints.Publish);
        messages.MapDelete("/{id:guid}", RevokeAsync).RequireWorkspacePermission(ConferenceEndpoints.Publish);
    }

    private static IQueryable<ConferenceMessage> VisibleMessages(Guid workspaceId, Guid userId, long now, PlatformDb db) =>
        db.Messages.Where(x => x.ConferenceId == workspaceId && x.RevokedAt == null &&
            (x.IsBroadcast || x.SenderId == userId || db.MessageRecipients.Any(r =>
                r.ConferenceId == workspaceId && r.MessageId == x.Id && r.UserId == userId && r.ReadableAt <= now)));

    private static async Task<IResult> ListAsync(Guid workspaceId, Guid? roundId, HttpContext http,
        TimeProvider clock, PlatformDb db, CancellationToken ct)
    {
        var query = VisibleMessages(workspaceId, http.ActorId(), clock.GetUtcNow().ToUnixTimeMilliseconds(), db);
        if (roundId != null) query = query.Where(x => x.RoundId == roundId);
        return TypedResults.Ok(await query.OrderByDescending(x => x.CreatedAt).ThenBy(x => x.Id)
            .Select(x => new { x.Id, x.RoundId, x.Title, x.SenderId, x.CreatedAt, x.IsBroadcast }).ToArrayAsync(ct));
    }

    private static async Task<IResult> GetAsync(Guid workspaceId, Guid id, HttpContext http,
        TimeProvider clock, PlatformDb db, CancellationToken ct)
    {
        var actor = http.ActorId();
        var message = await VisibleMessages(workspaceId, actor, clock.GetUtcNow().ToUnixTimeMilliseconds(), db)
            .SingleOrDefaultAsync(x => x.Id == id, ct);
        if (message == null) return TypedResults.NotFound();
        var recipients = actor == message.SenderId
            ? await db.MessageRecipients.Where(x => x.ConferenceId == workspaceId && x.MessageId == id)
                .OrderBy(x => x.UserId).Select(x => new { x.UserId, x.ReadableAt }).ToArrayAsync(ct)
            : null;
        return TypedResults.Ok(new { message.Id, message.RoundId, message.Title, message.Content,
            message.SenderId, message.CreatedAt, message.IsBroadcast, recipients });
    }

    private static async Task<IResult> PublishAsync(Guid workspaceId, PublishMessageRequest request, HttpContext http,
        PlatformDb db, TimeProvider clock, ConferenceAudit audit, CancellationToken ct)
    {
        var recipients = request.Recipients ?? [];
        if (string.IsNullOrWhiteSpace(request.Title) || request.Title.Length > 250 ||
            string.IsNullOrWhiteSpace(request.Content) || request.Content.Length > 100_000)
            return TypedResults.BadRequest("Provide a title and content within their limits.");
        if (request.Audience is not ("conference" or "recipients") ||
            (request.Audience == "conference") != (recipients.Length == 0) || recipients.Length > 1000 ||
            recipients.Any(r => r == null || r.ReadableAt < 0))
            return TypedResults.BadRequest("Select conference, or specify 1–1000 recipients with valid delivery times.");
        if (!await ConferenceEndpoints.RoundExistsAsync(db, workspaceId, request.RoundId, ct))
            return TypedResults.BadRequest("Unknown round in this conference.");
        var ids = recipients.Select(x => x.UserId).Distinct().ToArray();
        if (ids.Length != recipients.Length || (ids.Length > 0 &&
            await db.Members.CountAsync(x => x.WorkspaceId == workspaceId && ids.Contains(x.UserId), ct) != ids.Length))
            return TypedResults.BadRequest("Select distinct members of this conference.");

        var now = clock.GetUtcNow().ToUnixTimeMilliseconds();
        var message = new ConferenceMessage { ConferenceId = workspaceId, RoundId = request.RoundId,
            CreatedAt = now, IsBroadcast = request.Audience == "conference", Title = request.Title.Trim(),
            Content = request.Content, SenderId = http.ActorId() };
        db.Messages.Add(message);
        db.MessageRecipients.AddRange(recipients.Select(r =>
            new MessageRecipient(workspaceId, message.Id, r.UserId, r.ReadableAt ?? now)));
        audit.Record(workspaceId, "message.published", "message", message.Id);
        await db.SaveChangesAsync(ct);
        return TypedResults.Created($"/api/v1/workspaces/{workspaceId}/messages/{message.Id}", message);
    }

    private static async Task<IResult> RevokeAsync(Guid workspaceId, Guid id, HttpContext http,
        PlatformDb db, TimeProvider clock, ConferenceAudit audit, CancellationToken ct)
    {
        var actor = http.ActorId();
        var message = await db.Messages.SingleOrDefaultAsync(x =>
            x.ConferenceId == workspaceId && x.Id == id && x.SenderId == actor, ct);
        if (message == null) return TypedResults.NotFound();
        if (!message.RevokedAt.HasValue)
        {
            message.RevokedAt = clock.GetUtcNow().ToUnixTimeMilliseconds();
            audit.Record(workspaceId, "message.revoked", "message", id);
            await db.SaveChangesAsync(ct);
        }
        return TypedResults.NoContent();
    }
}

public sealed record PublishMessageRequest(Guid? RoundId, string? Audience, string? Title, string? Content,
    RecipientRequest[]? Recipients);
public sealed record RecipientRequest(Guid UserId, long? ReadableAt);
