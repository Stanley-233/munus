using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Munus.Authorization;
using Munus.Persistence;
using Munus.Time;

namespace Munus.Conference;

public static class MessageEndpoints
{
    public static void MapMessageEndpoints(this RouteGroupBuilder workspace)
    {
        var messages = workspace.MapGroup("/messages").WithTags("Messages");
        messages.MapGet("", ListAsync);
        messages.MapGet("/senders", ListSendersAsync);
        messages.MapGet("/recipients", (Guid workspaceId, PlatformDb db, CancellationToken ct) =>
            (from m in db.Members join u in db.Users on m.UserId equals u.Id
             where m.WorkspaceId == workspaceId orderby u.UserName
             select new { m.UserId, Name = m.Representation == null ? u.UserName : m.Representation + " · " + u.UserName })
            .ToArrayAsync(ct)).RequireWorkspacePermission(ConferenceEndpoints.Publish);
        messages.MapGet("/{id:guid}", GetAsync);
        messages.MapPut("/{id:guid}/read", MarkReadAsync).WithMetadata(new WorkspaceChanges.NotifyAfterCommit());
        messages.MapPost("", PublishAsync).RequireWorkspacePermission(ConferenceEndpoints.Publish).WithMetadata(new WorkspaceChanges.NotifyAfterCommit());
        messages.MapDelete("/{id:guid}", RevokeAsync).RequireWorkspacePermission(ConferenceEndpoints.Publish).WithMetadata(new WorkspaceChanges.NotifyAfterCommit());
    }

    internal static IQueryable<ConferenceMessage> DeliveredMessages(Guid workspaceId, Guid userId, long now, PlatformDb db) =>
        db.Messages.Where(x => x.ConferenceId == workspaceId &&
            (x.IsBroadcast || x.SenderId == userId || db.MessageRecipients.Any(r =>
                r.ConferenceId == workspaceId && r.MessageId == x.Id && r.UserId == userId && r.ReadableAt <= now &&
                (x.RevokedAt == null || r.ReadableAt <= x.RevokedAt))));

    public static IQueryable<ConferenceMessage> VisibleMessages(Guid workspaceId, Guid userId, long now, PlatformDb db) =>
        DeliveredMessages(workspaceId, userId, now, db).Where(m => m.RevokedAt == null);

    private static async Task<IResult> MarkReadAsync(Guid workspaceId, Guid id, HttpContext http, PlatformDb db, TimeProvider clock, CancellationToken ct)
    {
        var actor = http.ActorId();
        var now = clock.GetUtcNow().ToUnixTimeMilliseconds();
        var message = await VisibleMessages(workspaceId, actor, now, db).Where(m => m.Id == id)
            .Select(m => new { m.SenderId }).SingleOrDefaultAsync(ct);
        if (message == null) return TypedResults.NotFound();
        var reads = db.Set<MessageRead>();
        if (message.SenderId != actor && !await reads.AnyAsync(r => r.ConferenceId == workspaceId && r.UserId == actor && r.MessageId == id, ct))
        {
            reads.Add(new(workspaceId, id, actor, now));
            await db.SaveChangesAsync(ct);
        }
        return TypedResults.NoContent();
    }

    private static async Task<IResult> ListSendersAsync(Guid workspaceId, HttpContext http,
        TimeProvider clock, PlatformDb db, CancellationToken ct)
    {
        var senderIds = VisibleMessages(workspaceId, http.ActorId(), clock.GetUtcNow().ToUnixTimeMilliseconds(), db)
            .Select(x => x.SenderId);
        return TypedResults.Ok(await db.Users.Where(u => senderIds.Contains(u.Id)).OrderBy(u => u.UserName)
            .Select(u => new { UserId = u.Id, Name = u.UserName }).ToArrayAsync(ct));
    }

