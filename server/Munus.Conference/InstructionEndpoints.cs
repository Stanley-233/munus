using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Munus.Authorization;
using Munus.Persistence;
using Munus.Time;
using Munus.Round;

namespace Munus.Conference;

// Only narrow tool discovery. Each endpoint still checks access when invoked.
public interface IConferenceToolFilter
{
    Task<string[]> FilterAsync(Guid workspaceId, string[] permissions, CancellationToken ct);
}

public static class InstructionEndpoints
{
    public static void MapInstructionEndpoints(this RouteGroupBuilder workspace)
    {
        var group = workspace.MapGroup("/instructions").WithTags("Instructions");
        group.MapGet("", ListAsync);
        group.MapGet("/search", InstructionSearch.RunAsync);
        group.MapGet("/submitters", ListSubmittersAsync);
        group.MapGet("/context", ContextAsync);
        group.MapGet("/submission-switch", ReadSubmissionSwitchAsync);
        group.MapPut("/submission-switch", SetSubmissionSwitchAsync).RequireWorkspacePermission(WorkspaceAuthorization.ManageInstructionIntake);
        group.MapPost("", SubmitAsync);
        group.MapGet("/{id:guid}", GetAsync);
        group.MapPost("/{id:guid}/revisions", ResubmitAsync);
        group.MapPost("/{id:guid}/reviews", ReviewAsync).RequireWorkspacePermission(ConferenceEndpoints.Review);
    }

    private static Task<SubmissionSwitch> ReadSubmissionSwitchAsync(Guid workspaceId, PlatformDb db, CancellationToken ct) =>
        db.Workspaces.Where(w => w.Id == workspaceId).Select(w => new SubmissionSwitch(w.InstructionSubmissionPaused)).SingleAsync(ct);

    private static async Task<IResult> SetSubmissionSwitchAsync(Guid workspaceId, SubmissionSwitch request,
        PlatformDb db, ConferenceAudit audit, CancellationToken ct)
    {
        var workspace = await db.Workspaces.SingleAsync(w => w.Id == workspaceId, ct);
        if (workspace.InstructionSubmissionPaused != request.Paused)
        {
            workspace.InstructionSubmissionPaused = request.Paused;
            audit.Record(workspaceId, request.Paused ? "instruction.submission-paused" : "instruction.submission-resumed",
                "conference", workspaceId);
            await db.SaveChangesAsync(ct);
        }
        return TypedResults.Ok(request);
    }

    private static async Task<IResult?> CheckSubmissionAsync(Guid workspaceId, PlatformDb db, CancellationToken ct) =>
        (await ReadSubmissionSwitchAsync(workspaceId, db, ct)).Paused
            ? TypedResults.Conflict(new { code = "instruction_submission_paused", detail = "本会已暂停指令提交。" })
            : null;

    internal static async Task<bool> CanReviewAsync(Guid workspaceId, Guid userId, WorkspaceAccess access, CancellationToken ct)
    {
        var member = await access.FindAsync(workspaceId, userId, ct);
        return member != null && await access.HasPermissionAsync(member, ConferenceEndpoints.Review, ct);
    }

    private static async Task<IResult> ContextAsync(Guid workspaceId, HttpContext http, WorkspaceAccess access,
        PlatformDb db, [Microsoft.AspNetCore.Mvc.FromServices] IEnumerable<IConferenceToolFilter> filters, CancellationToken ct)
    {
        var userId = http.ActorId();
        var member = await db.Members.FindAsync([workspaceId, userId], ct);
        if (member is null) return TypedResults.Forbid();
        var round = await RoundRuntime.Current(db, workspaceId)
            .Select(r => new { r.Id, r.Name }).FirstOrDefaultAsync(ct);
        var membership = await access.FindAsync(workspaceId, userId, ct);
        if (membership == null) return TypedResults.Forbid();
        var permissionKeys = await access.EffectivePermissionsAsync(membership, ct);
        foreach (var filter in filters)
            permissionKeys = await filter.FilterAsync(workspaceId, permissionKeys, ct);
        var username = await db.Users.Where(u => u.Id == userId).Select(u => u.UserName).SingleAsync(ct);
        return TypedResults.Ok(new { userId, username, permissionKeys, member.Representation, member.SeatShortName, member.RoleName, round,
            canReview = permissionKeys.Contains(ConferenceEndpoints.Review) });
    }

    public static async Task<IQueryable<Instruction>> VisibleInstructionsAsync(Guid workspaceId, Guid actor,
        WorkspaceAccess access, PlatformDb db, CancellationToken ct)
    {
        var instructions = db.Instructions.Where(i => i.ConferenceId == workspaceId);
        return await CanReviewAsync(workspaceId, actor, access, ct)
            ? instructions : instructions.Where(i => i.SubmitterId == actor);
    }

