using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Munus.Authorization;
using Munus.Persistence;
using Munus.Plugin.Hosting;
using Munus.Workspaces;

namespace Munus.Registration;

public sealed record Selection(Guid[] Ids);
public sealed record ReviewRequest(Guid[] Ids, string Decision);
public sealed record Admission(Guid[] Ids, DelegateRow?[] Rows, bool Confirm = false);

public static partial class RegistrationModule
{
    private static Guid? Joined(SignupEntry entry) => entry.AccountId ?? entry.Invitation?.RedeemedBy;
    private static bool Invited(SignupEntry entry, long now) =>
        entry.Invitation is { RevokedAt: null, RedeemedBy: null } i && i.ExpiresAt > now;

    private static async Task<IResult> EntriesAsync(Guid workspaceId, string? decision, Guid? receipt, int? page, PlatformDb db,
        TimeProvider clock, CancellationToken ct)
    {
        if (page is < 1 or > 5000) return Invalid("页码无效。");
        var query = db.Set<SignupEntry>().AsNoTracking().Where(e => e.WorkspaceId == workspaceId);
        if (decision != null) query = query.Where(e => e.Decision == decision);
        if (receipt != null) query = query.Where(e => e.Id == receipt);
        var total = await query.CountAsync(ct);
        var entries = await query.Include(e => e.Invitation).OrderByDescending(e => e.SubmittedAt).ThenBy(e => e.Id)
            .Skip(((page ?? 1) - 1) * 50).Take(50).ToListAsync(ct);
        var ids = entries.Select(Joined).OfType<Guid>().ToArray();
        var names = await db.Users.Where(u => ids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.UserName, ct);
        var now = clock.GetUtcNow().ToUnixTimeSeconds();
        return TypedResults.Ok(new { total, Items = entries.Select(e => new
        {
            e.Id, e.Version, e.SubmittedAt, e.Decision, Answers = JsonSerializer.Deserialize<Answer[]>(e.AnswersJson, Json),
            Username = Joined(e) is Guid account ? names.GetValueOrDefault(account) : null,
            InvitationId = Invited(e, now) ? e.InvitationId : null,
            Expired = e.Invitation is { RevokedAt: null, RedeemedBy: null } i && i.ExpiresAt <= now
        }) });
    }

    private static async Task<SignupEntry[]?> Selected(PlatformDb db, Guid workspaceId, Guid[]? ids, CancellationToken ct)
    {
        if (ids is not { Length: >= 1 and <= 100 } || ids.Distinct().Count() != ids.Length) return null;
        var entries = await db.Set<SignupEntry>().Include(e => e.Invitation)
            .Where(e => e.WorkspaceId == workspaceId && ids.Contains(e.Id)).ToDictionaryAsync(e => e.Id, ct);
        return entries.Count == ids.Length ? ids.Select(id => entries[id]).ToArray() : null;
    }

    private static async Task<IResult> ReviewAsync(Guid workspaceId, ReviewRequest input, PlatformDb db,
        ConferenceAudit audit, TimeProvider clock, CancellationToken ct)
    {
        if (input.Decision is not ("accepted" or "rejected" or "pending")) return Invalid("审核结果无效。");
        var entries = await Selected(db, workspaceId, input.Ids, ct);
        if (entries == null) return Invalid("请选择本会的报名记录。");
        var now = clock.GetUtcNow().ToUnixTimeSeconds();
        foreach (var entry in entries.Where(e => e.Decision != input.Decision))
        {
            if (Joined(entry) != null || Invited(entry, now)) return Conflict("已入会或有有效邀请的报名不能改审。");
            entry.Decision = input.Decision;
            audit.Record(workspaceId, "registration.reviewed", "application", entry.Id, details: new { entry.Decision });
        }
        await db.SaveChangesAsync(ct);
        return TypedResults.NoContent();
    }

