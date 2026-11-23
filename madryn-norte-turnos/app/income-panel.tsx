"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Printer } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type BuffetSale = {
  id: string;
  weekStart: string;
  amount: number;
  soldOn: string | null;
  notes: string;
  version: number;
  updatedAt: string;
  updatedByName: string;
};

type WeekIncome = {
  weekStart: string;
  summary: {
    text: string;
    count: number;
    hours: number;
    scheduled: number;
    pending: number;
  };
  turnIncome: number;
  subscriptionIncome: number;
  paymentCount: number;
  totalIncome: number;
  methods: Record<string, number>;
  recipients: Record<string, number>;
  buffetSales: BuffetSale[];
  buffetLegacy: null | {
    amount: number;
    notes: string;
    version: number;
    updatedAt: string;
    updatedByName: string;
  };
  buffet: null | {
    amount: number;
    notes: string;
    version: number;
    updatedAt: string;
    updatedByName: string;
  };
};
const money = new Intl.NumberFormat("es-AR", {
  style: "currency",
  currency: "ARS",
  maximumFractionDigits: 2,
});
const addDays = (value: string, count: number) => {
  const date = new Date(`${value}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
};
const displayDate = (value: string) =>
  new Intl.DateTimeFormat("es-AR", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(`${value}T12:00:00Z`));

export default function IncomePanel({
  weekStart,
  onWeekChange,
}: {
  weekStart: string;
  onWeekChange: (value: string) => void;
}) {
  const [data, setData] = useState<WeekIncome | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [sale, setSale] = useState<BuffetSale | null>(null);
  const [entryId, setEntryId] = useState("");
  const [legacyEditing, setLegacyEditing] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      setEditing(false);
      setError("");
      fetch(`/api/weekly-income?week=${weekStart}`, {
        signal: controller.signal,
      })
        .then(async (response) => {
          const result = (await response.json()) as WeekIncome & {
            error?: string;
          };
          if (!response.ok) throw new Error(result.error);
          setData(result);
        })
        .catch((error) => {
          if (!controller.signal.aborted) {
            setError(
              error instanceof Error
                ? error.message
                : "No se pudo cargar el resumen",
            );
            setData(null);
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [weekStart, reload]);
  const current = data?.weekStart === weekStart ? data : null;
  const ready = !!current && !loading;
  const weekLabel = `${displayDate(weekStart)} al ${displayDate(addDays(weekStart, 6))}`;
  const incomeText = current
    ? `Madryn Norte · ${weekLabel}\nTurnos y actividades: ${current.summary.count}\nHoras de cancha: ${new Intl.NumberFormat("es-AR").format(current.summary.hours)} h\nIngresos por turnos y abonos cobrados: ${money.format(current.turnIncome)}\nIngresos por buffet: ${current.buffet ? money.format(current.buffet.amount) : "PENDIENTE DE CARGA"}\nTotal${current.buffet ? "" : " parcial"}: ${money.format(current.totalIncome)}\n${current.subscriptionIncome ? `Incluye abonos cobrados por ${money.format(current.subscriptionIncome)}.\n` : ""}Los ingresos corresponden a pagos recibidos durante esta semana.`
    : "";
  const printReport = () => {
    const sections = Array.from(
      document.querySelectorAll<HTMLDetailsElement>(
        ".income-panel .report-details",
      ),
    );
    const previous = sections.map((section) => section.open);
    sections.forEach((section) => {
      section.open = true;
    });
    window.addEventListener(
      "afterprint",
      () =>
        sections.forEach((section, index) => {
          section.open = previous[index];
        }),
      { once: true },
    );
    window.print();
  };
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!current) return;
    const form = new FormData(event.currentTarget);
    const amount = Number(form.get("amount"));
    if (
      (sale || legacyEditing) &&
      !window.confirm(
        `¿Corregir este ingreso del buffet a ${money.format(amount)}?`,
      )
    )
      return;
    setBusy(true);
    try {
      const response = await fetch(
        legacyEditing ? "/api/weekly-income" : "/api/buffet-sales",
        {
          method: sale ? "PATCH" : "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            week: weekStart,
            amount,
            notes: form.get("notes"),
            version: legacyEditing
              ? (current.buffetLegacy?.version ?? 0)
              : (sale?.version ?? 0),
            id: sale?.id ?? entryId,
            soldOn: form.get("soldOn") || null,
          }),
        },
      );
      const result = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(result.error);
      toast.success("Ingreso de buffet guardado");
      setEditing(false);
      setReload((value) => value + 1);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "No se pudo guardar",
      );
    } finally {
      setBusy(false);
    }
  };
  const add = () => {
    setSale(null);
    setLegacyEditing(false);
    setEntryId(crypto.randomUUID());
    setEditing(true);
  };
  const voidSale = async (entry: BuffetSale) => {
    if (
      !window.confirm(
        `¿Anular el ingreso de ${money.format(entry.amount)}? Se conservará en el historial.`,
      )
    )
      return;
    setBusy(true);
    try {
      const response = await fetch("/api/buffet-sales", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...entry, week: weekStart, voided: true }),
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(result.error);
      toast.success("Ingreso anulado");
      setReload((value) => value + 1);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se pudo anular");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="income-panel" aria-busy={loading}>
      <section className="content-card">
        <div className="section-heading">
          <div>
            <h2>Turnos e ingresos de la semana</h2>
            <p>{weekLabel}</p>
          </div>
          <div className="heading-actions">
            <Button
              variant="outline"
              onClick={() => onWeekChange(addDays(weekStart, -7))}
              disabled={busy}
            >
              Semana anterior
            </Button>
            <Input
              type="date"
              aria-label="Elegir semana del resumen"
              value={weekStart}
              disabled={busy}
              onChange={(event) => {
                if (event.target.value) onWeekChange(event.target.value);
              }}
            />
            <Button
              variant="outline"
              onClick={() => onWeekChange(addDays(weekStart, 7))}
              disabled={busy}
            >
              Semana siguiente
            </Button>
          </div>
        </div>
        {error && (
          <p role="alert" className="form-error">
            {error}{" "}
            <Button
              variant="outline"
              onClick={() => setReload((value) => value + 1)}
            >
              Reintentar
            </Button>
          </p>
        )}
        <div className="metric-grid">
          <article className="metric-card">
            <span>Turnos y actividades</span>
            <strong>{ready ? current.summary.count : "—"}</strong>
            <small>
              {ready
                ? `${current.summary.hours.toLocaleString("es-AR")} horas de cancha`
                : "Cargando…"}
            </small>
          </article>
          <article className="metric-card metric-green">
            <span>Ingresos por turnos</span>
            <strong>{ready ? money.format(current.turnIncome) : "—"}</strong>
            <small>Pagos recibidos en la semana, incluidos abonos</small>
          </article>
          <article className="metric-card">
            <span>Ingresos por buffet</span>
            <strong>
              {ready
                ? current.buffet
                  ? money.format(current.buffet.amount)
                  : "Sin cargar"
                : "—"}
            </strong>
            <small>Suma de los ingresos cargados para la semana</small>
          </article>
          <article className="metric-card metric-green">
            <span>
              {current?.buffet ? "Total de ingresos" : "Total parcial"}
            </span>
            <strong>{ready ? money.format(current.totalIncome) : "—"}</strong>
            <small>
              {current?.buffet ? "Turnos + buffet" : "Falta cargar el buffet"}
            </small>
          </article>
        </div>
        {ready && (
          <div className="heading-actions">
            <Button onClick={add} disabled={busy}>
              Agregar ingreso de buffet
            </Button>
            <Button variant="outline" onClick={printReport}>
              <Printer /> Sacar reporte
            </Button>
          </div>
        )}
        {editing && ready && (
          <form className="form-grid buffet-week-form" onSubmit={save}>
            <label>
              Importe vendido o acumulado
              <Input
                name="amount"
                type="number"
                min="0"
                step="0.01"
                key={sale?.id ?? (legacyEditing ? "legacy" : entryId)}
                defaultValue={
                  sale?.amount ??
                  (legacyEditing ? current.buffetLegacy?.amount : "")
                }
                inputMode="decimal"
                required
                autoFocus
              />
            </label>
            <label>
              Observación opcional
              <Input
                name="notes"
                key={sale?.id ?? (legacyEditing ? "legacy" : entryId)}
                defaultValue={
                  sale?.notes ??
                  (legacyEditing ? current.buffetLegacy?.notes : "")
                }
                maxLength={500}
              />
            </label>
            {!legacyEditing && (
              <label>
                Fecha opcional
                <Input
                  type="date"
                  name="soldOn"
                  defaultValue={sale?.soldOn ?? ""}
                  key={sale?.id ?? entryId}
                  min={weekStart}
                  max={addDays(weekStart, 6)}
                />
              </label>
            )}
            <p className="span-2">
              Podés cargar una venta suelta, varias ventas juntas o el total
              acumulado. La fecha es opcional.{" "}
              {sale || legacyEditing
                ? "Esta corrección reemplaza este registro."
                : "El importe se sumará a la semana seleccionada; cargá solo lo que no registraste todavía."}
            </p>
            <div className="heading-actions span-2">
              <Button type="submit" disabled={busy}>
                {busy ? "Guardando…" : "Guardar ingreso"}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setEditing(false)}
              >
                Cancelar
              </Button>
            </div>
          </form>
        )}
        {ready && (
          <div className="buffet-entries">
            {current.buffetLegacy && (
              <article>
                <strong>{money.format(current.buffetLegacy.amount)}</strong>
                <span>
                  Total semanal cargado anteriormente ·{" "}
                  {current.buffetLegacy.updatedByName}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    setSale(null);
                    setLegacyEditing(true);
                    setEditing(true);
                  }}
                >
                  Corregir registro anterior
                </Button>
              </article>
            )}
            {current.buffetSales.map((entry) => (
              <article key={entry.id}>
                <strong>{money.format(entry.amount)}</strong>
                <span>
                  {entry.soldOn
                    ? displayDate(entry.soldOn)
                    : "Acumulado de la semana"}{" "}
                  · {entry.notes || "Venta de buffet"} · cargó{" "}
                  {entry.updatedByName}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    setSale(entry);
                    setLegacyEditing(false);
                    setEditing(true);
                  }}
                >
                  Corregir
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void voidSale(entry)}
                >
                  Anular
                </Button>
              </article>
            ))}
          </div>
        )}
        {ready && (
          <details className="report-details" open>
            <summary>Resumen de ingresos</summary>
            <pre className="summary-preview">
              {incomeText}
              {"\n\nDestino de los pagos por turnos y mensuales:\n"}
              {Object.entries(current.recipients)
                .map(
                  ([key, amount]) =>
                    (key === "madryn_norte"
                      ? "Madryn Norte"
                      : key === "buffet_madryn_norte"
                        ? "Buffet Madryn Norte"
                        : "Sin especificar") +
                    ": " +
                    money.format(amount),
                )
                .join("\n")}
            </pre>
          </details>
        )}
      </section>
      <section className="content-card">
        <div className="section-heading">
          <div>
            <h2>Reporte de turnos</h2>
            <p>Se arma desde la agenda, sin volver a escribir cada turno.</p>
          </div>
        </div>
        <details className="report-details">
          <summary>Ver detalle de la agenda</summary>
          <pre className="summary-preview">
            {ready ? current.summary.text : "Cargando turnos…"}
          </pre>
        </details>
        <p className="report-meta">
          El importe previsto de la agenda y los ingresos cobrados se muestran
          por separado: un turno puede pagarse en otra semana.
        </p>
      </section>
    </div>
  );
}
