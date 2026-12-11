using Microsoft.EntityFrameworkCore;
using Munus.Persistence;

namespace Munus.Round;

public static class RoundRuntime
{
    public static Task<bool> ExistsAsync(PlatformDb db, Guid conferenceId, Guid? roundId, CancellationToken ct) =>
        roundId == null ? Task.FromResult(true) : db.Rounds.AnyAsync(r => r.ConferenceId == conferenceId && r.Id == roundId, ct);

    public static IQueryable<ConferenceRound> Current(PlatformDb db, Guid conferenceId) =>
        db.Rounds.Where(r => r.ConferenceId == conferenceId).OrderByDescending(r => r.Number).Take(1)
            .Where(r => !db.RoundSchedules.Any(s => s.ConferenceId == conferenceId &&
                (s.Status == "manual" ? r.PlanStepJson != null : s.CurrentRoundId != r.Id)));

    public static async Task<string?> SubmissionErrorAsync(PlatformDb db, Guid conferenceId, Guid? templateId, long now, CancellationToken ct)
    {
        var state = await db.RoundSchedules.Where(s => s.ConferenceId == conferenceId)
            .Select(s => new { s.Status, s.DeadlineMs, Step = db.Rounds
                .Where(r => r.ConferenceId == conferenceId && r.Id == s.CurrentRoundId)
                .Select(r => r.PlanStepJson).FirstOrDefault() }).SingleOrDefaultAsync(ct);
        if (state == null || state.Status == "manual") return null;
        if (state.DeadlineMs <= now) return "当前回合已到期，请刷新后提交。";
        if (RoundPlan.Snapshot(state.Step) is not { } step) return "当前没有开放指令提交的回合。";
        return step.Intake switch
        {
            "closed" => "当前回合已关闭指令提交。",
            "templates" when templateId == null || !step.TemplateIds!.Contains(templateId.Value) => "当前回合未开放此指令模板。",
            _ => null
        };
    }

    internal static async Task<ConferenceRound> AppendAsync(PlatformDb db, Guid conferenceId, long now, string? name,
        PlanStep? step, CancellationToken ct, int? cycleNumber = null)
    {
        var number = (await db.Rounds.Where(r => r.ConferenceId == conferenceId).MaxAsync(r => (int?)r.Number, ct) ?? 0) + 1;
        var round = new ConferenceRound(conferenceId, Guid.NewGuid(), number, name ?? $"第 {number} 会期", now)
        { PlanStepJson = step == null ? null : RoundPlan.Encode(step), CycleNumber = cycleNumber };
        db.Rounds.Add(round);
        return round;
    }

    internal static async Task AdvanceAsync(PlatformDb db, RoundSchedule schedule, long now, CancellationToken ct, bool exitLoop = false)
    {
        var steps = RoundPlan.Steps(schedule);
        var next = schedule.Position + 1;
        int? cycle = null;
        if (RoundPlan.Loop(schedule) is { } loop)
        {
            var first = Array.FindIndex(steps, s => s.Key == loop.FirstKey);
            var last = Array.FindIndex(steps, s => s.Key == loop.LastKey);
            if (exitLoop) next = last + 1;
            else if (schedule.Position == last && (loop.Cycles == null || schedule.CycleNumber < loop.Cycles))
                next = first;
            if (next == first) schedule.CycleNumber++;
            if (next >= first && next <= last) cycle = schedule.CycleNumber;
        }
        if (next >= steps.Length)
        {
            Finish(schedule);
            return;
        }
        var step = steps[next];
        var name = cycle == null ? step.Name : $"第 {cycle} 轮 · {step.Name}";
        var round = await AppendAsync(db, schedule.ConferenceId, now, name, step, ct, cycle);
        schedule.Position = next;
        schedule.CurrentRoundId = round.Id;
        schedule.Status = "running";
        schedule.DeadlineMs = step.DurationSeconds is int seconds ? now + seconds * 1000L : null;
        schedule.RemainingMs = null;
        schedule.Version++;
    }

    internal static void Finish(RoundSchedule schedule)
    {
        schedule.Status = "completed";
        schedule.CurrentRoundId = null;
        schedule.DeadlineMs = null;
        schedule.RemainingMs = null;
        schedule.Version++;
    }
}
