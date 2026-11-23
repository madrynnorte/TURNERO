import { and, asc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { auditLog, payments, reservations } from "@/db/schema";
import { requireApiUser } from "@/lib/auth";

export async function GET(request: Request) {
  const auth = await requireApiUser();
  if ("error" in auth) return auth.error;
  const reservationId = new URL(request.url).searchParams.get("reservationId");
  if (!reservationId)
    return Response.json({ error: "Falta la reserva." }, { status: 400 });
  const rows = await getDb()
    .select()
    .from(payments)
    .where(eq(payments.reservationId, reservationId))
    .orderBy(asc(payments.paidAt));
  return Response.json({ payments: rows });
}
export async function POST(request: Request) {
  const auth = await requireApiUser(["administrador", "encargado"]);
  if ("error" in auth) return auth.error;
  const payload = (await request.json()) as Record<string, unknown>;
  const amount = Number(payload.amount ?? 0);
  const monthlyLabel = String(payload.monthlyLabel ?? "")
    .trim()
    .slice(0, 120);
  const targets = [
    payload.reservationId,
    payload.seriesId,
    monthlyLabel,
  ].filter(Boolean).length;
  if (
    !Number.isFinite(amount) ||
    !(amount > 0) ||
    amount > 1e10 ||
    targets !== 1
  )
    return Response.json(
      { error: "Indicá el importe y una reserva, abono o ingreso mensual." },
      { status: 400 },
    );
  if (
    (payload.seriesId || monthlyLabel) &&
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(String(payload.period ?? ""))
  )
    return Response.json(
      { error: "Indicá el período del abono." },
      { status: 400 },
    );
  const method = String(payload.method ?? "efectivo");
  const recipient = payload.recipient ? String(payload.recipient) : null;
  const paymentKind = String(payload.paymentKind ?? "pago");
  const paidAt = new Date(String(payload.paidAt ?? new Date().toISOString()));
  const requestId = payload.requestId ? String(payload.requestId) : null;
  if (
    (recipient !== null &&
      !["madryn_norte", "buffet_madryn_norte"].includes(recipient)) ||
    !["pago", "seña", "saldo", "mensual"].includes(paymentKind) ||
    !["efectivo", "mercado_pago", "transferencia", "otro"].includes(method) ||
    !Number.isFinite(paidAt.getTime()) ||
    (requestId && !/^[0-9a-f-]{36}$/i.test(requestId))
  )
    return Response.json(
      { error: "Revisá fecha y medio de cobro." },
      { status: 400 },
    );
  const row = {
    id: requestId ?? crypto.randomUUID(),
    reservationId: payload.reservationId ? String(payload.reservationId) : null,
    seriesId: payload.seriesId ? String(payload.seriesId) : null,
    period: payload.period ? String(payload.period) : null,
    monthlyLabel: monthlyLabel || null,
    recipient,
    paymentKind,
    amount: Math.round(amount * 100) / 100,
    method,
    paidAt: paidAt.toISOString(),
    notes: String(payload.notes ?? ""),
    createdBy: auth.user.id,
  };
  const db = getDb();
  const replay = async () => {
    const [existing] = await db
      .select()
      .from(payments)
      .where(eq(payments.id, row.id))
      .limit(1);
    return existing &&
      existing.createdBy === auth.user.id &&
      existing.amount === row.amount &&
      existing.reservationId === row.reservationId &&
      existing.seriesId === row.seriesId &&
      existing.monthlyLabel === row.monthlyLabel &&
      existing.period === row.period &&
      existing.method === row.method &&
      existing.recipient === row.recipient &&
      existing.paymentKind === row.paymentKind &&
      existing.paidAt === row.paidAt
      ? existing
      : null;
  };
  if (requestId) {
    const previous = await replay();
    if (previous) return Response.json({ payment: previous });
  }
  if (row.reservationId) {
    const [booking] = await db
      .select()
      .from(reservations)
      .where(eq(reservations.id, row.reservationId))
      .limit(1);
    if (
      !booking ||
      booking.status === "cancelado" ||
      booking.paymentMode === "mensual"
    )
      return Response.json(
        {
          error:
            "La reserva no admite un cobro individual. Revisá la reserva o registrá el abono.",
        },
        { status: 400 },
      );
  }
  if (row.seriesId) {
    const [booking] = await db
      .select({ id: reservations.id })
      .from(reservations)
      .where(
        and(
          eq(reservations.seriesId, row.seriesId),
          eq(reservations.paymentMode, "mensual"),
        ),
      )
      .limit(1);
    if (!booking)
      return Response.json({ error: "Abono inexistente." }, { status: 400 });
  }
  if (row.seriesId && row.period) {
    const [existing] = await db
      .select({ id: payments.id })
      .from(payments)
      .where(
        and(
          eq(payments.seriesId, row.seriesId),
          eq(payments.period, row.period),
        ),
      )
      .limit(1);
    if (existing)
      return Response.json(
        { error: "Ese abono ya tiene un pago registrado para el período." },
        { status: 409 },
      );
  }
  try {
    await db.insert(payments).values(row);
  } catch {
    const previous = requestId ? await replay() : null;
    if (previous) return Response.json({ payment: previous });
    return Response.json(
      { error: "No se pudo guardar el cobro. Actualizá antes de reintentar." },
      { status: 409 },
    );
  }
  await db.insert(auditLog).values({
    id: crypto.randomUUID(),
    entityType: "payment",
    entityId: row.id,
    action: "create",
    afterJson: JSON.stringify(row),
    userId: auth.user.id,
  });
  return Response.json({ payment: row }, { status: 201 });
}
