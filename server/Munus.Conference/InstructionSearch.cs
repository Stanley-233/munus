using System.Globalization;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Munus.Authorization;
using Munus.Persistence;

namespace Munus.Conference;

public sealed record InstructionSearchRequest(string? Query, string[]? Statuses, string? Round,
    Guid? SubmitterId, long? From, long? To, string? Mode, int? Limit, string? Cursor);

internal static class InstructionSearch
{
    internal static async Task<IResult> RunAsync(Guid workspaceId, [AsParameters] InstructionSearchRequest search, HttpContext http,
        WorkspaceAccess access, PlatformDb db, CancellationToken ct)
    {
        var limit = search.Limit ?? 10;
        if (limit is < 1 or > 30 || search.Mode is not (null or "list" or "count") || search.Query?.Length > 250 ||
            !ConferenceEndpoints.IsValidTimeRange(search.From, search.To) ||
            search.Statuses?.Any(s => s != InstructionStatus.Submitted && !InstructionStatus.IsReviewDecision(s)) == true)
            return TypedResults.BadRequest("Invalid instruction search filters.");

        var allowed = await InstructionEndpoints.VisibleInstructionsAsync(workspaceId, http.ActorId(), access, db, ct);
        if (search.SubmitterId.HasValue) allowed = allowed.Where(i => i.SubmitterId == search.SubmitterId);
        if (search.Statuses is { Length: > 0 } statuses) allowed = allowed.Where(i => statuses.Contains(i.Status));
        if (search.Round == "none") allowed = allowed.Where(i => i.RoundId == null);
        else if (search.Round == "current")
        {
            var current = Munus.Round.RoundRuntime.Current(db, workspaceId)
                .Select(r => (Guid?)r.Id).Take(1);
            allowed = allowed.Where(i => i.RoundId != null && current.Contains(i.RoundId));
        }
        else if (search.Round != null)
        {
            if (!Guid.TryParse(search.Round, out var roundId)) return TypedResults.BadRequest("Unknown round filter.");
            allowed = allowed.Where(i => i.RoundId == roundId);
        }

        var rows = from i in allowed
                   join r in db.InstructionRevisions
                       on new { i.ConferenceId, InstructionId = i.Id, Number = i.RevisionNumber }
                       equals new { r.ConferenceId, r.InstructionId, r.Number }
                   join m in db.Members.IgnoreQueryFilters() on new { WorkspaceId = i.ConferenceId, UserId = i.SubmitterId }
                       equals new { m.WorkspaceId, m.UserId }
                   join u in db.Users on m.UserId equals u.Id
                   join round in db.Rounds on new { i.ConferenceId, i.RoundId }
                       equals new { round.ConferenceId, RoundId = (Guid?)round.Id } into rounds
                   from round in rounds.DefaultIfEmpty()
                   select new { i.Id, i.RoundId, RoundName = round == null ? null : round.Name,
                       i.SubmitterId, Submitter = m.Representation ?? m.RoleName ?? u.UserName, i.Status,
                       i.RevisionNumber, i.Version, r.Title, r.Content, r.SubmittedAt, r.SimulationAtMs };
        if (search.From.HasValue) rows = rows.Where(r => r.SubmittedAt >= search.From.Value);
        if (search.To.HasValue) rows = rows.Where(r => r.SubmittedAt <= search.To.Value);
        if (!string.IsNullOrWhiteSpace(search.Query))
        {
            var term = search.Query.Trim().ToLowerInvariant();
            rows = rows.Where(r => r.Title.ToLower().Contains(term) || r.Content.ToLower().Contains(term));
        }
        var total = await rows.CountAsync(ct);
        if (search.Mode == "count") return TypedResults.Ok(new { total });
        if (search.Cursor != null)
        {
            var parts = search.Cursor.Split('.');
            if (parts.Length != 2 || !long.TryParse(parts[0], NumberStyles.None, CultureInfo.InvariantCulture, out var time)
                || !Guid.TryParseExact(parts[1], "N", out var id)) return TypedResults.BadRequest("Invalid cursor.");
            rows = rows.Where(r => r.SubmittedAt < time || (r.SubmittedAt == time && r.Id.CompareTo(id) < 0));
        }
        var items = await rows.OrderByDescending(r => r.SubmittedAt).ThenByDescending(r => r.Id)
            .Select(r => new { r.Id, r.Title, r.SubmitterId, r.Submitter, r.RoundId, r.RoundName, r.Status,
                r.RevisionNumber, r.Version, r.SubmittedAt, r.SimulationAtMs }).Take(limit + 1).ToListAsync(ct);
        string? nextCursor = null;
        if (items.Count > limit)
        {
            items.RemoveAt(limit);
            var last = items[^1];
            nextCursor = FormattableString.Invariant($"{last.SubmittedAt}.{last.Id:N}");
        }
        return TypedResults.Ok(new { total, items, nextCursor });
    }
}
