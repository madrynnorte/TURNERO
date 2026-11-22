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
