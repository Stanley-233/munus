using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Munus.Authorization;
using Munus.Identity;
using Munus.Persistence;

namespace Munus.Workspaces;

public sealed record DelegateRow(string? Username, string? Password, string? Representation,
    string? SeatShortName, string? RoleName, Guid? GroupId);

public sealed record DelegateRegistrationRequest(DelegateRow?[]? Rows, bool Confirm = false);

internal static class DelegateRegistration
{
    private const string Action = "member.registered";

    // The workspace write filter rechecks authorization and commits only successful results.
    public static async Task<IResult> RegisterAsync(Guid workspaceId, DelegateRegistrationRequest request,
        HttpContext http, PlatformDb db, WorkspaceAccess access, UserManager<Account> accounts,
        ConferenceAudit audit, IConfiguration config, TimeProvider clock, CancellationToken ct)
    {
        http.Response.Headers.CacheControl = "no-store";
        if (request.Rows is not { Length: > 0 and <= 100 } rows)
            return Invalid("rows", "每批可注册 1–100 名代表。");

        var actor = http.ActorId();
        var groupIds = rows.Select(row => row?.GroupId).OfType<Guid>().Distinct().ToArray();
        if (groupIds.Length > 0 && (await access.FindAsync(workspaceId, actor, ct))?.CanAdminister != true)
            return TypedResults.Forbid();

        var limit = config.GetValue("Munus:Registration:DailyLimitPerUser", 500);
        if (limit <= 0) return Invalid("rows", "本服务器已关闭批量注册。");
        var since = clock.GetUtcNow().AddDays(-1).ToUnixTimeMilliseconds();
        var used = await db.AuditEvents.CountAsync(e => e.ActorId == actor && e.Action == Action && e.OccurredAt > since, ct);
        if (rows.Length > limit - used)
            return Invalid("rows", $"每个账号 24 小时内最多注册 {limit} 人，当前剩余 {Math.Max(0, limit - used)} 个名额。");

        var validGroups = await db.Groups.Where(g => g.WorkspaceId == workspaceId && groupIds.Contains(g.Id))
            .Select(g => g.Id).ToHashSetAsync(ct);
        var names = rows.Select(row => accounts.NormalizeName(row?.Username?.Trim()) ?? "").ToArray();
        var duplicates = names.GroupBy(name => name).Where(g => g.Count() > 1).Select(g => g.Key).ToHashSet();
        var taken = await db.Users.Where(u => names.Contains(u.NormalizedUserName!))
            .Select(u => u.NormalizedUserName).ToHashSetAsync(ct);
        var allowed = accounts.Options.User.AllowedUserNameCharacters;
        var errors = new Dictionary<string, string[]>();
        for (var i = 0; i < rows.Length; i++)
        {
            var row = rows[i];
            var problems = new List<string>();
            if (row?.Username?.Trim() is not { Length: > 0 and <= 64 } username ||
                (!string.IsNullOrEmpty(allowed) && username.Any(c => !allowed.Contains(c))))
                problems.Add("用户名限 1–64 位英文字母、数字或 -._@+。");
            else if (duplicates.Contains(names[i])) problems.Add("表内用户名重复。");
            else if (taken.Contains(names[i])) problems.Add("用户名已被占用。");
            if (string.IsNullOrWhiteSpace(row?.Password) || row.Password.Length > 256)
                problems.Add("初始密码不能为空，最多 256 个字符。");
            if (row?.Representation?.Length > 150 || row?.RoleName?.Length > 150 || row?.SeatShortName?.Length > 150)
                problems.Add("席位、简称和职务各限 150 个字符。");
            if (row?.GroupId is Guid id && !validGroups.Contains(id))
                problems.Add("本会议没有该用户组。");
            if (problems.Count > 0) errors[$"rows[{i}]"] = problems.ToArray();
        }
        if (errors.Count > 0) return TypedResults.ValidationProblem(errors);
        if (!request.Confirm) return TypedResults.NoContent();

        for (var i = 0; i < rows.Length; i++)
        {
            ct.ThrowIfCancellationRequested();
            var row = rows[i]!;
            var (account, _) = await IdentityModule.CreateAccountAsync(accounts, row.Username, row.Password,
                mustChangePassword: true);
            if (account is null) return Invalid($"rows[{i}]", "账号创建失败，请检查用户名和初始密码。");
            db.Members.Add(new WorkspaceMember(workspaceId, account.Id)
            {
                Representation = Clean(row.Representation),
                SeatShortName = Clean(row.SeatShortName),
                RoleName = Clean(row.RoleName)
            });
            if (row.GroupId is Guid groupId) db.GroupMembers.Add(new GroupMember(workspaceId, groupId, account.Id));
            audit.Record(workspaceId, Action, "member", account.Id, row.GroupId);
        }
        await db.SaveChangesAsync(ct);
        return TypedResults.NoContent();
    }

    private static string? Clean(string? text) => string.IsNullOrWhiteSpace(text) ? null : text.Trim();

    private static IResult Invalid(string key, string message) =>
        TypedResults.ValidationProblem(new Dictionary<string, string[]> { [key] = [message] });
}
