using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Munus.Authorization;
using Munus.Conference;
using Munus.Persistence;
using Munus.Plugin.Hosting;

namespace Munus.Registration;

public sealed record SignupSwitch([property: JsonRequired] bool Enabled);
internal sealed record FormDefinition(string Title, string? Description, TemplateField[] Fields);
internal sealed record SaveForm(int Version, FormDefinition Definition, bool Publish, long? ClosesAt, bool RemoveTemplate);
internal sealed record Submission(int Version, Dictionary<string, JsonElement> Values);
internal sealed record Answer(string Label, string Value, Guid? FileId, string? Key = null, string[]? Choices = null);

public static partial class RegistrationModule
{
    private static async Task<IResult> EnableAsync(Guid workspaceId, SignupSwitch input, PlatformDb db,
        ConferenceAudit audit, CancellationToken ct)
    {
        var form = await db.Set<SignupForm>().FindAsync([workspaceId], ct);
        if ((form?.Enabled ?? false) == input.Enabled) return TypedResults.NoContent();
        if (form == null) db.Add(form = new SignupForm { WorkspaceId = workspaceId });
        form.Enabled = input.Enabled;
        form.Published = false;
        if (form.DefinitionJson != null && !input.Enabled) form.Version++;
        audit.Record(workspaceId, input.Enabled ? "registration.enabled" : "registration.disabled", "registration", workspaceId);
        await db.SaveChangesAsync(ct);
        return TypedResults.NoContent();
    }

    private static async Task<IResult> StateAsync(Guid workspaceId, PlatformDb db, HttpContext http,
        WorkspaceAccess access, TimeProvider clock, CancellationToken ct)
    {
        http.Response.Headers.CacheControl = "no-store";
        var member = (await access.FindAsync(workspaceId, http.ActorId(), ct))!;
        if (!await access.HasPermissionAsync(member, Manage, ct) && !await access.HasPermissionAsync(member, Review, ct))
            return TypedResults.Forbid();
        var form = await db.Set<SignupForm>().FindAsync([workspaceId], ct);
        if (form?.Enabled != true) return TypedResults.Ok(new { Enabled = false });
        var template = await db.Set<SignupFile>().Where(f => f.WorkspaceId == workspaceId && f.EntryId == null)
            .Select(f => f.Name).SingleOrDefaultAsync(ct);
        return TypedResults.Ok(new { form.Enabled, form.Published, form.Version, form.ClosesAt, form.PublicId, template,
            Expired = form.ClosesAt <= clock.GetUtcNow().ToUnixTimeMilliseconds(),
            Definition = form.DefinitionJson == null ? null : JsonSerializer.Deserialize<FormDefinition>(form.DefinitionJson, Json) });
    }

    private static async Task<IResult> SaveAsync(Guid workspaceId, HttpRequest request, PlatformDb db,
        ConferenceAudit audit, TimeProvider clock, IPluginFiles<SignupStorage> storage, CancellationToken ct)
    {
        var (input, files) = await storage.ReadFormAsync<SaveForm>(request, ct);
        if (input?.Definition is not { } definition || files == null || files.Count > 1)
            return Invalid("请检查报名表格式和空白附件。" + FileError);
        var form = (await db.Set<SignupForm>().FindAsync([workspaceId], ct))!;
        if (input.Version != form.Version) return Conflict("表单已变更，请刷新后再编辑。");
        if (string.IsNullOrWhiteSpace(definition.Title) || definition.Title.Length > 100 ||
            definition.Description?.Length > 4000 || definition.Fields is not { Length: > 0 and <= 40 })
            return Invalid("请填写标题、最多 4000 字的说明和 1–40 个字段。");
        if (TemplateDefinition.ValidateFields(definition.Fields, new(StringComparer.OrdinalIgnoreCase), true) is { } error)
            return Invalid(error);
        if (definition.Fields.Any(f => !Regex.IsMatch(f.Key, @"^[a-zA-Z][a-zA-Z0-9_-]*$") ||
                f.Key.Equals("data", StringComparison.OrdinalIgnoreCase)) ||
            definition.Fields.Select(f => f.Label.Trim()).Distinct().Count() != definition.Fields.Length)
            return Invalid("字段名称不能重复，标识请使用字母开头的英文、数字、横线或下划线。");
        if (input.ClosesAt is < 0 or > 253402300799999 || input.Publish && input.ClosesAt <= clock.GetUtcNow().ToUnixTimeMilliseconds())
            return Invalid("请设置未来的截止时间。");
        if (input.RemoveTemplate || files.Count > 0)
        {
            var previous = db.Set<SignupFile>().Where(f => f.WorkspaceId == workspaceId && f.EntryId == null);
            foreach (var id in await previous.Select(f => f.Id).ToArrayAsync(ct)) storage.TrackRemoval(workspaceId, id);
            await previous.ExecuteDeleteAsync(ct);
        }
        if (files.Count == 1)
        {
            var file = await ReadFileAsync(files[0], workspaceId, null, storage, ct);
            if (file == null) return Invalid(FileError);
            if (!await storage.HasRoomAsync(workspaceId, file.Size, ct)) return Invalid("本会报名附件已达容量上限。");
            db.Add(file);
        }
        form.DefinitionJson = JsonSerializer.Serialize(definition, Json);
        form.ClosesAt = input.ClosesAt;
        form.Published = input.Publish;
        form.Version++;
        audit.Record(workspaceId, input.Publish ? "registration.published" : "registration.saved", "registration", workspaceId,
            details: new { form.Version });
        await db.SaveChangesAsync(ct);
        return TypedResults.NoContent();
    }