    private static async Task<IResult> RemoveAsync(Guid workspaceId, Selection input, PlatformDb db,
        ConferenceAudit audit, TimeProvider clock, IPluginFiles<SignupStorage> storage, CancellationToken ct)
    {
        var entries = await Selected(db, workspaceId, input.Ids, ct);
        if (entries == null) return Invalid("请选择本会的报名记录。");
        if (entries.Any(e => Invited(e, clock.GetUtcNow().ToUnixTimeSeconds())))
            return Conflict("请先撤销未核销的邀请。");
        var fileIds = await db.Set<SignupFile>().Where(f => f.WorkspaceId == workspaceId && f.EntryId != null &&
            input.Ids.Contains(f.EntryId.Value)).Select(f => f.Id).ToArrayAsync(ct);
        foreach (var id in fileIds) storage.TrackRemoval(workspaceId, id);
        db.RemoveRange(entries);
        audit.Record(workspaceId, "registration.removed", "registration", workspaceId, details: new { input.Ids });
        await db.SaveChangesAsync(ct);
        return TypedResults.NoContent();
    }

    private static async Task<IResult> ExportAsync(Guid workspaceId, Selection input, PlatformDb db,
        ConferenceAudit audit, CancellationToken ct)
    {
        var entries = await Selected(db, workspaceId, input.Ids, ct);
        if (entries == null) return Invalid("请选择本会的报名记录。");
        audit.Record(workspaceId, "registration.exported", "registration", workspaceId, details: new { input.Ids });
        await db.SaveChangesAsync(ct);
        return TypedResults.Ok(entries.Select(e => new { e.Id, e.Decision, e.SubmittedAt,
            Answers = JsonSerializer.Deserialize<Answer[]>(e.AnswersJson, Json) }));
    }

    private static async Task<IResult> InviteAsync(Guid workspaceId, Guid id, HttpContext http, PlatformDb db,
        WorkspaceAccess access, TimeProvider clock, ConferenceAudit audit, CancellationToken ct)
    {
        var entry = (await Selected(db, workspaceId, [id], ct))?.Single();
        if (entry == null) return TypedResults.NotFound();
        if (entry.Decision != "accepted" || Joined(entry) != null || Invited(entry, clock.GetUtcNow().ToUnixTimeSeconds()))
            return Conflict("仅可为已录取且未办理入会的报名创建邀请。");
        var result = await InvitationEndpoints.CreateInvitationAsync(workspaceId, new(168, [], 1), http, db, access, clock, audit, ct);
        if (result is IValueHttpResult { Value: CreatedInvitationResponse created })
        {
            entry.InvitationId = created.Invitation.Id;
            audit.Record(workspaceId, "registration.invited", "application", id, entry.InvitationId);
            await db.SaveChangesAsync(ct);
        }
        return result;
    }

    private static async Task<IResult> AdmitAsync(Guid workspaceId, Admission input, HttpContext http, PlatformDb db,
        WorkspaceAccess access, UserManager<Account> accounts, ConferenceAudit audit, IConfiguration config,
        TimeProvider clock, CancellationToken ct)
    {
        var entries = await Selected(db, workspaceId, input.Ids, ct);
        if (entries == null || input.Rows?.Length != entries.Length) return Invalid("请核对报名记录和开户名单。");
        var now = clock.GetUtcNow().ToUnixTimeSeconds();
        if (entries.Any(e => e.Decision != "accepted" || Joined(e) != null || Invited(e, now)))
            return Conflict("请选择已录取且未开户、没有有效邀请的报名。");
        var result = await DelegateRegistration.RegisterAsync(workspaceId, new(input.Rows, input.Confirm),
            http, db, access, accounts, audit, config, clock, ct);
        if (!input.Confirm || result is not IStatusCodeHttpResult { StatusCode: 204 }) return result;
        for (var index = 0; index < entries.Length; index++)
        {
            var entry = entries[index];
            entry.AccountId = (await accounts.FindByNameAsync(input.Rows[index]!.Username!.Trim()))!.Id;
            audit.Record(workspaceId, "registration.admitted", "application", entry.Id, entry.AccountId);
        }
        await db.SaveChangesAsync(ct);
        return result;
    }
}
