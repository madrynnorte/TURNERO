import {
  and,
  asc,
  eq,
  gt,
  gte,
  getTableColumns,
  inArray,
  isNotNull,
  isNull,
  lt,
} from "drizzle-orm";
import { getDb } from "@/db";
import {
  bookingTypes,
  courts,
  payments,
  reservations,
  recurringRules,
  staff,
  users,
  workLogs,
} from "@/db/schema";
import { requireApiUser } from "@/lib/auth";
import { totalStaffHours } from "@/lib/work-hours";
import { ensureRecurring } from "@/lib/recurring-reservations";

export async function GET(request: Request) {
  const auth = await requireApiUser();
  if ("error" in auth) return auth.error;
  const url = new URL(request.url);
  const from =
    url.searchParams.get("from") ??
    new Date(Date.now() - 7 * 86400000).toISOString();
  const to =
    url.searchParams.get("to") ??
    new Date(Date.now() + 14 * 86400000).toISOString();
  const db = getDb();
  if (
    !Number.isFinite(Date.parse(from)) ||
    !Number.isFinite(Date.parse(to)) ||
    Date.parse(to) <= Date.parse(from) ||
    Date.parse(to) - Date.parse(from) > 92 * 86400000
  )
    return Response.json(
      { error: "Elegí un rango de hasta 92 días." },
      { status: 400 },
    );
  await ensureRecurring(from, to);
  const bookingRows = await db
    .select({
      id: reservations.id,
      clientName: reservations.clientName,
      phone: reservations.phone,
      courtId: reservations.courtId,
      courtName: courts.name,
      bookingTypeId: reservations.bookingTypeId,
      bookingType: bookingTypes.name,
      startsAt: reservations.startsAt,
      endsAt: reservations.endsAt,
      status: reservations.status,
      color: reservations.color,
      notes: reservations.notes,
      paymentMode: reservations.paymentMode,
      listPrice: reservations.listPrice,
      discountType: reservations.discountType,
      discountValue: reservations.discountValue,
      discountReason: reservations.discountReason,
      finalPrice: reservations.finalPrice,
      seriesId: reservations.seriesId,
      recurrenceId: reservations.recurrenceId,
      recurrenceDate: reservations.recurrenceDate,
      recurrenceTime: recurringRules.localTime,
      version: reservations.version,
      createdByName: users.displayName,
    })
    .from(reservations)
    .innerJoin(courts, eq(courts.id, reservations.courtId))
    .innerJoin(bookingTypes, eq(bookingTypes.id, reservations.bookingTypeId))
    .innerJoin(users, eq(users.id, reservations.createdBy))
    .leftJoin(recurringRules, eq(recurringRules.id, reservations.recurrenceId))
    .where(
      and(
        isNull(reservations.deletedAt),
        gte(reservations.startsAt, from),
        lt(reservations.startsAt, to),
      ),
    )
    .orderBy(asc(reservations.startsAt));
  const monthlyRows = await db
    .select({
      seriesId: reservations.seriesId,
      clientName: reservations.clientName,
    })
    .from(reservations)
    .where(
      and(
        eq(reservations.paymentMode, "mensual"),
        isNotNull(reservations.seriesId),
      ),
    )
    .orderBy(asc(reservations.clientName));
  const subscriptions = Array.from(
    new Map(
      monthlyRows
        .filter((item) => item.seriesId)
        .map((item) => [item.seriesId!, item]),
    ).values(),
  );
  const paymentRows = await db
    .select({
      ...getTableColumns(payments),
      clientName: reservations.clientName,
    })
    .from(payments)
    .leftJoin(reservations, eq(reservations.id, payments.reservationId))
    .where(and(gte(payments.paidAt, from), lt(payments.paidAt, to)))
    .orderBy(asc(payments.paidAt));
  const workRows = await db
    .select({
      id: workLogs.id,
      reservationId: workLogs.reservationId,
      staffId: workLogs.staffId,
      staffName: staff.name,
      startsAt: workLogs.startsAt,
      endsAt: workLogs.endsAt,
      functionName: workLogs.functionName,
      notes: workLogs.notes,
    })
    .from(workLogs)
    .innerJoin(staff, eq(staff.id, workLogs.staffId))
    .where(and(gt(workLogs.endsAt, from), lt(workLogs.startsAt, to)))
    .orderBy(asc(workLogs.startsAt));
  const paidByReservation = new Map<string, number>();
  const bookingPayments = bookingRows.length
    ? await db
        .select({
          reservationId: payments.reservationId,
          amount: payments.amount,
          paymentKind: payments.paymentKind,
        })
        .from(payments)
        .where(
          inArray(
            payments.reservationId,
            bookingRows.map((booking) => booking.id),
          ),
        )
    : [];
  for (const payment of bookingPayments)
    if (payment.reservationId)
      paidByReservation.set(
        payment.reservationId,
        (paidByReservation.get(payment.reservationId) ?? 0) + payment.amount,
      );
  const coverageRows = bookingRows.length
    ? await db
        .select({
          id: workLogs.id,
          reservationId: workLogs.reservationId,
          staffId: staff.id,
          staffName: staff.name,
          startsAt: workLogs.startsAt,
          endsAt: workLogs.endsAt,
        })
        .from(workLogs)
        .innerJoin(staff, eq(staff.id, workLogs.staffId))
        .where(
          inArray(
            workLogs.reservationId,
            bookingRows.map((item) => item.id),
          ),
        )
    : [];
  const staffRows = await db
    .select({ id: staff.id, name: staff.name, active: staff.active })
    .from(staff)
    .orderBy(asc(staff.name));
  const enriched = bookingRows.map((booking) => ({
    ...booking,
    coverage: Array.from(
      new Map(
        coverageRows
          .filter((item) => item.reservationId === booking.id)
          .map((item) => [
            item.staffId,
            { id: item.staffId, name: item.staffName },
          ]),
      ).values(),
    ),
    depositPaid: bookingPayments
      .filter((p) => p.reservationId === booking.id && p.paymentKind === "seña")
      .reduce((sum, p) => sum + p.amount, 0),
    paid: paidByReservation.get(booking.id) ?? 0,
    coverageHours: totalStaffHours(
      coverageRows.filter((item) => item.reservationId === booking.id),
    ),
    balance: Math.max(
      0,
      booking.finalPrice - (paidByReservation.get(booking.id) ?? 0),
    ),
  }));
  const expected = enriched
    .filter((item) => item.status !== "cancelado")
    .reduce((sum, item) => sum + item.finalPrice, 0);
  const collected = paymentRows.reduce((sum, item) => sum + item.amount, 0);
  const discounts = enriched.reduce(
    (sum, item) => sum + Math.max(0, item.listPrice - item.finalPrice),
    0,
  );
  const reservedHours = enriched
    .filter((item) => item.status !== "cancelado")
    .reduce(
      (sum, item) =>
        sum + (Date.parse(item.endsAt) - Date.parse(item.startsAt)) / 3600000,
      0,
    );
  const staffHours = totalStaffHours(
    workRows,
    Date.parse(from),
    Date.parse(to),
  );
  return Response.json({
    user: auth.user,
    staff: staffRows,
    reservations: enriched,
    subscriptions,
    payments: paymentRows,
    workLogs: workRows,
    summary: {
      expected,
      collected,
      pending: enriched
        .filter((item) => item.status !== "cancelado")
        .reduce((sum, item) => sum + item.balance, 0),
      discounts,
      reservedHours,
      staffHours,
    },
  });
}
