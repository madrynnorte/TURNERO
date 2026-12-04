import { and, asc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import { getDb } from "@/db";
import {
  auditLog,
  buffetWeekly,
  buffetSales,
  courts,
  payments,
  reservations,
  users,
} from "@/db/schema";
import { requireApiUser } from "@/lib/auth";
import { weekRange } from "@/lib/report-week";
import { operatingSummary } from "@/lib/operating-summary";
import { ensureRecurring } from "@/lib/recurring-reservations";

export async function GET(request: Request) {
  const auth = await requireApiUser();
  if ("error" in auth) return auth.error;
  const range = weekRange(new URL(request.url).searchParams.get("week") ?? "");
  if (!range)
    return Response.json({ error: "Elegí una fecha válida." }, { status: 400 });
  const db = getDb();
  await ensureRecurring(range.from, range.to);
  const bookings = await db
    .select({
      id: reservations.id,
      clientName: reservations.clientName,
      startsAt: reservations.startsAt,
      endsAt: reservations.endsAt,
      status: reservations.status,
      paymentMode: reservations.paymentMode,
      finalPrice: reservations.finalPrice,
      courtName: courts.name,
      bookingTypeId: reservations.bookingTypeId,
    })
    .from(reservations)
    .innerJoin(courts, eq(courts.id, reservations.courtId))
    .where(
      and(
        isNull(reservations.deletedAt),
        gte(reservations.startsAt, range.from),
        lt(reservations.startsAt, range.to),
      ),
    )
    .orderBy(asc(reservations.startsAt));
  const received = await db
    .select({
      amount: payments.amount,
      method: payments.method,
      recipient: payments.recipient,
      seriesId: payments.seriesId,
      monthlyLabel: payments.monthlyLabel,
      reservationId: payments.reservationId,
    })
    .from(payments)
    .where(
      and(gte(payments.paidAt, range.from), lt(payments.paidAt, range.to)),
    );
  const historical = bookings.length
    ? await db
        .select({
          reservationId: payments.reservationId,
          amount: payments.amount,
        })
        .from(payments)
        .where(
          inArray(
            payments.reservationId,
            bookings.map((item) => item.id),
          ),
        )
    : [];
  const paid = new Map<string, number>();
  for (const payment of historical)
    if (payment.reservationId)
      paid.set(
        payment.reservationId,
        (paid.get(payment.reservationId) ?? 0) + payment.amount,
      );
  const summary = operatingSummary(
    bookings
      .filter((item) => item.bookingTypeId !== "type-block")
      .map((item) => ({
        ...item,
        paid: paid.get(item.id) ?? 0,
        balance: Math.max(0, item.finalPrice - (paid.get(item.id) ?? 0)),
      })),
  );
  const [buffet] = await db
    .select({
      amount: buffetWeekly.amount,
      notes: buffetWeekly.notes,
      version: buffetWeekly.version,
      updatedAt: buffetWeekly.updatedAt,
      updatedByName: users.displayName,
    })
    .from(buffetWeekly)
    .innerJoin(users, eq(users.id, buffetWeekly.updatedBy))
    .where(eq(buffetWeekly.weekStart, range.weekStart))
    .limit(1);
  const turnIncome =
    Math.round(received.reduce((sum, item) => sum + item.amount, 0) * 100) /
    100;
  const sales = await db
    .select({
      id: buffetSales.id,
      weekStart: buffetSales.weekStart,
      amount: buffetSales.amount,
      soldOn: buffetSales.soldOn,
      notes: buffetSales.notes,
      version: buffetSales.version,
      updatedAt: buffetSales.updatedAt,
      updatedByName: users.displayName,
    })
    .from(buffetSales)
    .innerJoin(users, eq(users.id, buffetSales.updatedBy))
    .where(
      and(
        eq(buffetSales.weekStart, range.weekStart),
        eq(buffetSales.voided, false),
      ),
    )
    .orderBy(asc(buffetSales.updatedAt));
  const buffetTotal =
    Math.round(
      ((buffet?.amount ?? 0) +
        sales.reduce((sum, item) => sum + item.amount, 0)) *
        100,
    ) / 100;
  const subscriptionIncome = received
    .filter(
      (item) => (item.seriesId || item.monthlyLabel) && !item.reservationId,
    )
    .reduce((sum, item) => sum + item.amount, 0);
  const methods = Object.fromEntries(
    ["efectivo", "mercado_pago", "transferencia", "otro"].map((method) => [
      method,
      received
        .filter((item) => item.method === method)
        .reduce((sum, item) => sum + item.amount, 0),
    ]),
  );
  return Response.json({
    weekStart: range.weekStart,
    summary,
    turnIncome,
    subscriptionIncome,
    methods,
    recipients: Object.fromEntries(
      ["madryn_norte", "buffet_madryn_norte", "sin_especificar"].map(
        (recipient) => [
          recipient,
          received
            .filter((p) => (p.recipient ?? "sin_especificar") === recipient)
            .reduce((sum, p) => sum + p.amount, 0),
        ],
      ),
    ),
    paymentCount: received.length,
    buffet:
      buffet || sales.length
        ? {
            ...(buffet ?? {
              notes: "",
              version: 0,
              updatedAt: sales[sales.length - 1].updatedAt,
              updatedByName: sales[sales.length - 1].updatedByName,
            }),
            amount: buffetTotal,
          }
        : null,
    buffetLegacy: buffet ?? null,
    buffetSales: sales,
    totalIncome: Math.round((turnIncome + buffetTotal) * 100) / 100,
  });
}

export async function POST(request: Request) {
  const auth = await requireApiUser(["administrador", "encargado"]);
  if ("error" in auth) return auth.error;
  const body = (await request.json().catch(() => null)) as {
    week?: string;
    amount?: unknown;
    notes?: string;
    version?: number;
  } | null;
  const range = weekRange(body?.week ?? "");
  const amount = typeof body?.amount === "number" ? body.amount : NaN;
  const version = body?.version ?? 0;
  if (
    !range ||
    !Number.isFinite(amount) ||
    amount < 0 ||
    amount > 1e10 ||
    !Number.isInteger(version) ||
    version < 0
  )
    return Response.json(
      { error: "Revisá semana e importe." },
      { status: 400 },
    );
  const db = getDb();
  const row = {
    weekStart: range.weekStart,
    amount: Math.round(amount * 100) / 100,
    notes: String(body?.notes ?? "")
      .trim()
      .slice(0, 500),
    updatedBy: auth.user.id,
    updatedAt: new Date().toISOString(),
  };
  const [before] = await db
    .select()
    .from(buffetWeekly)
    .where(eq(buffetWeekly.weekStart, range.weekStart))
    .limit(1);
  const saved =
    version === 0
      ? await db
          .insert(buffetWeekly)
          .values({ ...row, version: 1 })
          .onConflictDoNothing()
          .returning()
      : await db
          .update(buffetWeekly)
          .set({ ...row, version: sql`${buffetWeekly.version} + 1` })
          .where(
            and(
              eq(buffetWeekly.weekStart, range.weekStart),
              eq(buffetWeekly.version, version),
            ),
          )
          .returning();
  if (!saved.length)
    return Response.json(
      {
        error:
          "Otra persona actualizó esta semana. Actualizá el resumen antes de guardar.",
      },
      { status: 409 },
    );
  await db.insert(auditLog).values({
    id: crypto.randomUUID(),
    entityType: "buffet_weekly",
    entityId: range.weekStart,
    action: version ? "update" : "create",
    beforeJson: JSON.stringify(before ?? null),
    afterJson: JSON.stringify(saved[0]),
    userId: auth.user.id,
  });
  return Response.json({ buffet: saved[0] });
}
