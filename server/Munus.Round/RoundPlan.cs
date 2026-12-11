using System.Text.Json;
using Munus.Persistence;

namespace Munus.Round;

public sealed record PlanStep(string Key, string Name, string? Task, int? DurationSeconds, string Intake, Guid[]? TemplateIds);
public sealed record RoundLoop(string FirstKey, string LastKey, int? Cycles);
public sealed record PublishPlan(int ExpectedVersion, PlanStep[] Steps, RoundLoop? Loop);
public sealed record ControlRound(int ExpectedVersion, string Action, int? Seconds);
public sealed record AdvanceRoundRequest(Guid? PreviousRoundId, string? Name);

internal static class RoundPlan
{
    internal static readonly JsonSerializerOptions Json = JsonSerializerOptions.Web;
    internal static PlanStep[] Steps(RoundSchedule schedule) =>
        JsonSerializer.Deserialize<PlanStep[]>(schedule.StepsJson, Json)!;
    internal static PlanStep? Snapshot(string? json) =>
        json == null ? null : JsonSerializer.Deserialize<PlanStep>(json, Json);
    internal static RoundLoop? Loop(RoundSchedule schedule) =>
        schedule.LoopJson == null ? null : JsonSerializer.Deserialize<RoundLoop>(schedule.LoopJson, Json);
    internal static int LockedCount(RoundSchedule schedule, PlanStep[] steps)
    {
        if (schedule.CurrentRoundId == null) return 0;
        if (schedule.CycleNumber > 1 && Loop(schedule) is { } loop)
            return Math.Max(schedule.Position, Array.FindIndex(steps, s => s.Key == loop.LastKey)) + 1;
        return schedule.Position + 1;
    }
    internal static string Encode<T>(T value) => JsonSerializer.Serialize(value, Json);

    internal static string? Validate(PlanStep[]? steps, RoundLoop? loop)
    {
        if (steps == null || steps.Length > 1000) return "计划最多包含 1000 个回合。";
        var keys = new HashSet<string>();
        foreach (var step in steps)
        {
            if (step == null || string.IsNullOrWhiteSpace(step.Key) || step.Key.Length > 100 || !keys.Add(step.Key))
                return "每个计划项需要唯一且稳定的标识。";
            if (string.IsNullOrWhiteSpace(step.Name) || step.Name.Length > 100 || step.Task?.Length > 20000)
                return "请填写回合名称（最多 100 字），任务说明最多 20000 字。";
            if (step.DurationSeconds is <= 0) return "自动推进时长必须是正整数秒。";
            if (step.Intake is not ("all" or "closed" or "templates")) return "未知的指令提交规则。";
            if ((step.Intake == "templates") != (step.TemplateIds is { Length: > 0 }))
                return "仅在限定指令模板时选择一个或多个模板。";
        }
        if (loop != null)
        {
            var first = Array.FindIndex(steps, s => s.Key == loop.FirstKey);
            if (first < 0 || Array.FindIndex(steps, s => s.Key == loop.LastKey) < first)
                return "循环起点和终点必须是按顺序排列的计划项。";
            if (loop.Cycles is <= 0) return "循环总轮数必须为正整数。";
        }
        return null;
    }
}
