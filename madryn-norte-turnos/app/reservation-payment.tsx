"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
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
    depositPaid?: number;
  };
  onSaved: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [balance, setBalance] = useState(reservation.balance);
  const [receipts, setReceipts] = useState<
    {
      id: string;
      amount: number;
      paymentKind: string;
      recipient: string | null;
      method: string;
      paidAt: string;
    }[]
  >([]);
  const [reload, setReload] = useState(0);
  const [historyError, setHistoryError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/payments?reservationId=" + encodeURIComponent(reservation.id), {
      signal: controller.signal,
    })
      .then(async (response) => {
        const result = (await response.json()) as {
          payments: typeof receipts;
          error?: string;
        };
        if (!response.ok) throw new Error(result.error);
        setReceipts(result.payments);
        setHistoryError("");
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setHistoryError("No se pudo cargar el detalle de pagos.");
      });
    return () => controller.abort();
  }, [reservation.id, reload]);
  const [localNow] = useState(() =>
    new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 16),
  );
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
          recipient: values.get("recipient"),
          paymentKind: values.get("paymentKind"),
          paidAt: new Date(`${values.get("paidAt")}:00-03:00`).toISOString(),
        }),
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(result.error);
      setBalance((value) => Math.max(0, value - amount));
      requestId.current = null;
      setOpen(false);
      setReload((value) => value + 1);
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
      {historyError && <small role="alert">{historyError}</small>}
      {!!receipts.length && (
        <ul className="payment-history">
          {receipts.map((receipt) => (
            <li key={receipt.id}>
              <strong>
                {receipt.paymentKind === "seña"
                  ? "Seña"
                  : receipt.paymentKind === "saldo"
                    ? "Saldo"
                    : "Pago"}{" "}
                {money.format(receipt.amount)}
              </strong>{" "}
              ·{" "}
              {receipt.recipient === "madryn_norte"
                ? "Madryn Norte"
                : receipt.recipient === "buffet_madryn_norte"
                  ? "Buffet Madryn Norte"
                  : "Destino sin especificar"}{" "}
              · {receipt.method.replaceAll("_", " ")} ·{" "}
              {new Intl.DateTimeFormat("es-AR").format(
                new Date(receipt.paidAt),
              )}
            </li>
          ))}
        </ul>
      )}
      {!!reservation.depositPaid && (
        <p className="deposit-badge">
          Seña registrada: {money.format(reservation.depositPaid)}
        </p>
      )}
      <Button
        type="button"
        variant="outline"
        onClick={() => setOpen(!open)}
        disabled={balance <= 0}
      >
        {balance > 0
          ? `Seña / pago · saldo ${money.format(balance)}`
          : "Turno sin saldo pendiente"}
      </Button>
      {open && (
        <form className="form-grid" onSubmit={submit}>
          <label>
            Concepto
            <NativeSelect name="paymentKind">
              <NativeSelectOption value="seña">Seña</NativeSelectOption>
              <NativeSelectOption value="saldo">
                Pago del saldo
              </NativeSelectOption>
              <NativeSelectOption value="pago">
                Pago de turno
              </NativeSelectOption>
            </NativeSelect>
          </label>
          <label>
            Recibió
            <NativeSelect name="recipient" defaultValue="" required>
              <NativeSelectOption value="" disabled>
                Elegir destino
              </NativeSelectOption>
              <NativeSelectOption value="madryn_norte">
                Madryn Norte
              </NativeSelectOption>
              <NativeSelectOption value="buffet_madryn_norte">
                Buffet Madryn Norte
              </NativeSelectOption>
            </NativeSelect>
          </label>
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