    private static async Task<IResult> ListSubmittersAsync(Guid workspaceId, HttpContext http,
        WorkspaceAccess access, PlatformDb db, CancellationToken ct)
    {
        var visible = await VisibleInstructionsAsync(workspaceId, http.ActorId(), access, db, ct);
        var ids = visible.Select(i => i.SubmitterId);
        var submitters = from m in db.Members.IgnoreQueryFilters()
                         join u in db.Users on m.UserId equals u.Id
                         where m.WorkspaceId == workspaceId && ids.Contains(m.UserId)
                         let seat = m.Representation ?? m.RoleName
                         orderby seat ?? u.UserName, u.UserName, m.UserId
                         select new { m.UserId, Name = seat == null || seat == u.UserName ? u.UserName : seat + " · " + u.UserName };
        return TypedResults.Ok(await submitters.ToArrayAsync(ct));
    }

    private static async Task<IResult> ListAsync(Guid workspaceId, string? status, Guid? roundId, Guid? submitterId,
        long? from, long? to, HttpContext http, WorkspaceAccess access, PlatformDb db, CancellationToken ct)
    {
        if (status != null && status != InstructionStatus.Submitted && !InstructionStatus.IsReviewDecision(status))
            return TypedResults.BadRequest("Unknown instruction status.");
        if (!ConferenceEndpoints.IsValidTimeRange(from, to))
            return TypedResults.BadRequest("开始时间不能晚于结束时间。");
        var query = await VisibleInstructionsAsync(workspaceId, http.ActorId(), access, db, ct);
        if (submitterId != null) query = query.Where(x => x.SubmitterId == submitterId);
        if (status != null) query = query.Where(x => x.Status == status);
        if (roundId != null) query = query.Where(x => x.RoundId == roundId);
        var summaries = from i in query
                        join r in db.InstructionRevisions
                            on new { i.ConferenceId, InstructionId = i.Id, Number = i.RevisionNumber }
                            equals new { r.ConferenceId, r.InstructionId, r.Number }
                        select new { i.Id, i.RoundId, i.SubmitterId, i.Status, i.Version, i.RevisionNumber,
                            i.CreatedAt, r.Title, r.Type, r.SubmittedAt, r.SimulationAtMs };
        if (from.HasValue) summaries = summaries.Where(x => x.SubmittedAt >= from.Value);
        if (to.HasValue) summaries = summaries.Where(x => x.SubmittedAt <= to.Value);
        summaries = summaries.OrderBy(x => x.SubmittedAt).ThenBy(x => x.Id);
        return TypedResults.Ok(await summaries.ToArrayAsync(ct));
    }

    private static async Task<IResult> GetAsync(Guid workspaceId, Guid id, bool? includeHistory, HttpContext http,
        WorkspaceAccess access, PlatformDb db, CancellationToken ct)
    {
        var actor = http.ActorId();
        var canReview = await CanReviewAsync(workspaceId, actor, access, ct);
        var item = await db.Instructions.SingleOrDefaultAsync(x => x.ConferenceId == workspaceId && x.Id == id &&
            (canReview || x.SubmitterId == actor), ct);
        if (item == null) return TypedResults.NotFound();
        var revisions = await db.InstructionRevisions.Where(x => x.ConferenceId == workspaceId &&
            x.InstructionId == id && x.Number <= item.RevisionNumber && (includeHistory != false || x.Number == item.RevisionNumber))
            .OrderBy(x => x.Number).ToArrayAsync(ct);
        var reviews = await db.InstructionReviews.Where(x => x.ConferenceId == workspaceId && x.InstructionId == id &&
                x.Version <= item.Version && (canReview || !x.IsInternalOnly))
            .OrderBy(x => x.Version).Select(x => new ReviewResponse(x.Id, x.RevisionNumber, x.ReviewerId,
                x.FromStatus, x.ToStatus, x.Feedback, canReview ? x.InternalNote : null, x.CreatedAt, x.SimulationAtMs)).ToArrayAsync(ct);
        var roundName = item.RoundId is Guid roundId ? (await db.Rounds.FindAsync([workspaceId, roundId], ct))?.Name : null;
        return TypedResults.Ok(new { item.Id, item.ConferenceId, item.RoundId, roundName, item.SubmitterId,
            item.CreatedAt, item.Status, item.Version, item.RevisionNumber, revisions, reviews });
    }

