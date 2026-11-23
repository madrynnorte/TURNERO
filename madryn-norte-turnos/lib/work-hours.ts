export function overlapHours(
  startsAt: string,
  endsAt: string,
  from: number,
  to: number,
) {
  return (
    Math.max(
      0,
      Math.min(Date.parse(endsAt), to) - Math.max(Date.parse(startsAt), from),
    ) / 3600000
  );
}

type WorkInterval = {
  id: string;
  staffId: string;
  startsAt: string;
  endsAt: string;
};

// Attribute each minute once per person, in chronological order. The original
// logs remain intact so both simultaneous reservations can still be inspected.
export function creditedHours(
  logs: WorkInterval[],
  from = -Infinity,
  to = Infinity,
) {
  const hours = new Map<string, number>();
  const coveredUntil = new Map<string, number>();
  const sorted = [...logs].sort(
    (a, b) =>
      Date.parse(a.startsAt) - Date.parse(b.startsAt) ||
      Date.parse(a.endsAt) - Date.parse(b.endsAt) ||
      a.id.localeCompare(b.id),
  );
  for (const log of sorted) {
    const start = Math.max(Date.parse(log.startsAt), from);
    const end = Math.min(Date.parse(log.endsAt), to);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      hours.set(log.id, 0);
      continue;
    }
    const previous = coveredUntil.get(log.staffId) ?? -Infinity;
    hours.set(log.id, Math.max(0, end - Math.max(start, previous)) / 3600000);
    coveredUntil.set(log.staffId, Math.max(previous, end));
  }
  return hours;
}

export function totalStaffHours(
  logs: WorkInterval[],
  from = -Infinity,
  to = Infinity,
) {
  return [...creditedHours(logs, from, to).values()].reduce(
    (sum, h) => sum + h,
    0,
  );
}
