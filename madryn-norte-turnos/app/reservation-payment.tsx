"use client";
import { useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";

const money = new Intl.NumberFormat("es-AR", {
  style: "currency",
  currency: "ARS",
  maximumFractionDigits: 2,
});
export default function ReservationPayment({
  reservation,
  onSaved,
}: {
  reservation: {
    id: string;
    paymentMode: string;
    balance: number;
    status: string;
  };
  onSaved: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [balance, setBalance] = useState(reservation.balance);
  const [localNow] = useState(() => new Date(Date.now() - 3 * 3600000).toISOString().slice(0,16));
  const requestId = useRef<string | null>(null);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const values = new FormData(event.currentTarget);
    const amount = Number(values.get("amount"));
    requestId.current ??= crypto.randomUUID();
    setBusy(true);
    try {
      const response = await fetch("/api/payments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          requestId: requestId.current,
          reservationId: reservation.id,
          amount,
          method: values.get("method"),
          paidAt: new Date(`${values.get("paidAt")}:00-03:00`).toISOString(),
        }),
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(result.error);
      setBalance((value) => Math.max(0, value - amount));
      requestId.current = null;
      setOpen(false);
      toast.success("Cobro guardado en los ingresos de la semana");
      await onSaved();
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "No se pudo registrar el cobro",
      );
    } finally {
      setBusy(false);
    }
  };
  if (reservation.status === "cancelado") return null;
  if (reservation.paymentMode === "mensual")
    return (
      <p className="report-meta">
        Abono mensual: el pago se registra una sola vez en Cobros.
      </p>
    );
  return (
    <section className="reservation-payment">
      <Button
        type="button"
        variant="outline"
        onClick={() => setOpen(!open)}
        disabled={balance <= 0}
      >
        {balance > 0
          ? `Cobrar turno · saldo ${money.format(balance)}`
          : "Turno sin saldo pendiente"}
      </Button>
      {open && (
        <form className="form-grid" onSubmit={submit}>
          <label>
            Importe recibido
            <Input
              name="amount"
              type="number"
              min="0.01"
              step="0.01"
              defaultValue={balance}
              required
              inputMode="decimal"
            />
          </label>
          <label>
            Medio de cobro
            <NativeSelect name="method">
              <NativeSelectOption value="efectivo">Efectivo</NativeSelectOption>
              <NativeSelectOption value="mercado_pago">
                Mercado Pago
              </NativeSelectOption>
              <NativeSelectOption value="transferencia">
                Transferencia
              </NativeSelectOption>
              <NativeSelectOption value="otro">Otro</NativeSelectOption>
            </NativeSelect>
          </label>
          <label className="span-2">
            Fecha del cobro
            <Input
              name="paidAt"
              type="datetime-local"
              defaultValue={localNow}
              required
            />
          </label>
          <div className="heading-actions span-2">
            <Button type="submit" disabled={busy}>
              {busy ? "Guardando…" : "Registrar cobro"}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              Cancelar
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