    private static async Task<IResult> ListAsync(Guid workspaceId, Guid? roundId, Guid? senderId, string? audience, string? query, Guid? tagId, long? from, long? to, int? limit, int? offset,
        HttpContext http, TimeProvider clock, PlatformDb db, CancellationToken ct)
    {
        var actor = http.ActorId();
        var messages = VisibleMessages(workspaceId, actor, clock.GetUtcNow().ToUnixTimeMilliseconds(), db);
        if (tagId != null) messages = messages.Where(m => db.Set<MessageTagLink>().Any(l =>
            l.ConferenceId == workspaceId && l.MessageId == m.Id && l.TagId == tagId));
        if (limit is < 1 or > 100 || offset is < 0) return TypedResults.BadRequest("无效的分页参数。");
        if (!ConferenceEndpoints.IsValidTimeRange(from, to)) return TypedResults.BadRequest("开始时间不能晚于结束时间。");
        if (roundId != null) messages = messages.Where(x => x.RoundId == roundId);
        if (senderId != null) messages = messages.Where(x => x.SenderId == senderId);
        if (from.HasValue) messages = messages.Where(x => x.CreatedAt >= from.Value);
        if (to.HasValue) messages = messages.Where(x => x.CreatedAt <= to.Value);
        if (audience != null)
        {
            if (audience is not ("conference" or "recipients")) return TypedResults.BadRequest("Unknown message audience.");
            messages = messages.Where(x => x.IsBroadcast == (audience == "conference"));
        }
        if (!string.IsNullOrWhiteSpace(query))
        {
            var term = query.Trim();
            if (term.Length > 250) return TypedResults.BadRequest("Search text must be at most 250 characters.");
            var pattern = "%" + term.Replace("!", "!!").Replace("%", "!%").Replace("_", "!_") + "%";
            messages = messages.Where(m => EF.Functions.Like(m.Title, pattern, "!") || EF.Functions.Like(m.Content, pattern, "!"));
        }
        var result = from m in messages join u in db.Users on m.SenderId equals u.Id
            orderby m.CreatedAt descending, m.Id
            select new { m.Id, m.RoundId, m.Title, m.SenderId, SenderName = u.UserName, m.CreatedAt, m.SimulationAtMs, m.IsBroadcast,
                unread = m.SenderId != actor && !db.Set<MessageRead>().Any(r => r.ConferenceId == workspaceId && r.MessageId == m.Id && r.UserId == actor),
                tags = (from link in db.Set<MessageTagLink>() join tag in db.Set<MessageTag>()
                    on new { link.ConferenceId, Id = link.TagId } equals new { tag.ConferenceId, tag.Id }
                    where link.ConferenceId == m.ConferenceId && link.MessageId == m.Id orderby tag.Name
                    select new { tag.Id, tag.Name, tag.Archived }).ToArray() };
        return TypedResults.Ok(await result.Skip(offset ?? 0).Take(limit ?? int.MaxValue).ToArrayAsync(ct));
    }

    private static async Task<IResult> GetAsync(Guid workspaceId, Guid id, HttpContext http,
        TimeProvider clock, PlatformDb db, CancellationToken ct)
    {
        var actor = http.ActorId();
        var visible = VisibleMessages(workspaceId, actor, clock.GetUtcNow().ToUnixTimeMilliseconds(), db);
        var message = await (from m in visible join u in db.Users on m.SenderId equals u.Id
            where m.Id == id
            select new { m.Id, m.RoundId, m.Title, m.Content, m.SenderId, SenderName = u.UserName, m.CreatedAt, m.SimulationAtMs, m.IsBroadcast,
                unread = m.SenderId != actor && !db.Set<MessageRead>().Any(r => r.ConferenceId == workspaceId && r.MessageId == m.Id && r.UserId == actor) })
            .SingleOrDefaultAsync(ct);
        if (message == null) return TypedResults.NotFound();
        var recipients = actor == message.SenderId
            ? await db.MessageRecipients.Where(x => x.ConferenceId == workspaceId && x.MessageId == id)
                .OrderBy(x => x.UserId).Select(x => new { x.UserId, x.ReadableAt }).ToArrayAsync(ct)
            : null;
        var tags = await (from link in db.Set<MessageTagLink>() join tag in db.Set<MessageTag>()
            on new { link.ConferenceId, Id = link.TagId } equals new { tag.ConferenceId, tag.Id }
            where link.ConferenceId == workspaceId && link.MessageId == id orderby tag.Name
            select new { tag.Id, tag.Name, tag.Archived }).ToArrayAsync(ct);
        return TypedResults.Ok(new { tags, message.unread, message.Id, message.RoundId, message.Title, message.Content,
            message.SenderId, message.SenderName, message.CreatedAt, message.SimulationAtMs, message.IsBroadcast, recipients });
    }