    public static async Task<IResult> SubmitAsync(Guid workspaceId, SubmitInstructionRequest request,
        HttpContext http, PlatformDb db, TimeProvider clock, ConferenceAudit audit, CancellationToken ct)
    {
        if (await CheckSubmissionAsync(workspaceId, db, ct) is { } paused) return paused;
        if (!await RoundRuntime.ExistsAsync(db, workspaceId, request.RoundId, ct))
            return TypedResults.BadRequest("Unknown round in this conference.");
        var now = clock.GetUtcNow().ToUnixTimeMilliseconds();
        if (await RoundRuntime.SubmissionErrorAsync(db, workspaceId, request.TemplateId, now, ct) is string errorMessage)
            return RoundClosed(errorMessage);
        var item = new Instruction { ConferenceId = workspaceId, RoundId = request.RoundId,
            SubmitterId = http.ActorId(), CreatedAt = now };
        db.Instructions.Add(item);
        if (await AddRevisionAsync(db, item, request, null, now, ct) is { } error) return error;
        audit.Record(workspaceId, "instruction.submitted", "instruction", item.Id, details: new { revision = 1 });
        await db.SaveChangesAsync(ct);
        return TypedResults.Created($"/api/v1/workspaces/{workspaceId}/instructions/{item.Id}", item);
    }

    public static async Task<IResult> ResubmitAsync(Guid workspaceId, Guid id, ResubmitInstructionRequest request,
        HttpContext http, PlatformDb db, TimeProvider clock, ConferenceAudit audit, CancellationToken ct)
    {
        var actor = http.ActorId();
        var item = await db.Instructions.SingleOrDefaultAsync(x =>
            x.ConferenceId == workspaceId && x.Id == id && x.SubmitterId == actor, ct);
        if (item == null) return TypedResults.NotFound();
        if (item.Version != request.ExpectedVersion || item.Status != InstructionStatus.Returned)
            return TypedResults.Conflict("Refresh the instruction. Only the current returned version can be resubmitted.");
        if (await CheckSubmissionAsync(workspaceId, db, ct) is { } paused) return paused;
        var previous = await db.InstructionRevisions.FindAsync([workspaceId, id, item.RevisionNumber], ct);
        var now = clock.GetUtcNow().ToUnixTimeMilliseconds();
        if (await RoundRuntime.SubmissionErrorAsync(db, workspaceId, previous!.TemplateId, now, ct) is string errorMessage)
            return RoundClosed(errorMessage);
        item.Status = InstructionStatus.Submitted;
        item.RevisionNumber++;
        item.Version++;
        if (await AddRevisionAsync(db, item, request, previous, now, ct) is { } error) return error;
        audit.Record(workspaceId, "instruction.resubmitted", "instruction", id, details: new { revision = item.RevisionNumber });
        await db.SaveChangesAsync(ct);
        return TypedResults.Ok(item);
    }

    private static IResult RoundClosed(string detail) => TypedResults.Conflict(new { code = "round_submission_closed", detail });

    private static bool ValidText(string? title, string? content, string? type) =>
        !string.IsNullOrWhiteSpace(title) && title.Length <= 250 &&
        !string.IsNullOrWhiteSpace(content) && content.Length <= 100_000 && type?.Length is not > 100;

    private static async Task<IResult?> AddRevisionAsync(PlatformDb db, Instruction item, InstructionInput request,
        InstructionRevision? previous, long now, CancellationToken ct)
    {
        var templateId = previous?.TemplateId ?? request.TemplateId;
        var version = previous?.TemplateVersion ?? request.TemplateVersion;
        if (previous != null && ((request.TemplateId != null && previous.TemplateId != request.TemplateId) ||
            (request.TemplateVersion != null && previous.TemplateVersion != request.TemplateVersion)))
            return TypedResults.BadRequest("重提须沿用原指令的模板版本。");
        var title = request.Title;
        var content = request.Content;
        var type = request.Type;
        if (request.HasAttachments && templateId == null) return AttachmentsNotAllowed();
        if (templateId != null)
        {
            var template = await db.Set<InstructionTemplate>().FindAsync([item.ConferenceId, templateId.Value], ct);
            if (template == null) return TypedResults.BadRequest("未找到本会模板。");
            if (previous == null && (template.Archived || template.Version != version))
                return TypedResults.Conflict("模板已更新或归档，请重新读取后提交。");
            var schema = version == null ? null : await db.Set<TemplateVersion>().FindAsync([item.ConferenceId, templateId.Value, version.Value], ct);
            if (schema == null) return TypedResults.BadRequest("模板版本无效。");
            var definition = TemplateDefinition.Read(schema);
            if (request.HasAttachments && !definition.AllowAttachments) return AttachmentsNotAllowed();
            var seat = await (from m in db.Members join u in db.Users on m.UserId equals u.Id
                where m.WorkspaceId == item.ConferenceId && m.UserId == item.SubmitterId
                select new { Name = m.Representation ?? u.UserName ?? "", m.SeatShortName }).SingleAsync(ct);
            var round = item.RoundId is Guid r ? await db.Rounds.FindAsync([item.ConferenceId, r], ct) : null;
            var rendered = definition.Render(request.FieldValues, title,
                seat.Name, seat.SeatShortName, round?.Name ?? "整场会议");
            if (rendered.Error != null) return TypedResults.BadRequest(rendered.Error);
            (title, content, type) = (rendered.Title, rendered.Content, schema.Name);
        }
        else if (version != null || request.FieldValues != null || (previous == null &&
            await db.Set<InstructionTemplate>().AnyAsync(t => t.ConferenceId == item.ConferenceId && !t.Archived, ct)))
            return TypedResults.BadRequest("请选择本会指令模板及版本。");

        if (!ValidText(title, content, type)) return TypedResults.BadRequest("请填写有效的标题和正文。");
        db.InstructionRevisions.Add(new InstructionRevision(item.ConferenceId, item.Id, item.RevisionNumber, title!.Trim(), content!, type?.Trim(), now)
        { SimulationAtMs = await ConferenceClock.CaptureAsync(db, item.ConferenceId, now, ct),
            TemplateId = templateId, TemplateVersion = version,
            FieldValuesJson = request.FieldValues == null ? null : JsonSerializer.Serialize(request.FieldValues) });
        return null;
    }

