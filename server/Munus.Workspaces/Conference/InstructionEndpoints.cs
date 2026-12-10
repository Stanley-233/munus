using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Munus.Authorization;
using Munus.Persistence;

namespace Munus.Workspaces;

internal static class InstructionEndpoints
{
    public static void MapInstructionEndpoints(this RouteGroupBuilder workspace)
    {
        var group = workspace.MapGroup("/instructions").WithTags("Instructions");
        group.MapGet("", ListAsync);
        group.MapGet("/search", InstructionSearch.RunAsync);
        group.MapGet("/context", ContextAsync);
        group.MapPost("", SubmitAsync);
        group.MapGet("/{id:guid}", GetAsync);
        group.MapPost("/{id:guid}/revisions", ResubmitAsync);
        group.MapPost("/{id:guid}/reviews", ReviewAsync).RequireWorkspacePermission(ConferenceEndpoints.Review);
    }

    internal static async Task<bool> CanReviewAsync(Guid workspaceId, Guid userId, WorkspaceAccess access, CancellationToken ct)
    {
        var member = await access.FindAsync(workspaceId, userId, ct);
        return member != null && await access.HasPermissionAsync(member, ConferenceEndpoints.Review, ct);
    }

    private static async Task<IResult> ContextAsync(Guid workspaceId, HttpContext http, WorkspaceAccess access,
        PlatformDb db, CancellationToken ct)
    {
        var userId = http.ActorId();
        var member = await db.Members.FindAsync([workspaceId, userId], ct);
        if (member is null) return TypedResults.Forbid();
        var round = await db.Rounds.Where(r => r.ConferenceId == workspaceId).OrderByDescending(r => r.Number)
            .Select(r => new { r.Id, r.Name }).FirstOrDefaultAsync(ct);
        return TypedResults.Ok(new { userId, member.Representation, member.RoleName, round,
            canReview = await CanReviewAsync(workspaceId, userId, access, ct) });
    }

    private static async Task<IResult> ListAsync(Guid workspaceId, string? status, Guid? roundId,
        HttpContext http, WorkspaceAccess access, PlatformDb db, CancellationToken ct)
    {
        if (status != null && status != InstructionStatus.Submitted && !InstructionStatus.IsReviewDecision(status))
            return TypedResults.BadRequest("Unknown instruction status.");
        var actor = http.ActorId();
        var query = db.Instructions.Where(x => x.ConferenceId == workspaceId);
        if (!await CanReviewAsync(workspaceId, actor, access, ct)) query = query.Where(x => x.SubmitterId == actor);
        if (status != null) query = query.Where(x => x.Status == status);
        if (roundId != null) query = query.Where(x => x.RoundId == roundId);
        var summaries = from i in query
                        join r in db.InstructionRevisions
                            on new { i.ConferenceId, InstructionId = i.Id, Number = i.RevisionNumber }
                            equals new { r.ConferenceId, r.InstructionId, r.Number }
                        orderby r.SubmittedAt, i.Id
                        select new { i.Id, i.RoundId, i.SubmitterId, i.Status, i.Version, i.RevisionNumber,
                            i.CreatedAt, r.Title, r.Type, r.SubmittedAt };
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
                x.FromStatus, x.ToStatus, x.Feedback, canReview ? x.InternalNote : null, x.CreatedAt)).ToArrayAsync(ct);
        return TypedResults.Ok(new { item.Id, item.ConferenceId, item.RoundId, item.SubmitterId,
            item.CreatedAt, item.Status, item.Version, item.RevisionNumber, revisions, reviews });
    }

    private static async Task<IResult> SubmitAsync(Guid workspaceId, SubmitInstructionRequest request,
        HttpContext http, PlatformDb db, TimeProvider clock, ConferenceAudit audit, CancellationToken ct)
    {
        if (!ValidText(request.Title, request.Content, request.Type))
            return TypedResults.BadRequest("Provide a title and content within their limits.");
        if (!await ConferenceEndpoints.RoundExistsAsync(db, workspaceId, request.RoundId, ct))
            return TypedResults.BadRequest("Unknown round in this conference.");
        var now = clock.GetUtcNow().ToUnixTimeMilliseconds();
        var item = new Instruction { ConferenceId = workspaceId, RoundId = request.RoundId,
            SubmitterId = http.ActorId(), CreatedAt = now };
        db.Instructions.Add(item);
        AddRevision(db, item, request.Title!, request.Content!, request.Type, now);
        audit.Record(workspaceId, "instruction.submitted", "instruction", item.Id, details: new { revision = 1 });
        await db.SaveChangesAsync(ct);
        return TypedResults.Created($"/api/v1/workspaces/{workspaceId}/instructions/{item.Id}", item);
    }

    private static async Task<IResult> ResubmitAsync(Guid workspaceId, Guid id, ResubmitInstructionRequest request,
        HttpContext http, PlatformDb db, TimeProvider clock, ConferenceAudit audit, CancellationToken ct)
    {
        var actor = http.ActorId();
        var item = await db.Instructions.SingleOrDefaultAsync(x =>
            x.ConferenceId == workspaceId && x.Id == id && x.SubmitterId == actor, ct);
        if (item == null) return TypedResults.NotFound();
        if (item.Version != request.ExpectedVersion || item.Status != InstructionStatus.Returned)
            return TypedResults.Conflict("Refresh the instruction. Only the current returned version can be resubmitted.");
        if (!ValidText(request.Title, request.Content, request.Type))
            return TypedResults.BadRequest("Provide a title and content within their limits.");
        item.Status = InstructionStatus.Submitted;
        item.RevisionNumber++;
        item.Version++;
        AddRevision(db, item, request.Title!, request.Content!, request.Type, clock.GetUtcNow().ToUnixTimeMilliseconds());
        audit.Record(workspaceId, "instruction.resubmitted", "instruction", id, details: new { revision = item.RevisionNumber });
        await db.SaveChangesAsync(ct);
        return TypedResults.Ok(item);
    }

    private static bool ValidText(string? title, string? content, string? type) =>
        !string.IsNullOrWhiteSpace(title) && title.Length <= 250 &&
        !string.IsNullOrWhiteSpace(content) && content.Length <= 100_000 && type?.Length is not > 100;

    private static void AddRevision(PlatformDb db, Instruction item, string title, string content, string? type, long now) =>
        db.InstructionRevisions.Add(new InstructionRevision(item.ConferenceId, item.Id, item.RevisionNumber,
            title.Trim(), content, type?.Trim(), now));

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
        var review = new InstructionReview(Guid.NewGuid(), workspaceId, id, item.RevisionNumber, item.Version,
            http.ActorId(), from, item.Status, feedback, note, internalOnly, clock.GetUtcNow().ToUnixTimeMilliseconds());
        db.InstructionReviews.Add(review);
        audit.Record(workspaceId, "instruction.reviewed", "instruction", id, review.Id,
            new { revision = item.RevisionNumber, from, to = item.Status });
        await db.SaveChangesAsync(ct);
        return TypedResults.Ok(new { reviewId = review.Id, item.Version, item.Status, item.RevisionNumber });
    }
}

public sealed record SubmitInstructionRequest(Guid? RoundId, string? Title, string? Content, string? Type);
public sealed record ResubmitInstructionRequest(int ExpectedVersion, string? Title, string? Content, string? Type);
public sealed record ReviewInstructionRequest(int ExpectedVersion, string? Decision, string? Feedback, string? InternalNote);
public sealed record ReviewResponse(Guid Id, int RevisionNumber, Guid ReviewerId, string FromStatus, string ToStatus,
    string? Feedback, [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? InternalNote, long CreatedAt);
