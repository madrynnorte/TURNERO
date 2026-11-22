export type SummaryBooking = {
  clientName: string;
  startsAt: string;
  endsAt: string;
  status: string;
  paymentMode: string;
  finalPrice: number;
  courtName: string;
  paid: number;
  balance: number;
};

const amount = new Intl.NumberFormat("es-AR", {
  style: "currency",
  currency: "ARS",
  maximumFractionDigits: 0,
});
const localDate = (iso: string) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
const localTime = (iso: string) =>
  new Intl.DateTimeFormat("es-AR", {
    timeZone: "America/Argentina/Buenos_Aires",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));

export function operatingSummary(bookings: SummaryBooking[]) {
  const active = bookings
    .filter((item) => item.status !== "cancelado")
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  const groups = new Map<string, SummaryBooking[]>();
  for (const booking of active) {
    const key = localDate(booking.startsAt);
    groups.set(key, [...(groups.get(key) ?? []), booking]);
  }
  const hours = active.reduce(
    (total, booking) =>
      total +
      (Date.parse(booking.endsAt) - Date.parse(booking.startsAt)) / 3600000,
    0,
  );
  const scheduled = active.reduce(
    (total, booking) => total + booking.finalPrice,
    0,
  );
  const pending = active.reduce((total, booking) => total + booking.balance, 0);
  const lines: string[] = [];
  for (const entries of groups.values()) {
    lines.push(
      new Intl.DateTimeFormat("es-AR", {
        timeZone: "America/Argentina/Buenos_Aires",
        weekday: "long",
        day: "numeric",
        month: "short",
      }).format(new Date(entries[0].startsAt)),
    );
    for (const booking of entries) {
      const mode =
        booking.paymentMode === "mensual"
          ? "abono mensual"
          : booking.paymentMode === "bonificado"
            ? "bonificado"
            : amount.format(booking.finalPrice);
      lines.push(
        `${localTime(booking.startsAt)} a ${localTime(booking.endsAt)} · ${booking.clientName} · ${booking.courtName} (${mode})`,
      );
    }
    lines.push("");
  }
  lines.push(
    `Total de horas: ${new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 }).format(hours)} h`,
    `Importe de los turnos: ${amount.format(scheduled)}`,
    `Pendiente de cobro de esos turnos: ${amount.format(pending)}`,
    "Los abonos se cobran aparte. El importe de la agenda no representa dinero recibido.",
  );
  return {
    text: lines.join("\n"),
    hours,
    scheduled,
    pending,
    count: active.length,
  };
}
