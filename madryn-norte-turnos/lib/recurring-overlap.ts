export const shiftDay = (day: string, days: number) =>
  new Date(Date.parse(day + "T12:00:00Z") + days * 86400000)
    .toISOString()
    .slice(0, 10);

export type WeeklyPattern = {
  weekday: number;
  localTime: string;
  durationMinutes: number;
  startsOn: string;
  endsOn: string | null;
};
const at = (day: string, time: string) => Date.parse(`${day}T${time}:00-03:00`);

// Weekly patterns repeat indefinitely. Only exceptions can postpone the first
// collision, so their count bounds the search without imposing a year limit.
export function firstRecurringOverlap(
  a: WeeklyPattern,
  b: WeeklyPattern,
  exceptA = new Set<string>(),
  exceptB = new Set<string>(),
) {
  let day = shiftDay(a.startsOn > b.startsOn ? a.startsOn : b.startsOn, -1);
  while (new Date(day + "T12:00:00Z").getUTCDay() !== a.weekday)
    day = shiftDay(day, 1);
  for (
    let week = 0;
    week < exceptA.size + exceptB.size + 3;
    week++, day = shiftDay(day, 7)
  ) {
    if (a.endsOn && day > a.endsOn) return null;
    if (day < a.startsOn || exceptA.has(day)) continue;
    const start = at(day, a.localTime),
      end = start + a.durationMinutes * 60000;
    for (const offset of [-1, 0, 1]) {
      const other = shiftDay(day, offset);
      if (
        other < b.startsOn ||
        (b.endsOn && other > b.endsOn) ||
        exceptB.has(other) ||
        new Date(other + "T12:00:00Z").getUTCDay() !== b.weekday
      )
        continue;
      const otherStart = at(other, b.localTime);
      if (start < otherStart + b.durationMinutes * 60000 && otherStart < end)
        return day;
    }
  }
  return null;
}