    public static async Task<IResult> PublishAsync(Guid workspaceId, PublishMessageRequest request, HttpContext http,
        PlatformDb db, TimeProvider clock, ConferenceAudit audit, CancellationToken ct)
    {
        var title = request.Title;
        var content = request.Content;
        if (request.TemplateId is Guid templateId)
        {
            if (title != null || content != null) return TypedResults.BadRequest("请在消息模板和手写消息中选择一种。");
            var template = await db.Set<MessageTemplate>().FindAsync([workspaceId, templateId], ct);
            if (template == null || template.Archived) return TypedResults.NotFound("消息模板不可用，请重新选择。");
            if (request.TemplateVersion.HasValue && request.TemplateVersion != template.Version)
                return TypedResults.Conflict("消息模板已更改，请重新加载并确认内容。");
            title = MessageText.Render(template.Title, request.FieldValues, MessageText.TitleLimit, out var error);
            if (error != null) return TypedResults.BadRequest(error);
            content = MessageText.Render(template.Content, request.FieldValues, MessageText.ContentLimit, out error);
            if (error != null) return TypedResults.BadRequest(error);
        }
        else if (request.TemplateVersion != null || request.FieldValues != null)
            return TypedResults.BadRequest("请指定消息模板。");

        var tagIds = request.TagIds ?? [];
        if (tagIds.Length > 50 || tagIds.Distinct().Count() != tagIds.Length || (tagIds.Length > 0 &&
            await db.Set<MessageTag>().CountAsync(t => t.ConferenceId == workspaceId && !t.Archived && tagIds.Contains(t.Id), ct) != tagIds.Length))
            return TypedResults.BadRequest("请选择本会议中启用的标签。");
        var recipients = request.Recipients ?? [];
        if (string.IsNullOrWhiteSpace(title) || title.Length > MessageText.TitleLimit ||
            string.IsNullOrWhiteSpace(content) || content.Length > MessageText.ContentLimit)
            return TypedResults.BadRequest("请填写标题和正文，标题最多 250 个字符，正文最多 100000 个字符。");
        if (request.Audience is not ("conference" or "recipients") ||
            (request.Audience == "conference") != (recipients.Length == 0) || recipients.Length > 1000 ||
            recipients.Any(r => r == null || r.ReadableAt < 0))
            return TypedResults.BadRequest("Select conference, or specify 1–1000 recipients with valid delivery times.");
        if (!await Munus.Round.RoundRuntime.ExistsAsync(db, workspaceId, request.RoundId, ct))
            return TypedResults.BadRequest("Unknown round in this conference.");
        var ids = recipients.Select(x => x.UserId).Distinct().ToArray();
        if (ids.Length != recipients.Length || (ids.Length > 0 &&
            await db.Members.CountAsync(x => x.WorkspaceId == workspaceId && ids.Contains(x.UserId), ct) != ids.Length))
            return TypedResults.BadRequest("Select distinct members of this conference.");

        var now = clock.GetUtcNow().ToUnixTimeMilliseconds();
        var message = new ConferenceMessage { ConferenceId = workspaceId, RoundId = request.RoundId,
            CreatedAt = now, IsBroadcast = request.Audience == "conference", Title = title.Trim(),
            Content = content, SenderId = http.ActorId(), SimulationAtMs = await ConferenceClock.CaptureAsync(db, workspaceId, now, ct) };
        db.Messages.Add(message);
        db.AddRange(tagIds.Select(id => new MessageTagLink(workspaceId, message.Id, id)));
        db.MessageRecipients.AddRange(recipients.Select(r =>
            new MessageRecipient(workspaceId, message.Id, r.UserId, r.ReadableAt ?? now)));
        audit.Record(workspaceId, "message.published", "message", message.Id, request.TemplateId);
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

public sealed record PublishMessageRequest(string Audience, Guid? RoundId = null, string? Title = null, string? Content = null,
    RecipientRequest[]? Recipients = null, Guid[]? TagIds = null, Guid? TemplateId = null, int? TemplateVersion = null,
    Dictionary<string, string?>? FieldValues = null);
public sealed record RecipientRequest(Guid UserId, long? ReadableAt = null);
