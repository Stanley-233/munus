using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Munus.Persistence;

namespace Munus.Conference;

public sealed record TemplateField(string Key, string Label, string Kind, bool Required,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string[]? Options,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Description = null);

public sealed record TemplateDefinition(string Name, string TitleMode,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? TitlePattern, TemplateField[] Fields,
    bool AllowAttachments = false)
{
    internal static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private static readonly Regex Token = new(@"\{([^{}]+)\}");
    private string CanonicalTitlePattern() => Regex.Replace(TitlePattern ?? "", @"field\{([0-9]+)\}", m =>
        Fields.Any(f => f.Key == m.Groups[1].Value) ? m.Value : "{field" + m.Groups[1].Value + "}");

    internal string? Validate()
    {
        if (string.IsNullOrWhiteSpace(Name) || Name.Length > 100 || Fields is not { Length: > 0 and <= 40 })
            return "请填写模板名称并设置 1–40 个字段。";
        var keys = new HashSet<string>(StringComparer.Ordinal) { "席位", "席位简称", "会期" };
        if (ValidateFields(Fields, keys) is { } error) return error;
        if (TitleMode == "manual") return string.IsNullOrEmpty(TitlePattern) ? null : "手填标题无需设置格式。";
        var pattern = CanonicalTitlePattern();
        if (TitleMode is not ("suggested" or "fixed") || string.IsNullOrWhiteSpace(TitlePattern) || TitlePattern.Length > 250 ||
            Token.Replace(pattern, "").IndexOfAny(['{','}']) >= 0 ||
            Token.Matches(pattern).Any(m => !keys.Contains(m.Groups[1].Value))) return "标题格式包含无效的字段，请使用 {席位}、{席位简称}、{会期} 或字段标识。";
        return null;
    }

    internal (string? Error, string Title, string Content) Render(Dictionary<string, JsonElement>? values,
        string? manualTitle, string seat, string? seatShortName, string round)
    {
        values ??= [];
        var displayed = new Dictionary<string, string> { ["席位"] = seat, ["席位简称"] = seatShortName ?? seat, ["会期"] = round };
        if (values.Keys.Except(Fields.Select(f => f.Key)).Any()) return ("提交中包含模板以外的字段。", "", "");
        var lines = new List<string>();
        foreach (var f in Fields)
        {
            values.TryGetValue(f.Key, out var value);
            if (ReadValue(f, value, out var result) is { } error) return (error, "", "");
            displayed[f.Key] = result;
            if (result.Length > 0) lines.Add($"{f.Label}：{result}");
        }
        var title = TitleMode == "manual" || (TitleMode == "suggested" && !string.IsNullOrWhiteSpace(manualTitle))
            ? manualTitle?.Trim() ?? "" : Token.Replace(CanonicalTitlePattern(), m => displayed[m.Groups[1].Value]).Trim();
        var content = string.Join("\n", lines);
        if (title.Length is < 1 or > 250 || content.Length is < 1 or > 100000)
            return ("标题需为 1–250 字符，填写后的正文需为 1–100000 字符。", "", "");
        return (null, title, content);
    }

    public static string? ValidateFields(TemplateField[] fields, HashSet<string> keys, bool allowFiles = false)
    {
        foreach (var field in fields)
        {
            if (field == null || string.IsNullOrWhiteSpace(field.Key) || field.Key.Length > 60 ||
                field.Key.Trim() != field.Key || field.Key.IndexOfAny(['{', '}', '\n', '\r']) >= 0 || !keys.Add(field.Key) ||
                string.IsNullOrWhiteSpace(field.Label) || field.Label.Length > 100)
                return "字段标识必须唯一，且不能使用保留名称「席位」「席位简称」或「会期」。请填写字段名称。";
            if (field.Description?.Length > 1000) return $"「{field.Label}」的填写说明最多 1000 字符。";
            if (!(allowFiles && field.Kind == "file") && field.Kind is not ("text" or "textarea" or "select" or "multiselect")) return "未知的字段类型。";
            var options = field.Options ?? [];
            if (field.Kind is "select" or "multiselect")
            {
                if (options.Length is < 1 or > 100 || options.Any(o => string.IsNullOrWhiteSpace(o) || o.Length > 150) ||
                    options.Distinct().Count() != options.Length) return "选择字段需要 1–100 个不重复的选项。";
            }
            else if (options.Length > 0) return "只有选择字段可以设置选项。";
        }
        return null;
    }

    public static string? ReadValue(TemplateField f, JsonElement value, out string result)
    {
        result = "";
        if (value.ValueKind is not (JsonValueKind.Null or JsonValueKind.Undefined))
        {
            if (f.Kind == "multiselect")
            {
                if (value.ValueKind != JsonValueKind.Array || value.GetArrayLength() > f.Options!.Length ||
                    value.EnumerateArray().Any(v => v.ValueKind != JsonValueKind.String || !f.Options.Contains(v.GetString())))
                    return $"「{f.Label}」包含无效选项。";
                result = string.Join("、", value.EnumerateArray().Select(v => v.GetString()).Distinct());
            }
            else
            {
                if (value.ValueKind != JsonValueKind.String) return $"请检查「{f.Label}」的格式。";
                result = value.GetString()!.Trim();
                if (f.Kind == "select" && result.Length > 0 && !f.Options!.Contains(result))
                    return $"「{f.Label}」包含无效选项。";
            }
        }
        if (f.Required && result.Length == 0) return $"请填写「{f.Label}」。";
        return null;
    }

    internal static TemplateDefinition Read(TemplateVersion version) =>
        JsonSerializer.Deserialize<TemplateDefinition>(version.DefinitionJson, Json)!;
}
