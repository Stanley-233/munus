namespace Munus.Time;

/// <summary>A civil date on the conference's proleptic Gregorian calendar.</summary>
public sealed record SimulationDate(string Era, int Year, int Month, int Day,
    int Hour = 0, int Minute = 0, int Second = 0, int Millisecond = 0)
{
    // The Gregorian calendar repeats every 400 years. Use 2000–2399 as a
    // representative cycle so that DateTimeOffset never has to store a BCE year.
    private const long CycleMs = 146097L * 86_400_000;
    private static readonly long CycleOrigin = new DateTimeOffset(2000, 1, 1, 0, 0, 0, TimeSpan.Zero).ToUnixTimeMilliseconds();
    internal const long LimitMs = 8_640_000_000_000_000; // ECMAScript Date range

    public bool TryGetMilliseconds(out long milliseconds)
    {
        milliseconds = 0;
        if (Era is not ("BCE" or "CE") || Year is < 1 or > 275761 || Month is < 1 or > 12
            || Hour is < 0 or > 23 || Minute is < 0 or > 59 || Second is < 0 or > 59
            || Millisecond is < 0 or > 999) return false;

        int year = Era == "BCE" ? 1 - Year : Year;
        int cycle = (int)FloorDiv(year - 2000, 400);
        int mappedYear = year - cycle * 400;
        if (Day < 1 || Day > DateTime.DaysInMonth(mappedYear, Month)) return false;
        var date = new DateTimeOffset(mappedYear, Month, Day, Hour, Minute, Second, Millisecond, TimeSpan.Zero);
        milliseconds = date.ToUnixTimeMilliseconds() + cycle * CycleMs;
        return milliseconds is >= -LimitMs and <= LimitMs;
    }

    public static SimulationDate FromMilliseconds(long milliseconds)
    {
        if (milliseconds is < -LimitMs or > LimitMs) throw new ArgumentOutOfRangeException(nameof(milliseconds));
        long cycle = FloorDiv(milliseconds - CycleOrigin, CycleMs);
        var date = DateTimeOffset.FromUnixTimeMilliseconds(milliseconds - cycle * CycleMs);
        int year = date.Year + (int)cycle * 400;
        return new(year <= 0 ? "BCE" : "CE", year <= 0 ? 1 - year : year, date.Month, date.Day,
            date.Hour, date.Minute, date.Second, date.Millisecond);
    }

    private static long FloorDiv(long value, long divisor) =>
        value / divisor - (value % divisor < 0 ? 1 : 0);
}
