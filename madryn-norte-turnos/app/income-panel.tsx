"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Copy, Printer } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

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
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Resumen copiado para WhatsApp");
    } catch {
      toast.error("No se pudo copiar. Podés seleccionar el texto del resumen.");
    }
  };
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!current) return;
    const form = new FormData(event.currentTarget);
    const amount = Number(form.get("amount"));
    if (
      current.buffet &&
      !window.confirm(
        `¿Reemplazar el total del buffet de esta semana por ${money.format(amount)}?`,
      )
    )
      return;
    setBusy(true);
    try {
      const response = await fetch("/api/weekly-income", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          week: weekStart,
          amount,
          notes: form.get("notes"),
          version: current.buffet?.version ?? 0,
        }),
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(result.error);
      toast.success("Total semanal del buffet guardado");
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
            <small>Un total por semana</small>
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
            <Button onClick={() => setEditing(!editing)}>
              {current.buffet
                ? "Corregir total del buffet"
                : "Cargar total del buffet"}
            </Button>
            <Button variant="outline" onClick={() => void copy(incomeText)}>
              <Copy /> Copiar ingresos para WhatsApp
            </Button>
            <Button variant="outline" onClick={() => window.print()}>
              <Printer /> Imprimir
            </Button>
          </div>
        )}
        {editing && ready && (
          <form className="form-grid buffet-week-form" onSubmit={save}>
            <label>
              Total del buffet de toda la semana
              <Input
                name="amount"
                type="number"
                min="0"
                step="0.01"
                defaultValue={current.buffet?.amount ?? ""}
                inputMode="decimal"
                required
                autoFocus
              />
            </label>
            <label>
              Observación opcional
              <Input
                name="notes"
                defaultValue={current.buffet?.notes ?? ""}
                maxLength={500}
              />
            </label>
            <p className="span-2">
              Este importe reemplaza el total de la semana. No se suma otra vez
              al anterior.
            </p>
            <div className="heading-actions span-2">
              <Button type="submit" disabled={busy}>
                {busy ? "Guardando…" : "Guardar total semanal"}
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
        {current?.buffet && (
          <p className="report-meta">
            Buffet actualizado por {current.buffet.updatedByName}.
            {current.buffet.notes ? ` ${current.buffet.notes}` : ""}
          </p>
        )}
        {ready && <pre className="summary-preview">{incomeText}</pre>}
      </section>
      <section className="content-card">
        <div className="section-heading">
          <div>
            <h2>Detalle de turnos para compartir</h2>
            <p>Se arma desde la agenda, sin volver a escribir cada turno.</p>
          </div>
          <Button
            variant="outline"
            disabled={!ready}
            onClick={() =>
              void copy(
                `Madryn Norte · ${weekLabel}\n\n${current?.summary.text ?? ""}`,
              )
            }
          >
            <Copy /> Copiar turnos para WhatsApp
          </Button>
        </div>
        <pre className="summary-preview">
          {ready ? current.summary.text : "Cargando turnos…"}
        </pre>
        <p className="report-meta">
          El importe previsto de la agenda y los ingresos cobrados se muestran
          por separado: un turno puede pagarse en otra semana.
        </p>
      </section>
    </div>
  );
}
