import { and, eq, gte, inArray, isNull, ne } from "drizzle-orm";
import { getDb } from "@/db";
import {
  auditLog,
  reservationSlots,
  reservations,
  bookingTypes,
  workLogs,
  recurringRules,
  recurringExceptions,
} from "@/db/schema";
import { requireApiUser } from "@/lib/auth";
import { prepareCoverage } from "@/lib/reservation-coverage";
import { ensureRecurring, localDay } from "@/lib/recurring-reservations";
import { moveContinuity } from "@/lib/move-continuity";

function slotsFor(start: string, end: string) {
  const startMs = Date.parse(start);
  const endMs = Date.parse(end);
  if (
    !Number.isFinite(startMs) ||
    !Number.isFinite(endMs) ||
    endMs <= startMs ||
    startMs % 1800000 !== 0 ||
    endMs % 1800000 !== 0
  )
    return null;
  const slots = [];
  for (let time = startMs; time < endMs; time += 1800000)
    slots.push(new Date(time).toISOString());
  return slots.length <= 16 ? slots : null;
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireApiUser(["administrador", "encargado"]);
  if ("error" in auth) return auth.error;
  const { id } = await context.params;
  const payload = (await request.json()) as Record<string, unknown>;
  const db = getDb();
  const [before] = await db
    .select()
    .from(reservations)
    .where(eq(reservations.id, id))
    .limit(1);
  if (!before || before.deletedAt)
    return Response.json({ error: "Reserva inexistente" }, { status: 404 });
  const expectedVersion = Number(payload.version ?? before.version);
  if (expectedVersion !== before.version)
    return Response.json(
      {
        error:
          "La reserva cambió en otro dispositivo. Actualizá antes de guardar.",
      },
      { status: 409 },
    );
  const startsAt = String(payload.startsAt ?? before.startsAt);
  const endsAt = String(payload.endsAt ?? before.endsAt);
  const courtId = String(payload.courtId ?? before.courtId);
  const scheduleChanged =
    startsAt !== before.startsAt ||
    endsAt !== before.endsAt ||
    courtId !== before.courtId;
  const recurring = Boolean(
    before.recurrenceId ||
      (before.bookingTypeId === "type-fixed" && before.seriesId),
  );
  if (
    recurring &&
    scheduleChanged &&
    !["one", "series"].includes(String(payload.moveScope))
  )
    return Response.json(
      { error: "Elegí si el cambio es provisorio o para toda la continuidad." },
      { status: 400 },
    );
  const seriesMove =
    recurring && scheduleChanged && payload.moveScope === "series";
  const slots = slotsFor(startsAt, endsAt);
  if (!slots)
    return Response.json(
      { error: "Revisá el horario y la duración." },
      { status: 400 },
    );
  const status = String(payload.status ?? before.status);
  if (!["pendiente", "confirmado", "cancelado"].includes(status))
    return Response.json({ error: "Estado inválido" }, { status: 400 });
  await ensureRecurring(startsAt, endsAt);
  if (status !== "cancelado" && !seriesMove) {
    const conflicts = await db
      .select({ id: reservationSlots.id })
      .from(reservationSlots)
      .where(
        and(
          eq(reservationSlots.courtId, courtId),
          inArray(reservationSlots.slotAt, slots),
          ne(reservationSlots.reservationId, id),
        ),
      )
      .limit(1);
    if (conflicts.length)
      return Response.json(
        { error: "La cancha ya está ocupada en ese horario." },
        { status: 409 },
      );
  }
  const bookingTypeId = String(payload.bookingTypeId ?? before.bookingTypeId);
  const [type] = await db
    .select()
    .from(bookingTypes)
    .where(eq(bookingTypes.id, bookingTypeId))
    .limit(1);
  if (!type)
    return Response.json({ error: "Tipo de turno inválido." }, { status: 400 });
  let coverage;
  try {
    coverage = await prepareCoverage(
      db,
      payload.coverage,
      id,
      startsAt,
      endsAt,
      auth.user.id,
    );
    if (scheduleChanged) {
      const previous = await db
        .select()
        .from(workLogs)
        .where(eq(workLogs.reservationId, id));
      if (payload.coverage === undefined)
        coverage = previous.map((log) => ({
          ...log,
          reservationId: undefined,
        }));
      coverage = coverage.map((entry) => {
        const old = previous.find((log) => log.id === entry.id);
        return {
          ...entry,
          startsAt:
            old && Date.parse(entry.startsAt) === Date.parse(old.startsAt)
              ? new Date(
                  Date.parse(entry.startsAt) +
                    Date.parse(startsAt) -
                    Date.parse(before.startsAt),
                ).toISOString()
              : entry.startsAt,
          endsAt:
            old && Date.parse(entry.endsAt) === Date.parse(old.endsAt)
              ? new Date(
                  Date.parse(entry.endsAt) +
                    (Date.parse(old.startsAt) === Date.parse(before.startsAt) &&
                    Date.parse(old.endsAt) === Date.parse(before.endsAt)
                      ? Date.parse(endsAt) - Date.parse(before.endsAt)
                      : Date.parse(startsAt) - Date.parse(before.startsAt)),
                ).toISOString()
              : entry.endsAt,
        };
      });
    }
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Personal inválido." },
      { status: 400 },
    );
  }
  const paymentMode = String(payload.paymentMode ?? before.paymentMode);
  const listPrice =
    paymentMode === "mensual"
      ? 0
      : Number(payload.listPrice ?? before.listPrice);
  const finalPrice =
    paymentMode === "mensual"
      ? 0
      : Number(
          payload.finalPrice ??
            (payload.listPrice !== undefined ? listPrice : before.finalPrice),
        );
  const updates = {
    bookingTypeId,
    seriesId:
      paymentMode === "mensual"
        ? (before.seriesId ?? `series-${crypto.randomUUID()}`)
        : before.seriesId,
    clientName: String(payload.clientName ?? before.clientName),
    phone: String(payload.phone ?? before.phone),
    startsAt,
    endsAt,
    courtId,
    status,
    color: String(payload.color ?? before.color),
    notes: String(payload.notes ?? before.notes),
    paymentMode,
    listPrice,
    finalPrice,
    version: before.version + 1,
    updatedAt: new Date().toISOString(),
  };
  if (seriesMove)
    return moveContinuity(db, before, updates, coverage, auth.user.id);
  try {
    await db.batch([
      db.delete(reservationSlots).where(eq(reservationSlots.reservationId, id)),
      ...(before.recurrenceId &&
      (startsAt !== before.startsAt || status === "cancelado")
        ? [
            db
              .insert(recurringExceptions)
              .values({
                ruleId: before.recurrenceId,
                onDate: before.recurrenceDate ?? localDay(before.startsAt),
              })
              .onConflictDoNothing(),
          ]
        : []),
      db.update(reservations).set(updates).where(eq(reservations.id, id)),
      ...(status !== "cancelado"
        ? [
            db.insert(reservationSlots).values(
              slots.map((slotAt) => ({
                id: crypto.randomUUID(),
                reservationId: id,
                courtId,
                slotAt,
              })),
            ),
          ]
        : []),
      ...coverage.map((entry) =>
        db
          .insert(workLogs)
          .values({ ...entry, reservationId: id })
          .onConflictDoUpdate({
            target: workLogs.id,
            set: {
              staffId: entry.staffId,
              startsAt: entry.startsAt,
              endsAt: entry.endsAt,
              functionName: entry.functionName,
              notes: entry.notes,
            },
          }),
      ),
      db.insert(auditLog).values({
        id: crypto.randomUUID(),
        entityType: "reservation",
        entityId: id,
        action: "update",
        beforeJson: JSON.stringify(before),
        afterJson: JSON.stringify({ ...updates, coverage }),
        userId: auth.user.id,
      }),
    ]);
  } catch {
    return Response.json(
      {
        error:
          "No se pudieron guardar los cambios. La cancha puede haberse ocupado. Actualizá e intentá de nuevo.",
      },
      { status: 409 },
    );
  }
  return Response.json({ reservation: { ...before, ...updates } });
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireApiUser(["administrador", "encargado"]);
  if ("error" in auth) return auth.error;
  const { id } = await context.params;
  const scope = new URL(request.url).searchParams.get("scope") ?? "one";
  const db = getDb();
  const [before] = await db
    .select()
    .from(reservations)
    .where(eq(reservations.id, id))
    .limit(1);
  if (!before)
    return Response.json({ error: "Reserva inexistente" }, { status: 404 });

  const now = new Date().toISOString();
  const stoppingDay = before.recurrenceDate ?? localDay(before.startsAt);
  const endsOn = new Date(Date.parse(stoppingDay + "T12:00:00Z") - 86400000)
    .toISOString()
    .slice(0, 10);
  const targets =
    scope === "series" && (before.recurrenceId || before.seriesId)
      ? await db
          .select()
          .from(reservations)
          .where(
            and(
              before.recurrenceId
                ? eq(reservations.recurrenceId, before.recurrenceId)
                : eq(reservations.seriesId, before.seriesId!),
              gte(reservations.startsAt, before.startsAt),
              isNull(reservations.deletedAt),
            ),
          )
      : [before];
  const ids = targets.map((row) => row.id);
  await db.batch([
    db
      .delete(reservationSlots)
      .where(inArray(reservationSlots.reservationId, ids)),
    ...(before.recurrenceId
      ? scope === "series"
        ? [
            db
              .update(recurringRules)
              .set({ active: false, endsOn, updatedAt: now })
              .where(eq(recurringRules.id, before.recurrenceId)),
          ]
        : [
            db
              .insert(recurringExceptions)
              .values({
                ruleId: before.recurrenceId,
                onDate: before.recurrenceDate ?? localDay(before.startsAt),
              })
              .onConflictDoNothing(),
          ]
      : scope === "series" && before.seriesId
        ? [
            db
              .update(recurringRules)
              .set({ active: false, endsOn, updatedAt: now })
              .where(eq(recurringRules.seriesId, before.seriesId)),
          ]
        : []),
    db
      .delete(workLogs)
      .where(
        and(inArray(workLogs.reservationId, ids), gte(workLogs.startsAt, now)),
      ),
    db
      .update(reservations)
      .set({ status: "cancelado", deletedAt: now, updatedAt: now })
      .where(inArray(reservations.id, ids)),
    db.insert(auditLog).values({
      id: crypto.randomUUID(),
      entityType: scope === "series" ? "reservation-series" : "reservation",
      entityId: before.recurrenceId ?? before.id,
      action: scope === "series" ? "stop-continuity" : "delete-occurrence",
      beforeJson: JSON.stringify(targets),
      afterJson: JSON.stringify({ deletedAt: now, scope }),
      userId: auth.user.id,
    }),
  ]);
  return Response.json({ deleted: ids.length, scope });
}