    private static Task<SignupForm?> OpenForm(PlatformDb db, Guid publicId, TimeProvider clock, CancellationToken ct)
    {
        var now = clock.GetUtcNow().ToUnixTimeMilliseconds();
        return db.Set<SignupForm>().AsNoTracking().SingleOrDefaultAsync(f => f.PublicId == publicId && f.Enabled &&
            f.Published && (f.ClosesAt == null || f.ClosesAt > now), ct);
    }

    private static async Task<IResult> PublicAsync(Guid publicId, HttpContext http, PlatformDb db, TimeProvider clock,
        CancellationToken ct)
    {
        http.Response.Headers.CacheControl = "no-store";
        var form = await OpenForm(db, publicId, clock, ct);
        if (form == null) return TypedResults.NotFound();
        var template = await db.Set<SignupFile>().Where(f => f.WorkspaceId == form.WorkspaceId && f.EntryId == null)
            .Select(f => f.Name).SingleOrDefaultAsync(ct);
        var meeting = await db.Workspaces.Where(w => w.Id == form.WorkspaceId).Select(w => w.Name).SingleAsync(ct);
        return TypedResults.Ok(new { meeting, form.Version, form.ClosesAt, template,
            Definition = JsonSerializer.Deserialize<FormDefinition>(form.DefinitionJson!, Json) });
    }

    private static async Task<IResult> TemplateAsync(Guid publicId, HttpContext http, PlatformDb db, TimeProvider clock,
        IPluginFiles<SignupStorage> storage, CancellationToken ct)
    {
        var form = await OpenForm(db, publicId, clock, ct);
        if (form == null) return TypedResults.NotFound();
        return FileResult(http, storage, await db.Set<SignupFile>().AsNoTracking()
            .SingleOrDefaultAsync(f => f.WorkspaceId == form.WorkspaceId && f.EntryId == null, ct));
    }

    private static async Task<IResult> SubmitAsync(Guid publicId, HttpRequest request, PlatformDb db, TimeProvider clock,
        IPluginFiles<SignupStorage> storage, CancellationToken ct)
    {
        if (await OpenForm(db, publicId, clock, ct) == null) return TypedResults.NotFound();
        var (input, files) = await storage.ReadFormAsync<Submission>(request, ct);
        if (input?.Values is not { } values || files == null) return Invalid("提交格式有误。" + FileError);
        // Acquire the write lock only after the upload. Shutdown unpublishes all forms in its transaction.
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var form = await OpenForm(db, publicId, clock, ct);
        if (form == null) return TypedResults.NotFound();
        if (input.Version != form.Version) return Conflict("报名表已更新，请刷新后重新填写。");
        var fields = JsonSerializer.Deserialize<FormDefinition>(form.DefinitionJson!, Json)!.Fields;
        if (values.Keys.Except(fields.Where(f => f.Kind != "file").Select(f => f.Key)).Any() ||
            files.Any(file => !fields.Any(f => f.Kind == "file" && f.Key == file.Name)) ||
            files.Select(f => f.Name).Distinct().Count() != files.Count)
            return Invalid("请检查字段和附件是否与报名表一致。");
        var workspaceId = form.WorkspaceId;
        if (await db.Set<SignupEntry>().CountAsync(e => e.WorkspaceId == workspaceId, ct) >= 5000 ||
            !await storage.HasRoomAsync(workspaceId, files.Sum(f => f.Length), ct))
            return Invalid("本会报名容量已满，请联系主办方。");
        var id = Guid.NewGuid();
        var answers = new List<Answer>();
        foreach (var field in fields)
        {
            if (field.Kind == "file")
            {
                var upload = files.GetFile(field.Key);
                if (upload == null && field.Required) return Invalid($"请上传「{field.Label}」。");
                if (upload == null) continue;
                var file = await ReadFileAsync(upload, workspaceId, id, storage, ct);
                if (file == null) return Invalid(FileError);
                db.Add(file);
                answers.Add(new(field.Label, file.Name, file.Id, field.Key));
            }
            else
            {
                values.TryGetValue(field.Key, out var value);
                if (TemplateDefinition.ReadValue(field, value, out var result) is { } error) return Invalid(error);
                if (result.Length > 5000) return Invalid($"「{field.Label}」最多 5000 字。");
                var choices = field.Kind == "multiselect" && value.ValueKind == JsonValueKind.Array
                    ? value.EnumerateArray().Select(v => v.GetString()!).Distinct().ToArray() : null;
                answers.Add(new(field.Label, result, null, field.Key, choices));
            }
        }
        if (answers.All(a => a.Value.Length == 0) || answers.Sum(a => a.Value.Length) > 10000)
            return Invalid("请至少填写一项，全部答案合计不超过 10000 字。");
        db.Add(new SignupEntry { Id = id, WorkspaceId = workspaceId, Version = form.Version,
            SubmittedAt = clock.GetUtcNow().ToUnixTimeMilliseconds(), AnswersJson = JsonSerializer.Serialize(answers, Json) });
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return TypedResults.Ok(new { Receipt = id });
    }
}
