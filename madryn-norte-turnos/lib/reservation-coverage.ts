import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { staff, workLogs } from "@/db/schema";

// Empty or omitted coverage preserves existing records. Each provided record is
// validated before the reservation and its coverage are written in one batch.
export async function prepareCoverage(
  db: ReturnType<typeof getDb>,
  input: unknown,
  reservationId: string | null,
  startsAt: string,
  endsAt: string,
  createdBy: string,
) {
  let entries: unknown = input;
  if (typeof entries === "string") {
    try {
      entries = JSON.parse(entries);
    } catch {
      throw new Error("Revisá el personal asignado.");
    }
  }
  if (entries === undefined) return [];
  if (!Array.isArray(entries) || entries.length > 30)
    throw new Error("Revisá el personal asignado.");
  const people = await db.select().from(staff);
  const existing = reservationId
    ? await db
        .select()
        .from(workLogs)
        .where(eq(workLogs.reservationId, reservationId))
    : [];
  const seen = new Set<string>();
  const rows = [];
  for (const value of entries) {
    const entry = value as Record<string, unknown>;
    if (!entry || typeof entry !== "object")
      throw new Error("Personal inválido.");
    const staffId = String(entry.staffId ?? "");
    if (!staffId) {
      if (entry.id)
        throw new Error("Elegí una persona para la cobertura existente.");
      continue;
    }
    const previous = existing.find((log) => log.id === entry.id);
    if (entry.id && !previous)
      throw new Error("La cobertura cambió. Volvé a abrir la reserva.");
    const person = people.find(
      (person) =>
        person.id === staffId &&
        (person.active || previous?.staffId === person.id),
    );
    const start = Date.parse(String(entry.startsAt || startsAt));
    const end = Date.parse(String(entry.endsAt || endsAt));
    if (
      !person ||
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      end <= start
    )
      throw new Error("Revisá persona, entrada y salida de la cobertura.");
    const key = [staffId, start, end].join("|");
    if (seen.has(key))
      throw new Error("La misma persona está repetida en ese horario.");
    seen.add(key);
    rows.push({
      id: previous?.id ?? crypto.randomUUID(),
      staffId,
      startsAt: new Date(start).toISOString(),
      endsAt: new Date(end).toISOString(),
      functionName: String(entry.functionName || "Atención de cancha").slice(
        0,
        120,
      ),
      notes: String(entry.notes ?? previous?.notes ?? "").slice(0, 1000),
      createdBy: previous?.createdBy ?? createdBy,
    });
  }
  return rows;
}
