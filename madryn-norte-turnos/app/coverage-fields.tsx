"use client";

import { useEffect, useState } from "react";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Person = { id: string; name: string };
type Entry = {
  key: string;
  id?: string;
  staffId: string;
  startsAt: string;
  endsAt: string;
  functionName: string;
  notes?: string;
  manualName?: string;
};
const local = (value: string) =>
  new Date(Date.parse(value) - 3 * 3600000).toISOString().slice(0, 16);
const blank = (): Entry => ({
  key: crypto.randomUUID(),
  staffId: "",
  startsAt: "",
  endsAt: "",
  functionName: "Atención de cancha",
});

export async function resolveCoverage(form: FormData) {
  const raw = form.get("coverage");
  if (!raw) return undefined;
  const entries = JSON.parse(String(raw)) as Entry[];
  for (const entry of entries) {
    if (entry.manualName?.trim()) {
      const response = await fetch("/api/staff", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: entry.manualName }),
      });
      const result = (await response.json()) as {
        error?: string;
        person: Person;
      };
      if (!response.ok) throw new Error(result.error);
      entry.staffId = result.person.id;
      delete entry.manualName;
    }
  }
  return entries;
}

export default function CoverageFields({
  reservationId,
}: {
  reservationId?: string;
}) {
  const [people, setPeople] = useState<Person[]>([]);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetch(
      reservationId
        ? `/api/work-logs?reservationId=${encodeURIComponent(reservationId)}`
        : "/api/staff",
      { signal: controller.signal },
    )
      .then(async (response) => {
        const result = (await response.json()) as {
          error?: string;
          staff: Person[];
          workLogs?: (Entry & { staffName: string })[];
        };
        if (!response.ok) throw new Error(result.error);
        setPeople(result.staff);
        setEntries(
          result.workLogs?.length
            ? result.workLogs.map((log: Entry & { staffName: string }) => ({
                ...log,
                key: log.id ?? crypto.randomUUID(),
                startsAt: local(log.startsAt),
                endsAt: local(log.endsAt),
              }))
            : [blank()],
        );
        setReady(true);
        setError("");
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setError(
            error instanceof Error
              ? error.message
              : "No se pudo cargar el personal",
          );
      });
    return () => controller.abort();
  }, [reservationId, retry]);
  const change = (key: string, patch: Partial<Entry>) =>
    setEntries((rows) =>
      rows.map((row) => (row.key === key ? { ...row, ...patch } : row)),
    );
  return (
    <section id="reservation-coverage" className="coverage-fields span-2">
      <div className="coverage-title">
        <strong>Personal que cubre</strong>
        <span>Se guarda junto con la reserva</span>
      </div>
      {!ready && !error && <small>Cargando personal…</small>}
      {error && (
        <p role="alert">
          {error}{" "}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setRetry((value) => value + 1)}
          >
            Reintentar
          </Button>
        </p>
      )}
      {ready && (
        <input
          type="hidden"
          name="coverage"
          value={JSON.stringify(
            entries
              .filter((row) => row.staffId || row.manualName?.trim())
              .map((row) => ({
                id: row.id,
                staffId: row.staffId,
                manualName: row.manualName,
                startsAt: row.startsAt
                  ? new Date(row.startsAt + ":00-03:00").toISOString()
                  : undefined,
                endsAt: row.endsAt
                  ? new Date(row.endsAt + ":00-03:00").toISOString()
                  : undefined,
                functionName: row.functionName,
                notes: row.notes,
              })),
          )}
        />
      )}
      {entries.map((row) => (
        <div className="coverage-editor-row" key={row.key}>
          <label>
            Persona
            <select
              value={row.manualName !== undefined ? "__other" : row.staffId}
              onChange={(event) =>
                change(
                  row.key,
                  event.target.value === "__other"
                    ? { staffId: "", manualName: "" }
                    : { staffId: event.target.value, manualName: undefined },
                )
              }
            >
              <option value="" disabled={!!row.id}>
                Sin asignar
              </option>
              {people.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name}
                </option>
              ))}
              {row.staffId && !people.some((p) => p.id === row.staffId) && (
                <option value={row.staffId}>Personal anterior</option>
              )}
              <option value="__other">Otra persona…</option>
            </select>
          </label>
          {row.manualName !== undefined && (
            <label>
              Nombre
              <Input
                value={row.manualName}
                required
                maxLength={80}
                onChange={(event) =>
                  change(row.key, { manualName: event.target.value })
                }
              />
            </label>
          )}
          <label>
            Función
            <select
              value={row.functionName}
              onChange={(event) =>
                change(row.key, { functionName: event.target.value })
              }
            >
              {Array.from(
                new Set([
                  row.functionName,
                  "Atención de cancha",
                  "Buffet",
                  "Organización de torneo",
                  "Limpieza o cierre",
                  "Otra",
                ]),
              ).map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
          <details className="coverage-times">
            <summary>
              {row.startsAt
                ? "Editar entrada y salida"
                : "Horario de la reserva · ajustar"}
            </summary>
            <div>
              <label>
                Entrada
                <Input
                  type="datetime-local"
                  value={row.startsAt}
                  onChange={(event) =>
                    change(row.key, { startsAt: event.target.value })
                  }
                />
              </label>
              <label>
                Salida
                <Input
                  type="datetime-local"
                  value={row.endsAt}
                  onChange={(event) =>
                    change(row.key, { endsAt: event.target.value })
                  }
                />
              </label>
            </div>
          </details>
          {!row.id && entries.length > 1 && (
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label="Quitar persona sin guardar"
              onClick={() =>
                setEntries((rows) =>
                  rows.filter((entry) => entry.key !== row.key),
                )
              }
            >
              <X />
            </Button>
          )}
        </div>
      ))}
      {ready && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setEntries((rows) => [...rows, blank()])}
        >
          <Plus /> Otra persona
        </Button>
      )}
      <small>
        Una persona en ambas canchas al mismo tiempo cuenta una sola vez en
        Personal.
      </small>
    </section>
  );
}