    private static IResult AttachmentsNotAllowed() => TypedResults.BadRequest(new
    {
        code = "instruction_attachments_not_allowed",
        detail = "只有明确允许添加附件的指令模板才能随指令提交文件。"
    });

    private static async Task<IResult> ReviewAsync(Guid workspaceId, Guid id, ReviewInstructionRequest request,
        HttpContext http, PlatformDb db, TimeProvider clock, ConferenceAudit audit, CancellationToken ct)
    {
        var item = await db.Instructions.FindAsync([workspaceId, id], ct);
        if (item == null) return TypedResults.NotFound();
        if (request.ExpectedVersion != item.Version) return TypedResults.Conflict("Refresh the instruction before reviewing.");
        var feedback = string.IsNullOrWhiteSpace(request.Feedback) ? null : request.Feedback.Trim();
        var note = string.IsNullOrWhiteSpace(request.InternalNote) ? null : request.InternalNote.Trim();
        var internalOnly = request.Decision == null && feedback == null;
        if (request.Decision != null && !InstructionStatus.IsReviewDecision(request.Decision))
            return TypedResults.BadRequest("Unknown review decision.");
        if ((internalOnly && note == null) || feedback?.Length > 20_000 || note?.Length > 20_000)
            return TypedResults.BadRequest("Provide a decision or a comment within its length limit.");
        var needsFeedback = request.Decision is InstructionStatus.Returned or InstructionStatus.Rejected or InstructionStatus.Feedbacked;
        if (needsFeedback && feedback == null)
            return TypedResults.BadRequest("This decision requires feedback for the delegate.");

        var from = item.Status;
        item.Status = request.Decision ?? from;
        item.Version++;
        var now = clock.GetUtcNow().ToUnixTimeMilliseconds();
        var review = new InstructionReview(Guid.NewGuid(), workspaceId, id, item.RevisionNumber, item.Version,
            http.ActorId(), from, item.Status, feedback, note, internalOnly, now)
        { SimulationAtMs = await ConferenceClock.CaptureAsync(db, workspaceId, now, ct) };
        db.InstructionReviews.Add(review);
        audit.Record(workspaceId, "instruction.reviewed", "instruction", id, review.Id,
            new { revision = item.RevisionNumber, from, to = item.Status });
        await db.SaveChangesAsync(ct);
        return TypedResults.Ok(new { reviewId = review.Id, item.Version, item.Status, item.RevisionNumber });
    }
}

public sealed record SubmissionSwitch([property: JsonRequired] bool Paused);

public record InstructionInput
{
    // Set by the multipart endpoint, never by the JSON payload.
    [JsonIgnore] public bool HasAttachments { get; init; }
    public string? Title { get; init; }
    public string? Content { get; init; }
    public string? Type { get; init; }
    public Guid? TemplateId { get; init; }
    public int? TemplateVersion { get; init; }
    public Dictionary<string, JsonElement>? FieldValues { get; init; }
}
public sealed record SubmitInstructionRequest(Guid? RoundId) : InstructionInput;
public sealed record ResubmitInstructionRequest(int ExpectedVersion) : InstructionInput;
public sealed record ReviewInstructionRequest(int ExpectedVersion, string? Decision, string? Feedback, string? InternalNote);
public sealed record ReviewResponse(Guid Id, int RevisionNumber, Guid ReviewerId, string FromStatus, string ToStatus,
    string? Feedback, [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? InternalNote,
    long CreatedAt, long? SimulationAtMs);
