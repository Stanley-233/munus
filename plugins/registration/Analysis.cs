using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Munus.Authorization;
using Munus.Conference;
using Munus.Persistence;

namespace Munus.Registration;

public sealed record RegistrationAnalysis(string[] Fields, string? Mode, string? Decision, int? Version,
    int? Offset, int? Limit);

public static partial class RegistrationModule
{
    private static async Task<IResult> AnalyzeAsync(Guid workspaceId, RegistrationAnalysis input, PlatformDb db,
        ConferenceAudit audit, CancellationToken ct)
    {
        if (input.Fields is not { Length: >= 1 and <= 8 } || input.Mode is not (null or "counts" or "rows" or "cross") ||
            input.Decision is not (null or "pending" or "accepted" or "rejected") ||
            input.Version is <= 0 || input.Offset is < 0 || input.Limit is < 1 or > 30)
            return Invalid("请选择 1–8 个字段、有效的分析方式和筛选条件。");
        var form = await db.Set<SignupForm>().FindAsync([workspaceId], ct);
        if (form?.DefinitionJson == null) return Conflict("请先保存报名表。");
        var definition = JsonSerializer.Deserialize<FormDefinition>(form.DefinitionJson, Json)!;
        var fields = new List<TemplateField>();
        foreach (var key in input.Fields)
        {
            var field = definition.Fields.FirstOrDefault(f => f.Key == key) ?? definition.Fields.FirstOrDefault(f => f.Label == key);
            if (field == null || field.Kind == "file" || fields.Contains(field))
                return Invalid("请根据当前表单选择不重复的非附件字段，优先使用字段标识。");
            fields.Add(field);
        }
        if (input.Mode == "cross" && fields.Count != 2) return Invalid("交叉统计需要两个字段。");
        var query = db.Set<SignupEntry>().Where(e => e.WorkspaceId == workspaceId);
        if (input.Decision != null) query = query.Where(e => e.Decision == input.Decision);
        if (input.Version.HasValue) query = query.Where(e => e.Version == input.Version);
        var total = await query.CountAsync(ct);
        var offset = input.Offset ?? 0;
        var limit = input.Limit ?? 15;
        if (input.Mode == "rows")
            query = query.OrderBy(e => e.SubmittedAt).ThenBy(e => e.Id).Skip(offset).Take(limit);

        var rows = new List<object>();
        var groups = fields.Select(_ => new Dictionary<string, int>()).ToArray();
        var missing = new int[fields.Count];
        var pairs = new Dictionary<(string First, string Second), int>();
        var legacy = 0;
        var chars = 0;
        await foreach (var entry in query.Select(e => new { e.AnswersJson, e.Decision, e.Version }).AsAsyncEnumerable().WithCancellation(ct))
        {
            var answers = JsonSerializer.Deserialize<Answer[]>(entry.AnswersJson, Json)!;
            if (answers.Any(a => a.Key == null)) legacy++;
            var values = new Dictionary<string, string[]>();
            for (var i = 0; i < fields.Count; i++)
            {
                var field = fields[i];
                var answer = answers.FirstOrDefault(a => a.FileId == null &&
                    (a.Key == field.Key || (a.Key == null && a.Label == field.Label)));
                // Pre-key submissions stored only the rendered text. Do not guess at
                // delimiters in old option names or join renamed fields by position.
                string[] items = answer?.Choices ?? (string.IsNullOrEmpty(answer?.Value) ? [] : [answer.Value]);
                values[field.Key] = items;
                if (items.Length == 0) missing[i]++;
                if (input.Mode != "rows")
                    foreach (var item in items) groups[i][item] = groups[i].GetValueOrDefault(item) + 1;
            }
            if (input.Mode == "rows")
            {
                rows.Add(new { entry.Decision, entry.Version, Values = values });
                chars += values.Values.Sum(items => items.Sum(s => s.Length));
                if (chars >= 12000) break;
            }
            else if (input.Mode == "cross")
            {
                var first = values[fields[0].Key];
                var second = values[fields[1].Key];
                if (first.Length * second.Length > 100 || pairs.Count > 10000)
                    return Invalid("交叉组合过多，请缩小范围或改为分字段统计。");
                foreach (var a in first)
                    foreach (var b in second) pairs[(a, b)] = pairs.GetValueOrDefault((a, b)) + 1;
            }
        }
        var columns = fields.Select(f => new { f.Key, f.Label, f.Kind }).ToArray();
        audit.Record(workspaceId, "registration.analyzed", "registration", workspaceId,
            details: new { Mode = input.Mode ?? "counts", Fields = fields.Select(f => f.Key), input.Decision, input.Version });
        await db.SaveChangesAsync(ct);
        if (input.Mode == "rows")
            return TypedResults.Ok(new { total, columns, legacy, rows,
                NextOffset = offset + rows.Count < total ? (int?)(offset + rows.Count) : null });

        // Keep long free responses from consuming the entire model context.
        // Return whole categories only. Distinct tells the caller what was omitted.
        var budget = 12000 / (fields.Count + (input.Mode == "cross" ? 1 : 0));
        var counts = fields.Select((f, i) => new
        {
            f.Key, f.Label, Missing = missing[i], Distinct = groups[i].Count,
            Items = Top(groups[i], value => value.Length, budget).Select(x => new { Value = x.Key, Count = x.Value })
        });
        var cross = Top(pairs, pair => pair.First.Length + pair.Second.Length, budget)
            .Select(p => new { p.Key.First, p.Key.Second, Count = p.Value });
        return TypedResults.Ok(new { total, legacy, counts, cross, DistinctPairs = pairs.Count });
    }

    private static IEnumerable<KeyValuePair<T, int>> Top<T>(Dictionary<T, int> groups, Func<T, int> length, int budget)
        where T : notnull
    {
        foreach (var item in groups.OrderByDescending(x => x.Value).ThenBy(x => x.Key).Take(100))
        {
            budget -= length(item.Key);
            if (budget < 0) yield break;
            yield return item;
        }
    }
}
