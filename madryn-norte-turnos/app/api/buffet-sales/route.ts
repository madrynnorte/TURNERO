import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { auditLog, buffetSales } from "@/db/schema";
import { requireApiUser } from "@/lib/auth";
import { weekRange } from "@/lib/report-week";

async function write(request: Request, updating: boolean) {
  const auth = await requireApiUser(["administrador", "encargado"]);
  if ("error" in auth) return auth.error;
  const body = (await request.json().catch(() => null)) as {
    id?: string;
    week?: string;
    amount?: number;
    soldOn?: string;
    notes?: string;
    version?: number;
    voided?: boolean;
  } | null;
  const range = weekRange(body?.week ?? "");
  const id = String(body?.id ?? "");
  const amount = body?.amount;
  const version = body?.version ?? 0;
  const soldOn = body?.soldOn || null;
  if (
    !range ||
    !/^[0-9a-f-]{36}$/i.test(id) ||
    typeof amount !== "number" ||
    !Number.isFinite(amount) ||
    amount < 0 ||
    amount > 1e10 ||
    (soldOn && weekRange(soldOn)?.weekStart !== range.weekStart) ||
    !Number.isInteger(version) ||
    (updating && version < 1)
  )
    return Response.json(
      { error: "Revisá semana, importe y fecha opcional." },
      { status: 400 },
    );
  const db = getDb();
  const [before] = await db
    .select()
    .from(buffetSales)
    .where(eq(buffetSales.id, id))
    .limit(1);
  const fields = {
    weekStart: range.weekStart,
    amount: Math.round(amount * 100) / 100,
    soldOn,
    notes: String(body?.notes ?? "")
      .trim()
      .slice(0, 500),
    updatedBy: auth.user.id,
    updatedAt: new Date().toISOString(),
  };
  if (!updating && before) {
    if (
      before.createdBy === auth.user.id &&
      !before.voided &&
      before.weekStart === fields.weekStart &&
      before.amount === fields.amount &&
      before.notes === fields.notes &&
      before.soldOn === fields.soldOn
    )
      return Response.json({ sale: before });
    return Response.json(
      { error: "Este registro ya existe. Actualizá la consulta." },
      { status: 409 },
    );
  }
  const saved = updating
    ? await db
        .update(buffetSales)
        .set({
          ...fields,
          voided: body?.voided === true,
          version: sql`${buffetSales.version}+1`,
        })
        .where(
          and(
            eq(buffetSales.id, id),
            eq(buffetSales.version, version),
            eq(buffetSales.voided, false),
          ),
        )
        .returning()
    : await db
        .insert(buffetSales)
        .values({
          id,
          ...fields,
          createdBy: auth.user.id,
          version: 1,
          voided: false,
        })
        .onConflictDoNothing()
        .returning();
  if (!saved.length)
    return Response.json(
      {
        error:
          "Otra persona modificó el registro. Actualizá antes de reintentar.",
      },
      { status: 409 },
    );
  await db
    .insert(auditLog)
    .values({
      id: crypto.randomUUID(),
      entityType: "buffet_sale",
      entityId: id,
      action: body?.voided ? "void" : updating ? "update" : "create",
      beforeJson: JSON.stringify(before ?? null),
      afterJson: JSON.stringify(saved[0]),
      userId: auth.user.id,
    });
  return Response.json({ sale: saved[0] }, { status: updating ? 200 : 201 });
}
export async function POST(request: Request) {
  return write(request, false);
}
export async function PATCH(request: Request) {
  return write(request, true);
}
