"use client";

import {
  BarChart3,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Copy,
  CreditCard,
  Download,
  CalendarSearch,
  Filter,
  LayoutGrid,
  List,
  LogOut,
  Menu,
  Move,
  Minus,
  Plus,
  RotateCcw,
  Save,
  Search,
  Settings,
  Trash2,
  Users,
  ZoomIn,
} from "lucide-react";
import {
  CSSProperties,
  FormEvent,
  PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import IncomePanel from "./income-panel";
import ReservationPayment from "./reservation-payment";
import CoverageFields, { resolveCoverage } from "./coverage-fields";
import { downloadReport } from "@/lib/download-report";
import { attachSchedulePinch } from "@/lib/schedule-pinch";
import { overlapHours, creditedHours, totalStaffHours } from "@/lib/work-hours";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Toaster } from "@/components/ui/sonner";

type User = {
  id: string;
  username: string;
  displayName: string;
  role: string;
  mustChangePassword?: boolean;
};
type Reservation = {
  id: string;
  clientName: string;
  phone: string;
  courtId: string;
  courtName: string;
  bookingTypeId: string;
  bookingType: string;
  startsAt: string;
  endsAt: string;
  status: string;
  color: string;
  notes: string;
  paymentMode: string;
  listPrice: number;
  finalPrice: number;
  paid: number;
  balance: number;
  seriesId?: string | null;
  recurrenceId?: string | null;
  recurrenceDate?: string | null;
  recurrenceTime?: string | null;
  version: number;
  createdByName: string;
  coverage: { id: string; name: string }[];
  coverageHours: number;
  depositPaid: number;
};
type Payment = {
  id: string;
  clientName?: string | null;
  reservationId?: string | null;
  seriesId?: string | null;
  period?: string | null;
  monthlyLabel?: string | null;
  recipient?: string | null;
  paymentKind: string;
  amount: number;
  method: string;
  paidAt: string;
  notes: string;
};
type WorkLog = {
  id: string;
  reservationId?: string | null;
  staffId: string;
  staffName: string;
  startsAt: string;
  endsAt: string;
  functionName: string;
  notes: string;
};
type DashboardData = {
  user: User;
  staff: { id: string; name: string; active: boolean }[];
  reservations: Reservation[];
  subscriptions: { seriesId: string; clientName: string }[];
  payments: Payment[];
  workLogs: WorkLog[];
  summary: {
    expected: number;
    collected: number;
    pending: number;
    discounts: number;
    reservedHours: number;
    staffHours: number;
  };
};
type PendingMove = {
  reservationId: string;
  moveScope: "one" | "series";
  recurrenceKey?: string | null;
  sourceStartsAt: string;
  sourceDate: string;
  sourceWeekday: number;
  startsAt: string;
  endsAt: string;
  version: number;
};
type MutationResult = {
  error?: string;
  reservation: Reservation;
  createdCount?: number;
  skipped?: string[];
  deleted?: number;
};

const courtOptions = [
  { id: "court-main", name: "Cancha 7 sintético", price: 40000 },
  { id: "court-multi", name: "Cancha multideporte (fútbol 5)", price: 25000 },
];
const typeOptions = [
  ["type-rental", "Turno", "#F8E7A1"],
  ["type-fixed", "Turno fijo", "#BFD7F2"],
  ["type-monthly", "Mensual", "#BFD7F2"],
  ["type-birthday", "Cumpleañito", "#F6C4D8"],
  ["type-tournament", "Torneo Madryn Norte", "#A8D5A2"],
  ["type-tournament-external", "Torneo ajeno", "#BFE7F4"],
  ["type-training", "Actividad MN", "#CBE8C8"],
  ["type-event", "Evento especial", "#DDD0F2"],
  ["type-block", "Horario bloqueado", "#F4B7B2"],
  ["type-other", "Otro", "#F7D7B5"],
] as const;
const colorChoices = typeOptions.map(([, name, color]) => ({ name, color }));
const navItems = [
  ["agenda", "Agenda", CalendarDays],
  ["reservas", "Reservas", Clock3],
  ["cobros", "Cobros", CreditCard],
  ["personal", "Personal", Users],
  ["reportes", "Turnos e ingresos", BarChart3],
  ["config", "Configuración", Settings],
] as const;
const startHour = 9;
const hours = Array.from(
  { length: 30 },
  (_, index) =>
    `${String(startHour + Math.floor(index / 2)).padStart(2, "0")}:${index % 2 ? "30" : "00"}`,
);
const money = new Intl.NumberFormat("es-AR", {
  style: "currency",
  currency: "ARS",
  maximumFractionDigits: 0,
});
const dateTime = new Intl.DateTimeFormat("es-AR", {
  timeZone: "America/Argentina/Buenos_Aires",
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function dateKey(date: Date) {
  return date.toISOString().slice(0, 10);
}
function addDays(value: string, days: number) {
  const date = new Date(`${value}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return dateKey(date);
}
function mondayOf(date = new Date()) {
  const noon = new Date(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), 12),
  );
  const day = noon.getUTCDay() || 7;
  noon.setUTCDate(noon.getUTCDate() - day + 1);
  return dateKey(noon);
}
function mondayForKey(value: string) {
  return mondayOf(new Date(`${value}T12:00:00Z`));
}
function toIso(date: string, time: string) {
  return new Date(`${date}T${time}:00-03:00`).toISOString();
}
function localParts(iso: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const get = (type: string) =>
    parts.find((item) => item.type === type)?.value ?? "";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    time: `${get("hour")}:${get("minute")}`,
  };
}

export default function DashboardApp() {
  const [user, setUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [view, setView] = useState("agenda");
  const [menuOpen, setMenuOpen] = useState(false);
  const [weekStart, setWeekStart] = useState(mondayOf());
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [courtFilter, setCourtFilter] = useState("all");
  const [staffFilter, setStaffFilter] = useState("all");
  const [reservationCoverageFilter, setReservationCoverageFilter] =
    useState("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [workOpen, setWorkOpen] = useState(false);
  const [dragged, setDragged] = useState<Reservation | null>(null);
  const [pendingMoves, setPendingMoves] = useState<PendingMove[]>([]);
  const [moveChoice, setMoveChoice] = useState<{
    reservation: Reservation;
    startsAt: string;
    endsAt: string;
  } | null>(null);
  const [savingMoves, setSavingMoves] = useState(false);
  const [slotDraft, setSlotDraft] = useState({
    date: weekStart,
    time: "20:00",
  });
  const [editing, setEditing] = useState<Reservation | null>(null);
  const [moveTarget, setMoveTarget] = useState<Reservation | null>(null);
  const changeWeek = (value: string) => {
    if (
      pendingMoves.length &&
      !window.confirm(
        "Hay movimientos sin guardar. ¿Querés descartarlos y cambiar de semana?",
      )
    )
      return;
    setPendingMoves([]);
    setWeekStart(value);
    setSlotDraft({ date: value, time: "20:00" });
  };

  const loadData = useCallback(
    async (activeUser?: User | null) => {
      if (!(activeUser ?? user)) return;
      setLoading(true);
      const from = new Date(`${weekStart}T00:00:00-03:00`).toISOString();
      const to = new Date(
        `${addDays(weekStart, 7)}T00:00:00-03:00`,
      ).toISOString();
      const response = await fetch(
        `/api/dashboard?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      );
      if (response.status === 401) {
        setUser(null);
        setData(null);
        setLoading(false);
        return;
      }
      const payload = (await response.json()) as DashboardData & {
        error?: string;
      };
      if (!response.ok)
        toast.error(payload.error ?? "No se pudo cargar la agenda");
      else setData(payload);
      setLoading(false);
    },
    [user, weekStart],
  );

  // The initial session check intentionally runs once; later refreshes are handled below.
  useEffect(() => {
    fetch("/api/auth/me")
      .then(async (response) => {
        if (response.ok) {
          const payload = (await response.json()) as { user: User };
          setUser(payload.user);
          await loadData(payload.user);
        }
        setAuthChecked(true);
      })
      .catch(() => setAuthChecked(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!user || !authChecked) return;
    const timer = window.setTimeout(() => void loadData(), 0);
    return () => window.clearTimeout(timer);
  }, [weekStart, authChecked, user, loadData]);

  useEffect(() => {
    const context =
      typeof document === "undefined"
        ? undefined
        : (
            document as Document & {
              modelContext?: {
                registerTool: (
                  tool: unknown,
                  options?: { signal?: AbortSignal },
                ) => void | Promise<void>;
              };
            }
          ).modelContext;
    if (!context?.registerTool) return;
    const lifecycle = new AbortController();
    void Promise.resolve(
      context.registerTool(
        {
          name: "create_booking",
          title: "Crear reserva",
          description:
            "Crea una reserva validando intervalos de 30 minutos y disponibilidad.",
          inputSchema: {
            type: "object",
            properties: {
              clientName: { type: "string" },
              courtId: { type: "string", enum: ["court-main", "court-multi"] },
              startsAt: { type: "string" },
              endsAt: { type: "string" },
            },
            required: ["clientName", "courtId", "startsAt", "endsAt"],
            additionalProperties: false,
          },
          annotations: { readOnlyHint: false, untrustedContentHint: false },
          execute: async (input: Record<string, string>) => {
            const response = await fetch("/api/reservations", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                ...input,
                bookingTypeId: "type-rental",
                status: "pendiente",
              }),
            });
            const result = (await response.json()) as MutationResult;
            if (!response.ok) throw new Error(result.error);
            await loadData();
            return { id: result.reservation.id, status: "pendiente" };
          },
        },
        { signal: lifecycle.signal },
      ),
    ).catch(() => undefined);
    return () => lifecycle.abort();
  }, [loadData]);

  const days = useMemo(
    () =>
      Array.from({ length: 7 }, (_, index) => {
        const key = addDays(weekStart, index);
        const date = new Date(`${key}T12:00:00Z`);
        return {
          key,
          short: new Intl.DateTimeFormat("es-AR", { weekday: "short" })
            .format(date)
            .replace(".", ""),
          label: new Intl.DateTimeFormat("es-AR", {
            day: "numeric",
            month: "short",
          })
            .format(date)
            .replace(".", ""),
        };
      }),
    [weekStart],
  );
  const visualReservations = useMemo(
    () =>
      (data?.reservations ?? []).map((reservation) => {
        const move = [...pendingMoves]
          .reverse()
          .find(
            (item) =>
              item.reservationId === reservation.id ||
              (item.moveScope === "series" &&
                item.recurrenceKey ===
                  (reservation.recurrenceId ?? reservation.seriesId) &&
                (reservation.recurrenceId ||
                  new Date(
                    localParts(reservation.startsAt).date + "T12:00:00Z",
                  ).getUTCDay() === item.sourceWeekday) &&
                (reservation.recurrenceDate ??
                  localParts(reservation.startsAt).date) >= item.sourceDate),
          );
        if (!move) return reservation;
        const delta =
          Date.parse(move.startsAt) - Date.parse(move.sourceStartsAt);
        const startsAt =
          move.reservationId === reservation.id
            ? move.startsAt
            : new Date(Date.parse(reservation.startsAt) + delta).toISOString();
        return {
          ...reservation,
          startsAt,
          endsAt: new Date(
            Date.parse(startsAt) +
              Date.parse(move.endsAt) -
              Date.parse(move.startsAt),
          ).toISOString(),
        };
      }),
    [data, pendingMoves],
  );
  const visible = useMemo(
    () =>
      visualReservations.filter(
        (item) =>
          (courtFilter === "all" || item.courtId === courtFilter) &&
          (staffFilter === "all" ||
            (staffFilter === "unassigned"
              ? !item.coverage?.length
              : item.coverage?.some((person) => person.id === staffFilter))) &&
          `${item.clientName} ${item.phone} ${item.courtName}`
            .toLowerCase()
            .includes(query.toLowerCase()),
      ),
    [visualReservations, query, courtFilter, staffFilter],
  );

  if (!authChecked)
    return <div className="loading-screen">Cargando turnero…</div>;
  if (!user)
    return (
      <LoginScreen
        onLogin={(loggedUser) => {
          setUser(loggedUser);
          setAuthChecked(true);
          void loadData(loggedUser);
        }}
      />
    );

  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    setUser(null);
    setData(null);
  };
  const moveReservation = (
    reservation: Reservation,
    day: string,
    time: string,
    copy = false,
  ) => {
    const startsAt = toIso(day, time);
    const duration =
      Date.parse(reservation.endsAt) - Date.parse(reservation.startsAt);
    const endsAt = new Date(Date.parse(startsAt) + duration).toISOString();
    if (startsAt === reservation.startsAt && !copy) return;
    const conflict = visualReservations.some(
      (item) =>
        (copy || item.id !== reservation.id) &&
        item.courtId === reservation.courtId &&
        item.status !== "cancelado" &&
        Date.parse(item.startsAt) < Date.parse(endsAt) &&
        Date.parse(item.endsAt) > Date.parse(startsAt),
    );
    const recurring = Boolean(
      reservation.recurrenceId ||
        (reservation.bookingTypeId === "type-fixed" && reservation.seriesId),
    );
    if (conflict && (copy || !recurring)) {
      toast.error("Ese horario ya está ocupado en la misma cancha.");
      return;
    }
    if (copy) {
      if (
        !window.confirm(
          `¿Copiar ${reservation.clientName} al ${day} a las ${time}?`,
        )
      )
        return;
      void (async () => {
        try {
          const response = await fetch("/api/reservations", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              clientName: reservation.clientName,
              phone: reservation.phone,
              courtId: reservation.courtId,
              bookingTypeId: reservation.bookingTypeId,
              startsAt,
              endsAt,
              status: reservation.status,
              color: reservation.color,
              notes: reservation.notes,
              paymentMode: reservation.paymentMode,
              listPrice: reservation.listPrice,
              repeatWeekly: false,
            }),
          });
          const result = (await response.json()) as MutationResult;
          if (!response.ok) throw new Error(result.error);
          toast.success("Reserva copiada");
          await loadData();
        } catch (error) {
          toast.error(
            error instanceof Error
              ? error.message
              : "No se pudo copiar la reserva",
          );
        }
      })();
      return;
    }
    if (
      reservation.recurrenceId ||
      (reservation.bookingTypeId === "type-fixed" && reservation.seriesId)
    ) {
      setMoveChoice({ reservation, startsAt, endsAt });
      return;
    }
    queueMove(reservation, startsAt, endsAt, "one");
  };
  const queueMove = (
    reservation: Reservation,
    startsAt: string,
    endsAt: string,
    moveScope: "one" | "series",
  ) => {
    const recurrenceKey = reservation.recurrenceId ?? reservation.seriesId;
    const sourceDate =
      reservation.recurrenceDate ?? localParts(reservation.startsAt).date;
    if (
      visualReservations.some(
        (item) =>
          item.id !== reservation.id &&
          item.status !== "cancelado" &&
          item.courtId === reservation.courtId &&
          !(
            moveScope === "series" &&
            recurrenceKey === (item.recurrenceId ?? item.seriesId) &&
            (item.recurrenceDate ?? localParts(item.startsAt).date) >=
              sourceDate
          ) &&
          Date.parse(item.startsAt) < Date.parse(endsAt) &&
          Date.parse(item.endsAt) > Date.parse(startsAt),
      )
    ) {
      toast.error("Ese horario ya está ocupado en la misma cancha.");
      return;
    }
    if (
      recurrenceKey &&
      pendingMoves.some(
        (move) =>
          move.recurrenceKey === recurrenceKey &&
          (move.moveScope === "series" || moveScope === "series"),
      )
    ) {
      toast.error(
        "Guardá o deshacé el movimiento pendiente de esta continuidad antes de volver a moverla.",
      );
      return;
    }
    setMoveTarget(null);
    setMoveChoice(null);
    setPendingMoves((current) => [
      ...current,
      {
        reservationId: reservation.id,
        moveScope,
        recurrenceKey,
        sourceStartsAt:
          moveScope === "series" && reservation.recurrenceTime
            ? toIso(sourceDate, reservation.recurrenceTime)
            : reservation.startsAt,
        sourceDate,
        sourceWeekday: new Date(sourceDate + "T12:00:00Z").getUTCDay(),
        startsAt,
        endsAt,
        version: reservation.version,
      },
    ]);
    toast.message("Movimiento preparado", {
      description:
        moveScope === "series"
          ? "Esta fecha y las siguientes. Podés deshacer o guardar."
          : "Solo esta fecha. Podés deshacerlo o guardar los cambios.",
    });
  };
  const undoMove = () => setPendingMoves((current) => current.slice(0, -1));
  const saveMoves = async () => {
    if (
      !pendingMoves.length ||
      !window.confirm(
        `¿Confirmás guardar ${new Set(pendingMoves.map((item) => item.reservationId)).size} cambio(s) en la agenda?`,
      )
    )
      return;
    const latest = new Map<string, PendingMove>();
    for (const move of pendingMoves) latest.set(move.reservationId, move);
    setSavingMoves(true);
    try {
      for (const move of latest.values()) {
        const response = await fetch(
          `/api/reservations/${move.reservationId}`,
          {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              startsAt: move.startsAt,
              endsAt: move.endsAt,
              version: move.version,
              moveScope: move.moveScope,
            }),
          },
        );
        const result = (await response.json()) as MutationResult;
        if (!response.ok) throw new Error(result.error);
      }
      setPendingMoves([]);
      toast.success("Cambios guardados");
      await loadData();
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "No se pudieron guardar los movimientos.",
      );
      await loadData();
      setPendingMoves([]);
    } finally {
      setSavingMoves(false);
    }
  };

  return (
    <main className="min-h-screen bg-[var(--app-bg)] text-slate-950">
      <MoveScopeDialog
        open={Boolean(moveChoice)}
        onCancel={() => setMoveChoice(null)}
        onChoose={(scope) => {
          if (moveChoice)
            queueMove(
              moveChoice.reservation,
              moveChoice.startsAt,
              moveChoice.endsAt,
              scope,
            );
        }}
      />
      <Toaster richColors position="top-right" />
      <aside className={`sidebar ${menuOpen ? "sidebar-open" : ""}`}>
        <div className="brand">
          <div className="brand-mark">MN</div>
          <div>
            <strong>Madryn Norte</strong>
            <span>Gestión del complejo</span>
          </div>
        </div>
        <nav className="nav-list" aria-label="Secciones principales">
          {navItems.map(([id, label, Icon]) => (
            <button
              key={id}
              className={`nav-item ${view === id ? "nav-item-active" : ""}`}
              onClick={() => {
                setView(id);
                setMenuOpen(false);
              }}
            >
              <Icon aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-footer">
          <div className="avatar">
            {user.displayName
              .split(" ")
              .map((word) => word[0])
              .join("")
              .slice(0, 2)}
          </div>
          <div className="user-meta">
            <strong>{user.displayName}</strong>
            <span>{user.role}</span>
          </div>
          <button onClick={logout} aria-label="Cerrar sesión">
            <LogOut />
          </button>
        </div>
      </aside>
      <section className="app-shell">
        <header className="topbar">
          <button
            className="menu-button"
            onClick={() => setMenuOpen(!menuOpen)}
            aria-label="Abrir menú"
          >
            <Menu />
          </button>
          <div>
            <p className="eyebrow">
              {navItems.find(([id]) => id === view)?.[1]}
            </p>
            <h1>
              {view === "agenda"
                ? "Turnos del complejo"
                : navItems.find(([id]) => id === view)?.[1]}
            </h1>
          </div>
          <div className="topbar-actions">
            <label className="search-field">
              <Search aria-hidden="true" />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Buscar cliente o equipo"
                aria-label="Buscar cliente o equipo"
              />
            </label>
            {view === "agenda" && (
              <NewReservationDialog
                open={createOpen}
                setOpen={setCreateOpen}
                defaultDate={slotDraft.date}
                defaultTime={slotDraft.time}
                onSaved={loadData}
              />
            )}
          </div>
        </header>
        {user.mustChangePassword && (
          <div className="notice">
            Tu cuenta usa una contraseña temporal. Cambiala desde Configuración.
          </div>
        )}
        {view === "agenda" &&
          visualReservations.some(
            (item) =>
              item.status !== "cancelado" &&
              item.bookingTypeId !== "type-block" &&
              !item.coverage?.length,
          ) && (
            <section className="staffing-alert" role="status">
              {
                visualReservations.filter(
                  (item) =>
                    item.status !== "cancelado" &&
                    item.bookingTypeId !== "type-block" &&
                    !item.coverage?.length,
                ).length
              }{" "}
              reservas sin personal asignado esta semana.
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setReservationCoverageFilter("missing");
                  setView("reservas");
                }}
              >
                Revisar reservas sin personal
              </Button>
            </section>
          )}
        {view === "agenda" && (
          <AgendaView
            days={days}
            reservations={visible}
            loading={loading}
            weekStart={weekStart}
            setWeekStart={changeWeek}
            courtFilter={courtFilter}
            setCourtFilter={setCourtFilter}
            staffFilter={staffFilter}
            setStaffFilter={setStaffFilter}
            staff={data?.staff ?? []}
            dragged={dragged}
            setDragged={setDragged}
            onDropReservation={moveReservation}
            onCreateAt={(date, time) => {
              setSlotDraft({ date, time });
              setCreateOpen(true);
            }}
            onEditReservation={setEditing}
            pendingCount={pendingMoves.length}
            onUndo={undoMove}
            onSave={saveMoves}
            savingMoves={savingMoves}
            moveTarget={moveTarget}
            onCancelMove={() => setMoveTarget(null)}
          />
        )}
        {view === "reservas" && (
          <ReservationsView
            reservations={visualReservations}
            staff={data?.staff ?? []}
            weekStart={weekStart}
            onWeekChange={changeWeek}
            onEdit={setEditing}
            coverageFilter={reservationCoverageFilter}
            setCoverageFilter={setReservationCoverageFilter}
          />
        )}
        {view === "cobros" && (
          <PaymentsView
            data={data}
            open={paymentOpen}
            setOpen={setPaymentOpen}
            onSaved={loadData}
          />
        )}
        {view === "personal" && (
          <StaffView
            data={data}
            open={workOpen}
            setOpen={setWorkOpen}
            onSaved={loadData}
            weekStart={weekStart}
            onWeekChange={changeWeek}
          />
        )}
        {view === "reportes" && (
          <IncomePanel
            weekStart={weekStart}
            onWeekChange={(value) => changeWeek(mondayForKey(value))}
          />
        )}
        {view === "config" && (
          <ConfigView
            user={user}
            onPasswordChanged={() =>
              setUser({ ...user, mustChangePassword: false })
            }
          />
        )}
        <EditReservationDialog
          reservation={editing}
          setReservation={setEditing}
          onSaved={loadData}
          onMove={(reservation) => {
            setEditing(null);
            setMoveTarget(reservation);
            toast.message("Tocá el horario de destino en la agenda");
          }}
        />
      </section>
    </main>
  );
}

function LoginScreen({ onLogin }: { onLogin: (user: User) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          username: form.get("username"),
          password: form.get("password"),
        }),
      });
      const payload = (await response.json()) as { user: User; error?: string };
      if (!response.ok) setError(payload.error ?? "No se pudo ingresar");
      else onLogin(payload.user);
    } catch {
      setError(
        "No se pudo conectar con el servidor. Actualizá la página e intentá nuevamente.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="login-page">
      <section className="login-card">
        <div className="login-brand">
          <div className="brand-mark">MN</div>
          <div>
            <strong>Madryn Norte</strong>
            <span>Turnos, cobros y personal</span>
          </div>
        </div>
        <div>
          <p className="eyebrow">Acceso al sistema</p>
          <h1>Ingresá a la gestión</h1>
          <p className="login-copy">
            La información queda sincronizada para todo el equipo.
          </p>
        </div>
        <form onSubmit={submit} className="login-form">
          <label>
            Usuario
            <Input
              name="username"
              defaultValue="admin"
              autoComplete="username"
              required
            />
          </label>
          <label>
            Contraseña
            <Input
              name="password"
              type="password"
              autoComplete="current-password"
              required
            />
          </label>
          {error && <p className="form-error">{error}</p>}
          <Button disabled={busy} size="lg">
            {busy ? "Ingresando…" : "Ingresar"}
          </Button>
        </form>
      </section>
    </main>
  );
}

function AgendaView({
  days,
  reservations,
  loading,
  weekStart,
  setWeekStart,
  courtFilter,
  setCourtFilter,
  staffFilter,
  setStaffFilter,
  staff,
  dragged,
  setDragged,
  onDropReservation,
  onCreateAt,
  onEditReservation,
  pendingCount,
  onUndo,
  onSave,
  savingMoves,
  moveTarget,
  onCancelMove,
}: {
  days: { key: string; short: string; label: string }[];
  reservations: Reservation[];
  loading: boolean;
  weekStart: string;
  setWeekStart: (value: string) => void;
  courtFilter: string;
  setCourtFilter: (value: string) => void;
  staffFilter: string;
  setStaffFilter: (value: string) => void;
  staff: { id: string; name: string; active: boolean }[];
  dragged: Reservation | null;
  setDragged: (value: Reservation | null) => void;
  onDropReservation: (
    reservation: Reservation,
    day: string,
    time: string,
    copy?: boolean,
  ) => void;
  onCreateAt: (date: string, time: string) => void;
  onEditReservation: (reservation: Reservation) => void;
  pendingCount: number;
  onUndo: () => void;
  onSave: () => void;
  savingMoves: boolean;
  moveTarget: Reservation | null;
  onCancelMove: () => void;
}) {
  const [mobileDay, setMobileDay] = useState(days[0]?.key ?? weekStart);
  const [compactOnly, setCompactOnly] = useState(false);
  const [zoom, setZoom] = useState(42);
  const [mobileWeek, setMobileWeek] = useState(true);
  const [touchDraggingId, setTouchDraggingId] = useState<string | null>(null);
  const [touchDropKey, setTouchDropKey] = useState<string | null>(null);
  const suppressBookingClick = useRef(false);
  const pointerDrag = useRef<Reservation | null>(null);
  const scheduleElement = useRef<HTMLElement | null>(null);
  const zoomRef = useRef(zoom);
  const pinching = useRef(false);
  const dragCapture = useRef<{ element: HTMLSpanElement; id: number } | null>(
    null,
  );
  useLayoutEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);
  useEffect(() => {
    const element = scheduleElement.current;
    if (!element || compactOnly) return;
    return attachSchedulePinch(element, {
      getZoom: () => zoomRef.current,
      setZoom: (value) => {
        zoomRef.current = value;
        setZoom(value);
      },
      onStart: () => {
        pinching.current = true;
        pointerDrag.current = null;
        suppressBookingClick.current = true;
        const capture = dragCapture.current;
        if (capture?.element.hasPointerCapture(capture.id))
          capture.element.releasePointerCapture(capture.id);
        dragCapture.current = null;
        setDragged(null);
        setTouchDraggingId(null);
        setTouchDropKey(null);
      },
      onEnd: () => {
        pinching.current = false;
        window.setTimeout(() => {
          suppressBookingClick.current = false;
        }, 350);
      },
    });
  }, [compactOnly, setDragged]);
  const slotAtPoint = (x: number, y: number) => {
    const element = document.elementFromPoint(x, y);
    const column = element?.closest<HTMLElement>(".day-column[data-day]");
    const row = column
      ? Math.floor((y - column.getBoundingClientRect().top) / zoom)
      : -1;
    const day = column?.dataset.day;
    const time = hours[row];
    return day && time ? { day, time } : null;
  };
  const startBookingPointer = (
    event: ReactPointerEvent<HTMLSpanElement>,
    reservation: Reservation,
  ) => {
    if (pinching.current || !event.isPrimary) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragCapture.current = { element: event.currentTarget, id: event.pointerId };
    pointerDrag.current = reservation;
    suppressBookingClick.current = true;
    setTouchDraggingId(reservation.id);
  };
  const moveBookingPointer = (event: ReactPointerEvent<HTMLSpanElement>) => {
    if (!pointerDrag.current) return;
    const target = slotAtPoint(event.clientX, event.clientY);
    setTouchDropKey(target ? `${target.day}-${target.time}` : null);
  };
  const endBookingPointer = (event: ReactPointerEvent<HTMLSpanElement>) => {
    const reservation = pointerDrag.current;
    if (!reservation) return;
    if (event.type !== "pointercancel") {
      const target = slotAtPoint(event.clientX, event.clientY);
      if (target)
        onDropReservation(reservation, target.day, target.time, event.altKey);
    }
    window.setTimeout(() => (suppressBookingClick.current = false), 300);
    pointerDrag.current = null;
    dragCapture.current = null;
    setDragged(null);
    setTouchDraggingId(null);
    setTouchDropKey(null);
  };
  const jumpToDate = (value: string) => {
    if (!value) return;
    setMobileDay(value);
    setWeekStart(mondayForKey(value));
  };
  const activeMobileDay = days.some((day) => day.key === mobileDay)
    ? mobileDay
    : (days[0]?.key ?? weekStart);
  return (
    <>
      <div className="toolbar">
        <div className="week-picker">
          <Button
            variant="outline"
            size="icon"
            onClick={() => setWeekStart(addDays(weekStart, -7))}
            aria-label="Semana anterior"
          >
            <ChevronLeft />
          </Button>
          <div>
            <strong>
              {days[0].label} al {days[6].label}
            </strong>
            <span>Agenda semanal · {reservations.length} turnos</span>
          </div>
          <Button
            variant="outline"
            size="icon"
            onClick={() => setWeekStart(addDays(weekStart, 7))}
            aria-label="Semana siguiente"
          >
            <ChevronRight />
          </Button>
          <Button variant="outline" onClick={() => setWeekStart(mondayOf())}>
            Hoy
          </Button>
        </div>
        <label className="date-jump">
          <CalendarSearch />
          <span>Ir a fecha</span>
          <Input
            type="date"
            value={activeMobileDay}
            onChange={(event) => jumpToDate(event.target.value)}
            aria-label="Buscar una fecha"
          />
        </label>
        <div className="toolbar-right">
          <div className="view-toggle">
            <Button
              variant={compactOnly ? "outline" : "default"}
              size="sm"
              onClick={() => setCompactOnly(false)}
            >
              <LayoutGrid /> Calendario
            </Button>
            <Button
              variant={compactOnly ? "default" : "outline"}
              size="sm"
              onClick={() => setCompactOnly(true)}
            >
              <List /> Solo turnos
            </Button>
          </div>
          {!compactOnly && (
            <div className="mobile-view-toggle" aria-label="Vista móvil">
              <Button
                variant={mobileWeek ? "default" : "outline"}
                size="sm"
                onClick={() => setMobileWeek(true)}
              >
                Semana
              </Button>
              <Button
                variant={mobileWeek ? "outline" : "default"}
                size="sm"
                onClick={() => setMobileWeek(false)}
              >
                Día
              </Button>
            </div>
          )}
          {!compactOnly && (
            <label className="zoom-control">
              <button
                type="button"
                onClick={() => setZoom((value) => Math.max(12, value - 4))}
                aria-label="Alejar calendario"
              >
                <Minus />
              </button>
              <ZoomIn />
              <input
                type="range"
                min="12"
                max="86"
                step="2"
                value={zoom}
                onChange={(event) => setZoom(Number(event.target.value))}
                aria-label="Zoom del calendario"
              />
              <button
                type="button"
                onClick={() => setZoom((value) => Math.min(86, value + 4))}
                aria-label="Acercar calendario"
              >
                <Plus />
              </button>
            </label>
          )}
          <Filter className="filter-icon" />
          <NativeSelect
            value={courtFilter}
            onChange={(event) => setCourtFilter(event.target.value)}
          >
            <NativeSelectOption value="all">
              Todas las canchas
            </NativeSelectOption>
            {courtOptions.map((court) => (
              <NativeSelectOption value={court.id} key={court.id}>
                {court.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <div className="court-legend" aria-label="Referencia de canchas">
            <span className="court-main-key">Cancha 7</span>
            <span className="court-multi-key">Fútbol 5</span>
          </div>
          <NativeSelect
            value={staffFilter}
            onChange={(event) => setStaffFilter(event.target.value)}
            aria-label="Filtrar por personal"
          >
            <NativeSelectOption value="all">
              Todo el personal
            </NativeSelectOption>
            <NativeSelectOption value="unassigned">
              Sin cobertura asignada
            </NativeSelectOption>
            {staff.map((person) => (
              <NativeSelectOption key={person.id} value={person.id}>
                {person.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          {pendingCount > 0 && (
            <div className="pending-actions">
              <span>{pendingCount} cambio(s) sin guardar</span>
              <Button variant="outline" size="sm" onClick={onUndo}>
                <RotateCcw /> Deshacer
              </Button>
              <Button size="sm" onClick={onSave} disabled={savingMoves}>
                <Save /> {savingMoves ? "Guardando…" : "Guardar cambios"}
              </Button>
            </div>
          )}
        </div>
      </div>
      <div className="agenda-help">
        {moveTarget ? (
          <>
            <strong>
              Moviendo: {moveTarget.clientName}. Tocá el horario de destino.
            </strong>
            <Button size="sm" variant="outline" onClick={onCancelMove}>
              Cancelar movimiento
            </Button>
          </>
        ) : (
          <span>
            Deslizá para recorrer la agenda. Abrí un turno para moverlo o
            copiarlo. En PC: Alt + arrastrar copia.
          </span>
        )}
      </div>
      {!compactOnly && !mobileWeek && (
        <div className="mobile-days" aria-label="Días de la semana">
          {days.map((day) => (
            <button
              type="button"
              key={day.key}
              className={activeMobileDay === day.key ? "selected" : ""}
              aria-pressed={activeMobileDay === day.key}
              onClick={() => setMobileDay(day.key)}
            >
              <span>{day.short}</span>
              <strong>{day.label.split(" ")[0]}</strong>
            </button>
          ))}
        </div>
      )}
      {compactOnly ? (
        <section className="compact-agenda" aria-busy={loading}>
          {days.map((day) => {
            const dayReservations = reservations
              .filter((item) => localParts(item.startsAt).date === day.key)
              .sort((a, b) =>
                a.courtId === b.courtId
                  ? Date.parse(a.startsAt) - Date.parse(b.startsAt)
                  : a.courtId === "court-main"
                    ? -1
                    : 1,
              );
            return (
              <article key={day.key} className="compact-day">
                <header>
                  <strong>
                    {day.short} {day.label}
                  </strong>
                  <span>{dayReservations.length} turnos</span>
                </header>
                {dayReservations.length ? (
                  dayReservations.map((item) => {
                    const parts = localParts(item.startsAt);
                    return (
                      <button
                        key={item.id}
                        className={`compact-booking status-${item.status}`}
                        onClick={() => onEditReservation(item)}
                      >
                        <i style={{ background: item.color }} />
                        <span>
                          <strong>
                            {parts.time} · {item.clientName}
                          </strong>
                          <small>
                            {item.courtName} · {item.status} · cargó{" "}
                            {item.createdByName}
                          </small>
                          <small>
                            Cubre:{" "}
                            {item.coverage
                              ?.map((person) => person.name)
                              .join(", ") || "Sin asignar"}
                          </small>
                        </span>
                      </button>
                    );
                  })
                ) : (
                  <p>Sin reservas</p>
                )}
              </article>
            );
          })}
        </section>
      ) : (
        <section
          ref={scheduleElement}
          className={`schedule-card ${mobileWeek ? "mobile-week" : "mobile-day"}`}
          aria-busy={loading}
          data-density={zoom < 26 ? "compact" : "normal"}
          aria-label="Agenda: separá o juntá dos dedos para cambiar el zoom"
          style={
            {
              "--slot-height": `${zoom}px`,
              "--day-width": `${Math.round(zoom * 3)}px`,
              "--booking-font-size": `${Math.max(7, zoom * 0.3)}px`,
              "--booking-meta-size": `${Math.max(7, zoom * 0.18)}px`,
            } as CSSProperties
          }
        >
          <div className="schedule-grid">
            <div className="corner-cell">Hora</div>
            {days.map((day, index) => (
              <div
                className={`day-header ${index === 0 ? "today" : ""} ${activeMobileDay === day.key ? "mobile-active" : ""}`}
                key={day.key}
                data-day={day.key}
              >
                <span>{day.short}</span>
                <strong>{day.label}</strong>
              </div>
            ))}
            <div className="time-column">
              {hours.map((hour) => (
                <div key={hour}>{hour}</div>
              ))}
            </div>
            {days.map((day, dayIndex) => (
              <div
                className={`day-column ${dayIndex === 0 ? "today-column" : ""} ${activeMobileDay === day.key ? "mobile-active" : ""}`}
                key={day.key}
                data-day={day.key}
              >
                {hours.map((hour) => (
                  <button
                    className="slot"
                    key={hour}
                    data-drop-day={day.key}
                    data-drop-time={hour}
                    data-touch-target={
                      touchDropKey === `${day.key}-${hour}` ? "true" : undefined
                    }
                    onClick={() => {
                      if (pinching.current || suppressBookingClick.current)
                        return;
                      if (moveTarget)
                        onDropReservation(moveTarget, day.key, hour);
                      else onCreateAt(day.key, hour);
                    }}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={(event) => {
                      event.preventDefault();
                      if (dragged)
                        void onDropReservation(
                          dragged,
                          day.key,
                          hour,
                          event.altKey,
                        );
                      setDragged(null);
                    }}
                    aria-label={`Crear o mover reserva el ${day.short} a las ${hour}`}
                  />
                ))}
                {reservations
                  .filter((item) => localParts(item.startsAt).date === day.key)
                  .sort((a, b) =>
                    a.courtId === b.courtId
                      ? Date.parse(a.startsAt) - Date.parse(b.startsAt)
                      : a.courtId === "court-main"
                        ? 1
                        : -1,
                  )
                  .map((item) => {
                    const parts = localParts(item.startsAt);
                    const [hour, minute] = parts.time.split(":").map(Number);
                    const start = (hour - startHour) * 2 + minute / 30;
                    const shared = reservations.some(
                      (other) =>
                        other.id !== item.id &&
                        other.courtId !== item.courtId &&
                        other.status !== "cancelado" &&
                        item.status !== "cancelado" &&
                        Date.parse(other.startsAt) < Date.parse(item.endsAt) &&
                        Date.parse(other.endsAt) > Date.parse(item.startsAt),
                    );
                    const span =
                      (Date.parse(item.endsAt) - Date.parse(item.startsAt)) /
                      1800000;
                    const cardHeight = span * zoom - 9;
                    const people =
                      item.coverage?.map((person) => person.name).join(", ") ||
                      "Sin asignar";
                    const details = `${item.clientName}. ${parts.time} a ${localParts(item.endsAt).time}. ${item.courtName}. Cargó: ${item.createdByName}. Cubre: ${people}.`;
                    return (
                      <button
                        draggable
                        title={details}
                        aria-label={details}
                        data-label-size={
                          cardHeight < 14
                            ? "marker"
                            : cardHeight < 34
                              ? "tiny"
                              : cardHeight < 66
                                ? "short"
                                : "full"
                        }
                        data-narrow={shared ? "true" : undefined}
                        onClick={() => {
                          if (suppressBookingClick.current) return;
                          onEditReservation(item);
                        }}
                        onDragStart={(event) => {
                          event.dataTransfer.effectAllowed = "copyMove";
                          event.dataTransfer.setData("text/plain", item.id);
                          setDragged(item);
                        }}
                        onDragEnd={() => setDragged(null)}
                        onContextMenu={(event) => event.preventDefault()}
                        key={item.id}
                        className={`booking court-${item.courtId === "court-main" ? "main" : "multi"} status-${item.status} ${touchDraggingId === item.id ? "touch-dragging" : ""}`}
                        style={
                          {
                            top: `calc(${start} * var(--slot-height) + 5px)`,
                            height: `calc(${span} * var(--slot-height) - 9px)`,
                            background: item.color,
                            left:
                              shared && item.courtId !== "court-main"
                                ? "51%"
                                : "4px",
                            right:
                              shared && item.courtId === "court-main"
                                ? "51%"
                                : "4px",
                            zIndex: item.courtId === "court-main" ? 5 : 4,
                            "--booking-lines":
                              cardHeight < 22 ? 1 : cardHeight < 34 ? 2 : 3,
                          } as CSSProperties
                        }
                      >
                        <span
                          className="booking-drag-handle"
                          role="button"
                          aria-label={`Arrastrar ${item.clientName}`}
                          tabIndex={-1}
                          onClick={(event) => event.stopPropagation()}
                          onPointerDown={(event) =>
                            startBookingPointer(event, item)
                          }
                          onPointerMove={moveBookingPointer}
                          onPointerUp={endBookingPointer}
                          onPointerCancel={endBookingPointer}
                        >
                          <Move />
                        </span>
                        <strong className="booking-title">
                          {item.clientName}
                        </strong>
                        <small className="booking-people booking-author">
                          Cargó: {item.createdByName}
                        </small>
                        <small className="booking-people booking-coverage">
                          Cubre: {people}
                        </small>
                        <span className="booking-time">
                          {parts.time} ·{" "}
                          {item.courtId === "court-main" ? "F7" : "F5"}
                          {item.depositPaid > 0 ? " · Seña" : ""}
                        </span>
                        <span className="booking-balance">
                          {item.paymentMode === "mensual"
                            ? "Abono mensual"
                            : item.balance > 0
                              ? `Saldo ${money.format(item.balance)}`
                              : item.status}
                        </span>
                      </button>
                    );
                  })}
              </div>
            ))}
          </div>
        </section>
      )}
    </>
  );
}

function NewReservationDialog({
  open,
  setOpen,
  defaultDate,
  defaultTime,
  onSaved,
}: {
  open: boolean;
  setOpen: (value: boolean) => void;
  defaultDate: string;
  defaultTime: string;
  onSaved: () => Promise<void>;
}) {
  const [paymentMode, setPaymentMode] = useState("por_encuentro");
  const [courtId, setCourtId] = useState("court-main");
  const [bookingTypeId, setBookingTypeId] = useState("type-rental");
  const [busy, setBusy] = useState(false);
  const selectedType =
    typeOptions.find(([id]) => id === bookingTypeId) ?? typeOptions[0];
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const form = new FormData(event.currentTarget);
      const date = String(form.get("date"));
      const time = String(form.get("time"));
      const duration = Number(form.get("duration"));
      const type =
        typeOptions.find(([id]) => id === form.get("bookingTypeId")) ??
        typeOptions[0];
      const startsAt = toIso(date, time);
      const endsAt = new Date(
        Date.parse(startsAt) + duration * 60000,
      ).toISOString();
      const body = Object.fromEntries(form.entries());
      const response = await fetch("/api/reservations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...body,
          coverage: await resolveCoverage(form),
          startsAt,
          endsAt,
          color: body.color || type[2],
          repeatWeekly: bookingTypeId === "type-fixed",
        }),
      });
      const result = (await response.json()) as MutationResult;
      if (!response.ok) toast.error(result.error);
      else {
        const createdCount = Number(result.createdCount ?? 1);
        const skippedCount = Array.isArray(result.skipped)
          ? result.skipped.length
          : 0;
        toast.success(
          bookingTypeId === "type-fixed"
            ? "Turno fijo creado · continuidad semanal"
            : createdCount > 1
              ? `${createdCount} turnos fijos creados`
              : "Reserva creada",
          skippedCount
            ? {
                description: `${skippedCount} fechas ocupadas fueron omitidas.`,
              }
            : undefined,
        );
        setOpen(false);
        await onSaved();
      }
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "No se pudo guardar la reserva.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setPaymentMode("por_encuentro");
          setCourtId("court-main");
          setBookingTypeId("type-rental");
        }
      }}
    >
      <DialogTrigger asChild>
        <Button className="new-booking" onClick={() => setOpen(true)}>
          <Plus /> Nueva reserva
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Nueva reserva</DialogTitle>
          <DialogDescription>
            La disponibilidad se valida nuevamente al guardar para evitar
            superposiciones.
          </DialogDescription>
        </DialogHeader>
        <form
          key={`${defaultDate}-${defaultTime}`}
          className="form-grid"
          onSubmit={submit}
        >
          <label className="span-2">
            Cliente, equipo o institución
            <Input name="clientName" required />
          </label>
          <label>
            Teléfono
            <Input name="phone" inputMode="tel" />
          </label>
          <label>
            Cancha
            <NativeSelect
              name="courtId"
              value={courtId}
              onChange={(event) => setCourtId(event.target.value)}
              className="w-full"
            >
              {courtOptions.map((court) => (
                <NativeSelectOption key={court.id} value={court.id}>
                  {court.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </label>
          <label>
            Fecha
            <Input
              name="date"
              type="date"
              defaultValue={defaultDate}
              required
            />
          </label>
          <label>
            Hora
            <Input
              name="time"
              type="time"
              defaultValue={defaultTime}
              step="1800"
              required
            />
          </label>
          <label>
            Duración
            <NativeSelect name="duration" defaultValue="60" className="w-full">
              {[30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 360, 480].map(
                (minutes) => (
                  <NativeSelectOption value={minutes} key={minutes}>
                    {minutes < 60 ? "30 min" : `${minutes / 60} h`}
                  </NativeSelectOption>
                ),
              )}
            </NativeSelect>
          </label>
          <label>
            Tipo
            <NativeSelect
              name="bookingTypeId"
              value={bookingTypeId}
              onChange={(event) => {
                setBookingTypeId(event.target.value);
                if (event.target.value === "type-monthly")
                  setPaymentMode("mensual");
              }}
              className="w-full"
            >
              {typeOptions.map(([id, name]) => (
                <NativeSelectOption value={id} key={id}>
                  {name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </label>
          {bookingTypeId === "type-fixed" && (
            <p className="span-2 recurrence-field">
              Se repite cada semana de forma continua. Al eliminar, podés elegir
              solo esa fecha o detener la continuidad.
            </p>
          )}
          <label>
            Estado
            <NativeSelect name="status" className="w-full">
              <NativeSelectOption value="pendiente">
                Pendiente
              </NativeSelectOption>
              <NativeSelectOption value="confirmado">
                Confirmado
              </NativeSelectOption>
              <NativeSelectOption value="cancelado">
                Cancelado
              </NativeSelectOption>
            </NativeSelect>
          </label>
          <label>
            Modalidad de pago
            <NativeSelect
              name="paymentMode"
              value={paymentMode}
              onChange={(event) => setPaymentMode(event.target.value)}
              className="w-full"
            >
              <NativeSelectOption value="por_encuentro">
                Por encuentro
              </NativeSelectOption>
              <NativeSelectOption value="mensual">
                Abono mensual
              </NativeSelectOption>
              <NativeSelectOption value="bonificado">
                Bonificado
              </NativeSelectOption>
            </NativeSelect>
          </label>
          <label>
            Precio del turno
            <Input
              key={`${courtId}-${paymentMode}`}
              name="listPrice"
              type="number"
              min="0"
              step="100"
              defaultValue={
                courtOptions.find((court) => court.id === courtId)?.price ?? 0
              }
              disabled={paymentMode === "mensual"}
            />
            {paymentMode === "mensual" && (
              <small>
                El abono se registra después en Cobros, sin modificar la agenda.
              </small>
            )}
          </label>
          <ColorField key={bookingTypeId} defaultValue={selectedType[2]} />
          <label>
            Descuento
            <NativeSelect name="discountType" className="w-full">
              <NativeSelectOption value="none">
                Sin descuento
              </NativeSelectOption>
              <NativeSelectOption value="amount">Importe</NativeSelectOption>
              <NativeSelectOption value="percent">
                Porcentaje
              </NativeSelectOption>
            </NativeSelect>
          </label>
          <label>
            Valor del descuento
            <Input
              name="discountValue"
              type="number"
              min="0"
              defaultValue="0"
            />
          </label>
          <label>
            Motivo
            <Input name="discountReason" />
          </label>
          <label className="span-2">
            Observaciones
            <Input name="notes" />
          </label>
          <CoverageFields />
          {paymentMode === "por_encuentro" && (
            <details className="initial-deposit span-2">
              <summary>Registrar seña recibida</summary>
              <div className="form-grid">
                <label>
                  Importe de la seña
                  <Input
                    name="depositAmount"
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    placeholder="Sin seña"
                  />
                </label>
                <label>
                  Recibió
                  <select name="depositRecipient" defaultValue="">
                    <option value="">Elegir destino</option>
                    <option value="madryn_norte">Madryn Norte</option>
                    <option value="buffet_madryn_norte">
                      Buffet Madryn Norte
                    </option>
                  </select>
                </label>
                <label>
                  Medio
                  <select name="depositMethod">
                    <option value="efectivo">Efectivo</option>
                    <option value="transferencia">Transferencia</option>
                    <option value="mercado_pago">Mercado Pago</option>
                  </select>
                </label>
              </div>
            </details>
          )}
          <div className="form-actions span-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
            >
              Cancelar
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Guardando…" : "Guardar reserva"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ColorField({ defaultValue }: { defaultValue: string }) {
  const [value, setValue] = useState(defaultValue.toUpperCase());
  return (
    <fieldset className="color-picker">
      <legend>Color</legend>
      <input type="hidden" name="color" value={value} />
      <div className="color-swatches">
        {colorChoices.map((choice) => (
          <button
            key={`${choice.name}-${choice.color}`}
            type="button"
            className={`color-swatch ${value === choice.color ? "selected" : ""}`}
            onClick={() => setValue(choice.color)}
            title={choice.name}
            aria-label={`Usar color de ${choice.name}`}
            aria-pressed={value === choice.color}
          >
            <span style={{ backgroundColor: choice.color }} />
          </button>
        ))}
        <label className="custom-color" title="Elegir otro color">
          <input
            type="color"
            value={value}
            onChange={(event) => setValue(event.target.value.toUpperCase())}
            aria-label="Elegir otro color"
          />
          <span>Otro</span>
        </label>
      </div>
    </fieldset>
  );
}

function MoveScopeDialog({
  open,
  onChoose,
  onCancel,
  busy = false,
}: {
  open: boolean;
  onChoose: (scope: "one" | "series") => void;
  onCancel: () => void;
  busy?: boolean;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!value && !busy) onCancel();
      }}
    >
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>¿Cómo querés mover el turno fijo?</DialogTitle>
          <DialogDescription>
            El cambio puede ser provisorio o continuar desde esta fecha. Las
            reservas anteriores se conservan.
          </DialogDescription>
        </DialogHeader>
        <div className="move-scope-options">
          <Button
            disabled={busy}
            variant="outline"
            onClick={() => onChoose("one")}
          >
            Solo esta fecha · provisorio
          </Button>
          <Button disabled={busy} onClick={() => onChoose("series")}>
            Esta fecha y toda la continuidad
          </Button>
          <Button disabled={busy} variant="ghost" onClick={onCancel}>
            Cancelar
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function EditReservationDialog({
  reservation,
  setReservation,
  onSaved,
  onMove,
}: {
  reservation: Reservation | null;
  setReservation: (value: Reservation | null) => void;
  onSaved: () => Promise<void>;
  onMove: (reservation: Reservation) => void;
}) {
  if (!reservation) return null;
  return (
    <EditReservationForm
      key={reservation.id}
      reservation={reservation}
      setReservation={setReservation}
      onSaved={onSaved}
      onMove={onMove}
    />
  );
}

function EditReservationForm({
  reservation,
  setReservation,
  onSaved,
  onMove,
}: {
  reservation: Reservation;
  setReservation: (value: Reservation | null) => void;
  onSaved: () => Promise<void>;
  onMove: (reservation: Reservation) => void;
}) {
  const [paymentMode, setPaymentMode] = useState(reservation.paymentMode);
  const [bookingTypeId, setBookingTypeId] = useState(reservation.bookingTypeId);
  const [busy, setBusy] = useState(false);
  const parts = localParts(reservation.startsAt);
  const duration =
    (Date.parse(reservation.endsAt) - Date.parse(reservation.startsAt)) / 60000;
  const [copyDate, setCopyDate] = useState(addDays(parts.date, 7));
  const [copyTime, setCopyTime] = useState(parts.time);
  const [actionBusy, setActionBusy] = useState(false);
  const [deleteChoicesOpen, setDeleteChoicesOpen] = useState(false);
  const [showCopy, setShowCopy] = useState(false);
  const [pendingEdit, setPendingEdit] = useState<Record<
    string,
    unknown
  > | null>(null);
  const isRecurring = Boolean(
    reservation.recurrenceId ||
      (reservation.bookingTypeId === "type-fixed" && reservation.seriesId),
  );

  const copyReservation = async () => {
    setActionBusy(true);
    const startsAt = toIso(copyDate, copyTime);
    const endsAt = new Date(
      Date.parse(startsAt) + duration * 60000,
    ).toISOString();
    const response = await fetch("/api/reservations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        clientName: reservation.clientName,
        phone: reservation.phone,
        courtId: reservation.courtId,
        bookingTypeId: reservation.bookingTypeId,
        startsAt,
        endsAt,
        status: reservation.status,
        color: reservation.color,
        notes: reservation.notes,
        paymentMode: reservation.paymentMode,
        listPrice: reservation.listPrice,
        repeatWeekly: false,
      }),
    });
    const result = (await response.json()) as MutationResult;
    setActionBusy(false);
    if (!response.ok) toast.error(result.error);
    else {
      toast.success("Reserva copiada", {
        description: `${copyDate} a las ${copyTime}`,
      });
      setReservation(null);
      await onSaved();
    }
  };

  const deleteReservation = async (scope: "one" | "series") => {
    const message =
      scope === "series"
        ? "¿Detener esta continuidad desde esta fecha? Los turnos anteriores se conservan."
        : "¿Eliminar solamente esta reserva?";
    if (!window.confirm(message)) return;
    setActionBusy(true);
    const response = await fetch(
      `/api/reservations/${reservation.id}?scope=${scope}`,
      { method: "DELETE" },
    );
    const result = (await response.json()) as MutationResult;
    setActionBusy(false);
    if (!response.ok) toast.error(result.error);
    else {
      toast.success(
        scope === "series"
          ? `${result.deleted} turnos eliminados`
          : "Reserva eliminada",
      );
      setReservation(null);
      await onSaved();
    }
  };
  const saveEdit = async (
    body: Record<string, unknown>,
    moveScope: "one" | "series" = "one",
  ) => {
    setBusy(true);
    try {
      const response = await fetch(`/api/reservations/${reservation.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...body,
          moveScope,
          version: reservation.version,
          finalPrice: body.listPrice,
        }),
      });
      const result = (await response.json()) as MutationResult;
      if (!response.ok) toast.error(result.error);
      else {
        toast.success("Reserva actualizada");
        setPendingEdit(null);
        await onSaved();
        setReservation(null);
      }
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "No se pudo guardar la reserva.",
      );
    } finally {
      setBusy(false);
    }
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const startsAt = toIso(String(form.get("date")), String(form.get("time")));
    const endsAt = new Date(
      Date.parse(startsAt) + Number(form.get("duration")) * 60000,
    ).toISOString();
    setBusy(true);
    try {
      const body: Record<string, unknown> = {
        ...Object.fromEntries(form.entries()),
        startsAt,
        endsAt,
        coverage: await resolveCoverage(form),
      };
      if (
        isRecurring &&
        (startsAt !== reservation.startsAt ||
          endsAt !== reservation.endsAt ||
          body.courtId !== reservation.courtId)
      ) {
        setPendingEdit(body);
        setBusy(false);
      } else await saveEdit(body);
    } catch (error) {
      setBusy(false);
      toast.error(
        error instanceof Error
          ? error.message
          : "No se pudo guardar la reserva.",
      );
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) setReservation(null);
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <MoveScopeDialog
          open={Boolean(pendingEdit)}
          busy={busy}
          onCancel={() => setPendingEdit(null)}
          onChoose={(scope) => {
            if (pendingEdit) void saveEdit(pendingEdit, scope);
          }}
        />
        <DialogHeader>
          <DialogTitle>Editar reserva</DialogTitle>
          <DialogDescription>
            Creada por {reservation.createdByName}. Podés cambiar el horario, la
            cancha y el color.
          </DialogDescription>
        </DialogHeader>
        <div className="reservation-quick-actions">
          <Button
            type="button"
            variant="outline"
            onClick={() => onMove(reservation)}
          >
            <Move /> Mover
          </Button>
          <Button
            type="button"
            variant={showCopy ? "default" : "outline"}
            onClick={() => setShowCopy(!showCopy)}
          >
            <Copy /> Copiar
          </Button>
          <a className="button-link secondary" href="#reservation-coverage">
            Personal
          </a>
        </div>
        <ReservationPayment reservation={reservation} onSaved={onSaved} />
        {showCopy && (
          <section className="copy-panel">
            <div className="copy-panel-title">
              <Copy />
              <strong>Copiar a otra fecha y hora</strong>
            </div>
            <label>
              Fecha
              <Input
                type="date"
                value={copyDate}
                onChange={(event) => setCopyDate(event.target.value)}
              />
            </label>
            <label>
              Hora
              <Input
                type="time"
                step="1800"
                value={copyTime}
                onChange={(event) => setCopyTime(event.target.value)}
              />
            </label>
            <Button
              type="button"
              onClick={copyReservation}
              disabled={actionBusy || !copyDate || !copyTime}
            >
              Crear copia
            </Button>
          </section>
        )}
        <form key={reservation.id} className="form-grid" onSubmit={submit}>
          <label className="span-2">
            Cliente, equipo o institución
            <Input
              name="clientName"
              defaultValue={reservation.clientName}
              required
            />
          </label>
          <label>
            Teléfono
            <Input name="phone" defaultValue={reservation.phone} />
          </label>
          <label>
            Cancha
            <NativeSelect
              name="courtId"
              defaultValue={reservation.courtId}
              className="w-full"
            >
              {courtOptions.map((court) => (
                <NativeSelectOption key={court.id} value={court.id}>
                  {court.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </label>
          <label>
            Fecha
            <Input name="date" type="date" defaultValue={parts.date} required />
          </label>
          <label>
            Hora
            <Input
              name="time"
              type="time"
              defaultValue={parts.time}
              step="1800"
              required
            />
          </label>
          <label>
            Duración
            <NativeSelect
              name="duration"
              defaultValue={String(duration)}
              className="w-full"
            >
              {[30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 360, 480].map(
                (minutes) => (
                  <NativeSelectOption value={minutes} key={minutes}>
                    {minutes < 60 ? "30 min" : `${minutes / 60} h`}
                  </NativeSelectOption>
                ),
              )}
            </NativeSelect>
          </label>
          <label>
            Estado
            <NativeSelect
              name="status"
              defaultValue={reservation.status}
              className="w-full"
            >
              <NativeSelectOption value="pendiente">
                Pendiente
              </NativeSelectOption>
              <NativeSelectOption value="confirmado">
                Confirmado
              </NativeSelectOption>
              <NativeSelectOption value="cancelado">
                Cancelado
              </NativeSelectOption>
            </NativeSelect>
          </label>
          <label>
            Tipo de turno
            <NativeSelect
              name="bookingTypeId"
              value={bookingTypeId}
              onChange={(event) => {
                setBookingTypeId(event.target.value);
                if (event.target.value === "type-monthly")
                  setPaymentMode("mensual");
              }}
            >
              {typeOptions.map(([id, name]) => (
                <NativeSelectOption key={id} value={id}>
                  {name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </label>
          <label>
            Modalidad de pago
            <NativeSelect
              name="paymentMode"
              value={paymentMode}
              onChange={(event) => setPaymentMode(event.target.value)}
              className="w-full"
            >
              <NativeSelectOption value="por_encuentro">
                Por encuentro
              </NativeSelectOption>
              <NativeSelectOption value="mensual">
                Abono mensual
              </NativeSelectOption>
              <NativeSelectOption value="bonificado">
                Bonificado
              </NativeSelectOption>
            </NativeSelect>
          </label>
          <label>
            Precio del turno
            <Input
              name="listPrice"
              type="number"
              min="0"
              step="100"
              defaultValue={reservation.listPrice}
              disabled={paymentMode === "mensual"}
            />
            {paymentMode === "mensual" && (
              <small>El pago mensual se agrega en Cobros.</small>
            )}
          </label>
          <ColorField
            key={bookingTypeId}
            defaultValue={
              bookingTypeId === reservation.bookingTypeId
                ? reservation.color
                : (typeOptions.find(([id]) => id === bookingTypeId)?.[2] ??
                  reservation.color)
            }
          />
          <label className="span-2">
            Observaciones
            <Input name="notes" defaultValue={reservation.notes} />
          </label>
          <section className="copy-panel span-2" hidden>
            <div className="copy-panel-title">
              <Copy />
              <div>
                <strong>Copiar reserva</strong>
                <span>Elegí la fecha y hora de la nueva copia.</span>
              </div>
            </div>
            <label>
              Fecha de la copia
              <Input
                type="date"
                value={copyDate}
                onChange={(event) => setCopyDate(event.target.value)}
              />
            </label>
            <label>
              Hora
              <Input
                type="time"
                step="1800"
                value={copyTime}
                onChange={(event) => setCopyTime(event.target.value)}
              />
            </label>
            <Button
              type="button"
              variant="outline"
              onClick={copyReservation}
              disabled={actionBusy || !copyDate || !copyTime}
            >
              <Copy /> Crear copia
            </Button>
          </section>
          {deleteChoicesOpen && isRecurring && (
            <section className="delete-choice-panel span-2">
              <strong>Este es un turno fijo semanal</strong>
              <span>¿Qué querés eliminar?</span>
              <div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => deleteReservation("one")}
                  disabled={actionBusy}
                >
                  Solo este día
                </Button>
                <Button
                  type="button"
                  className="danger-button"
                  onClick={() => deleteReservation("series")}
                  disabled={actionBusy}
                >
                  Detener continuidad
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setDeleteChoicesOpen(false)}
                >
                  Cancelar
                </Button>
              </div>
            </section>
          )}
          <CoverageFields reservationId={reservation.id} />
          <div className="form-actions span-2">
            <Button
              type="button"
              variant="outline"
              className="delete-button"
              disabled={actionBusy}
              onClick={() => {
                if (isRecurring) setDeleteChoicesOpen(true);
                else void deleteReservation("one");
              }}
            >
              <Trash2 /> Eliminar
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setReservation(null)}
            >
              Cerrar
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Guardando…" : "Guardar cambios"}
            </Button>
          </div>
        </form>
        <p className="reservation-author">
          Reserva cargada por <strong>{reservation.createdByName}</strong>
        </p>
      </DialogContent>
    </Dialog>
  );
}

function StaffSelector({
  people,
  onAdded,
}: {
  people: { id: string; name: string }[];
  onAdded?: () => void;
}) {
  const [selected, setSelected] = useState("");
  const [manual, setManual] = useState(false);
  const [name, setName] = useState("");
  const [added, setAdded] = useState<{ id: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const choices = Array.from(
    new Map(
      [...people, ...added].map((person) => [person.id, person]),
    ).values(),
  );
  const add = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      const response = await fetch("/api/staff", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const result = (await response.json()) as {
        person: { id: string; name: string };
        error?: string;
      };
      if (!response.ok) throw new Error(result.error);
      setAdded((current) => [...current, result.person]);
      setSelected(result.person.id);
      setManual(false);
      setName("");
      onAdded?.();
      toast.success("Persona agregada");
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "No se pudo agregar la persona",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="staff-selector">
      <NativeSelect
        name="staffId"
        value={selected}
        required
        onChange={(event) => {
          if (event.target.value === "__other") {
            setManual(true);
            setSelected("");
          } else {
            setSelected(event.target.value);
            setManual(false);
          }
        }}
        aria-label="Seleccionar persona"
      >
        <NativeSelectOption value="" disabled>
          Elegir persona
        </NativeSelectOption>
        {choices.map((person) => (
          <NativeSelectOption key={person.id} value={person.id}>
            {person.name}
          </NativeSelectOption>
        ))}
        <NativeSelectOption value="__other">
          Otro · agregar persona
        </NativeSelectOption>
      </NativeSelect>
      {manual && (
        <div className="manual-staff">
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Nombre de la persona"
            aria-label="Nombre de otra persona"
            maxLength={80}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void add();
              }
            }}
          />
          <Button
            type="button"
            size="sm"
            disabled={busy || !name.trim()}
            onClick={() => void add()}
          >
            {busy ? "Agregando…" : "Agregar persona"}
          </Button>
        </div>
      )}
    </div>
  );
}

function isOccupation(item: Reservation) {
  return (
    item.paymentMode === "mensual" ||
    [
      "type-monthly",
      "type-training",
      "type-tournament",
      "type-tournament-external",
      "type-event",
      "type-block",
    ].includes(item.bookingTypeId)
  );
}

function CompactWeek({
  weekStart,
  onChange,
}: {
  weekStart: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="compact-week">
      <Button
        variant="ghost"
        size="icon"
        aria-label="Semana anterior"
        onClick={() => onChange(addDays(weekStart, -7))}
      >
        <ChevronLeft />
      </Button>
      <Input
        type="date"
        aria-label="Elegir semana"
        value={weekStart}
        onChange={(event) =>
          event.target.value && onChange(mondayForKey(event.target.value))
        }
      />
      <Button
        variant="ghost"
        size="icon"
        aria-label="Semana siguiente"
        onClick={() => onChange(addDays(weekStart, 7))}
      >
        <ChevronRight />
      </Button>
    </div>
  );
}

function ReservationsView({
  reservations,
  staff,
  weekStart,
  onWeekChange,
  onEdit,
  coverageFilter,
  setCoverageFilter,
}: {
  reservations: Reservation[];
  staff: { id: string; name: string; active: boolean }[];
  weekStart: string;
  onWeekChange: (value: string) => void;
  onEdit: (reservation: Reservation) => void;
  coverageFilter: string;
  setCoverageFilter: (value: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [day, setDay] = useState("");
  const [court, setCourt] = useState("all");
  const [status, setStatus] = useState("all");
  const [person, setPerson] = useState("all");
  const [type, setType] = useState("all");
  const [payment, setPayment] = useState("all");
  const [group, setGroup] = useState(
    coverageFilter === "missing" ? "all" : "reservations",
  );
  const activeDay = day && mondayForKey(day) === weekStart ? day : "";
  const filtered = reservations.filter(
    (item) =>
      (group === "all" ||
        (group === "occupations" ? isOccupation(item) : !isOccupation(item))) &&
      (!search ||
        `${item.clientName} ${item.phone} ${item.createdByName}`
          .toLowerCase()
          .includes(search.toLowerCase())) &&
      (!activeDay || localParts(item.startsAt).date === activeDay) &&
      (court === "all" || item.courtId === court) &&
      (status === "all" || item.status === status) &&
      (person === "all" ||
        item.coverage?.some((entry) => entry.id === person)) &&
      (type === "all" || item.bookingTypeId === type) &&
      (payment === "all" ||
        (payment === "pending" ? item.balance > 0 : item.balance === 0)) &&
      (coverageFilter === "all" ||
        (coverageFilter === "missing"
          ? item.status !== "cancelado" &&
            item.bookingTypeId !== "type-block" &&
            !item.coverage?.length
          : !!item.coverage?.length)),
  );
  const missing = filtered.filter(
    (item) =>
      item.status !== "cancelado" &&
      item.bookingTypeId !== "type-block" &&
      !item.coverage?.length,
  ).length;
  const reset = () => {
    setSearch("");
    setDay("");
    setCourt("all");
    setStatus("all");
    setPerson("all");
    setType("all");
    setPayment("all");
    setCoverageFilter("all");
  };
  return (
    <section className="content-card data-panel">
      <div className="data-toolbar">
        <div className="segmented" aria-label="Clase de ocupación">
          {[
            ["reservations", "Reservas"],
            ["occupations", "Ocupaciones"],
            ["all", "Todas"],
          ].map(([value, label]) => (
            <Button
              key={value}
              size="sm"
              variant={group === value ? "default" : "ghost"}
              aria-pressed={group === value}
              onClick={() => setGroup(value)}
            >
              {label}
            </Button>
          ))}
        </div>
        <CompactWeek weekStart={weekStart} onChange={onWeekChange} />
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            downloadReport("reservas-" + weekStart, [
              [
                "Cliente",
                "Tipo",
                "Inicio",
                "Fin",
                "Cancha",
                "Estado",
                "Cargó",
                "Personal",
                "Importe",
                "Saldo",
                "Pagado",
                "Seña",
              ],
              ...filtered.map((item) => [
                item.clientName,
                item.bookingType,
                dateTime.format(new Date(item.startsAt)),
                dateTime.format(new Date(item.endsAt)),
                item.courtName,
                item.status,
                item.createdByName,
                item.coverage?.map((p) => p.name).join(", "),
                item.finalPrice,
                item.balance,
                item.paid,
                item.depositPaid,
              ]),
            ])
          }
        >
          <Download /> Reporte
        </Button>
        <Button
          size="icon"
          variant="ghost"
          aria-label="Limpiar filtros"
          onClick={reset}
        >
          <RotateCcw />
        </Button>
      </div>
      <p className="table-note">
        {filtered.length} registros · {missing} sin personal · Filtrá desde cada
        columna
      </p>
      <Table className="filter-table reservations-table">
        <TableHeader>
          <TableRow>
            <TableHead>
              <label>
                Cliente / cargó
                <Input
                  aria-label="Buscar cliente o quién cargó"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Buscar…"
                />
              </label>
            </TableHead>
            <TableHead>
              <label>
                Fecha y hora
                <Input
                  type="date"
                  aria-label="Filtrar reservas por día"
                  value={activeDay}
                  onChange={(event) => {
                    setDay(event.target.value);
                    if (event.target.value)
                      onWeekChange(mondayForKey(event.target.value));
                  }}
                />
              </label>
            </TableHead>
            <TableHead>
              <label>
                Cancha
                <select
                  aria-label="Filtrar cancha"
                  value={court}
                  onChange={(event) => setCourt(event.target.value)}
                >
                  <option value="all">Ambas</option>
                  <option value="court-main">Cancha 7</option>
                  <option value="court-multi">Fútbol 5</option>
                </select>
              </label>
            </TableHead>
            <TableHead>
              <label>
                Tipo
                <select
                  aria-label="Filtrar tipo de turno"
                  value={type}
                  onChange={(event) => setType(event.target.value)}
                >
                  <option value="all">Todos</option>
                  {typeOptions.map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            </TableHead>
            <TableHead>
              <label>
                Estado
                <select
                  aria-label="Filtrar estado"
                  value={status}
                  onChange={(event) => setStatus(event.target.value)}
                >
                  <option value="all">Todos</option>
                  {["pendiente", "confirmado", "cancelado"].map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
            </TableHead>
            <TableHead>
              <label>
                Personal
                <select
                  aria-label="Filtrar persona"
                  value={person}
                  onChange={(event) => setPerson(event.target.value)}
                >
                  <option value="all">Todos</option>
                  {staff.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <select
                aria-label="Filtrar cobertura"
                value={coverageFilter}
                onChange={(event) => setCoverageFilter(event.target.value)}
              >
                <option value="all">Cualquier cobertura</option>
                <option value="missing">Sin personal</option>
                <option value="assigned">Con personal</option>
              </select>
            </TableHead>
            <TableHead>
              <label>
                Importe / saldo
                <select
                  aria-label="Filtrar cobro"
                  value={payment}
                  onChange={(event) => setPayment(event.target.value)}
                >
                  <option value="all">Todos</option>
                  <option value="pending">Pendientes</option>
                  <option value="paid">Sin saldo</option>
                </select>
              </label>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {!filtered.length && (
            <TableRow>
              <TableCell colSpan={7}>
                No hay registros con estos filtros.
              </TableCell>
            </TableRow>
          )}
          {filtered.map((item) => (
            <TableRow key={item.id}>
              <TableCell>
                <button
                  className="reservation-link"
                  onClick={() => onEdit(item)}
                >
                  <span
                    className="color-dot"
                    style={{ background: item.color }}
                  />
                  {item.clientName}
                </button>
                <small>Cargó: {item.createdByName}</small>
              </TableCell>
              <TableCell>
                {dateTime.format(new Date(item.startsAt))}
                <small>Hasta {localParts(item.endsAt).time}</small>
              </TableCell>
              <TableCell>
                <span
                  className={
                    item.courtId === "court-main"
                      ? "court-label-main"
                      : "court-label-multi"
                  }
                >
                  {item.courtId === "court-main" ? "Cancha 7" : "Fútbol 5"}
                </span>
              </TableCell>
              <TableCell>
                {typeOptions.find(([id]) => id === item.bookingTypeId)?.[1] ??
                  item.bookingType}
              </TableCell>
              <TableCell>
                <span className={`status-chip status-${item.status}`}>
                  {item.status}
                </span>
              </TableCell>
              <TableCell>
                <button className="text-action" onClick={() => onEdit(item)}>
                  {item.coverage?.map((p) => p.name).join(", ") ||
                    "Asignar personal"}
                </button>
                <small>
                  {(item.coverageHours ?? 0).toLocaleString("es-AR")} h de
                  cobertura
                </small>
              </TableCell>
              <TableCell>
                {item.paymentMode === "mensual"
                  ? "Mensual"
                  : money.format(item.finalPrice)}
                <small>
                  {item.paymentMode === "mensual"
                    ? "Cobro separado"
                    : "Saldo " + money.format(item.balance)}
                </small>
                {item.depositPaid > 0 && (
                  <small className="deposit-badge">
                    Seña {money.format(item.depositPaid)}
                  </small>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {group === "occupations" && (
        <p className="table-note">
          Actividades, torneos, eventos y mensuales. También ocupan la agenda.
        </p>
      )}
    </section>
  );
}

function PaymentsView({
  data,
  open,
  setOpen,
  onSaved,
}: {
  data: DashboardData | null;
  open: boolean;
  setOpen: (value: boolean) => void;
  onSaved: () => Promise<void>;
}) {
  const [paymentKind, setPaymentKind] = useState("turno");
  const [busy, setBusy] = useState(false);
  const paymentRequest = useRef<string | null>(null);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    paymentRequest.current ??= crypto.randomUUID();
    try {
      const body = Object.fromEntries(
        new FormData(event.currentTarget).entries(),
      );
      const response = await fetch("/api/payments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...body,
          requestId: paymentRequest.current,
          paidAt: new Date(`${String(body.paidAt)}:00-03:00`).toISOString(),
        }),
      });
      const result = (await response.json()) as MutationResult;
      if (!response.ok) toast.error(result.error);
      else {
        paymentRequest.current = null;
        toast.success("Cobro registrado");
        setOpen(false);
        await onSaved();
      }
    } catch {
      toast.error("No se pudo guardar el cobro. Revisá la conexión.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="metric-grid">
        <Metric
          label="Cobrado"
          value={money.format(data?.summary.collected ?? 0)}
          tone="green"
        />
        <Metric
          label="Previsto por turnos"
          value={money.format(data?.summary.expected ?? 0)}
        />
        <Metric
          label="Pendiente por turnos"
          value={money.format(data?.summary.pending ?? 0)}
          tone="amber"
        />
        <Metric
          label="Descuentos"
          value={money.format(data?.summary.discounts ?? 0)}
        />
      </div>
      <section className="content-card">
        <div className="section-heading">
          <div>
            <h2>Cobros de la semana</h2>
            <p>
              Los abonos mensuales se agregan una sola vez y no modifican la
              agenda.
            </p>
          </div>
          <div className="heading-actions">
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                downloadReport("cobros-semana", [
                  [
                    "Fecha",
                    "Reserva / ingreso mensual",
                    "Período",
                    "Concepto",
                    "Destino",
                    "Medio",
                    "Importe",
                    "Notas",
                  ],
                  ...(data?.payments ?? []).map((item) => [
                    dateTime.format(new Date(item.paidAt)),
                    item.monthlyLabel ??
                      item.clientName ??
                      data?.reservations.find(
                        (r) => r.id === item.reservationId,
                      )?.clientName ??
                      data?.subscriptions.find(
                        (r) => r.seriesId === item.seriesId,
                      )?.clientName ??
                      "Abono",
                    item.period,
                    item.paymentKind,
                    item.recipient === "madryn_norte"
                      ? "Madryn Norte"
                      : item.recipient === "buffet_madryn_norte"
                        ? "Buffet Madryn Norte"
                        : "Sin especificar",
                    item.method,
                    item.amount,
                    item.notes,
                  ]),
                ])
              }
            >
              <Download /> Reporte
            </Button>
            <Dialog open={open} onOpenChange={setOpen}>
              <DialogTrigger asChild>
                <Button>
                  <Plus /> Agregar pago
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Agregar pago</DialogTitle>
                  <DialogDescription>
                    Podés cobrar un turno individual o registrar un abono
                    mensual separado.
                  </DialogDescription>
                </DialogHeader>
                <form className="form-grid" onSubmit={submit}>
                  <label className="span-2">
                    Tipo de pago
                    <NativeSelect
                      value={paymentKind}
                      onChange={(event) => setPaymentKind(event.target.value)}
                      className="w-full"
                    >
                      <NativeSelectOption value="turno">
                        Pago de un turno
                      </NativeSelectOption>
                      <NativeSelectOption value="mensual">
                        Ingreso mensual libre
                      </NativeSelectOption>
                      <NativeSelectOption value="abono">
                        Abono mensual
                      </NativeSelectOption>
                    </NativeSelect>
                  </label>
                  {paymentKind === "turno" ? (
                    <label className="span-2">
                      Reserva
                      <NativeSelect name="reservationId" className="w-full">
                        {data?.reservations
                          .filter(
                            (item) =>
                              item.paymentMode !== "mensual" &&
                              item.status !== "cancelado",
                          )
                          .map((item) => (
                            <NativeSelectOption key={item.id} value={item.id}>
                              {item.clientName} · saldo{" "}
                              {money.format(item.balance)}
                            </NativeSelectOption>
                          ))}
                      </NativeSelect>
                    </label>
                  ) : (
                    <>
                      {paymentKind === "mensual" ? (
                        <label className="span-2">
                          Cliente / actividad
                          <Input
                            name="monthlyLabel"
                            required
                            maxLength={120}
                            placeholder="Ej.: Escuela de hockey"
                          />
                        </label>
                      ) : (
                        <label className="span-2">
                          Abonado
                          <NativeSelect name="seriesId" className="w-full">
                            {data?.subscriptions.map((item) => (
                              <NativeSelectOption
                                key={item.seriesId}
                                value={item.seriesId}
                              >
                                {item.clientName}
                              </NativeSelectOption>
                            ))}
                          </NativeSelect>
                        </label>
                      )}
                      <label className="span-2">
                        Período
                        <Input
                          name="period"
                          type="month"
                          defaultValue={localParts(
                            new Date().toISOString(),
                          ).date.slice(0, 7)}
                          required
                        />
                      </label>
                    </>
                  )}
                  <label>
                    Concepto
                    <NativeSelect
                      name="paymentKind"
                      key={paymentKind}
                      defaultValue={
                        paymentKind === "turno" ? "pago" : "mensual"
                      }
                    >
                      {paymentKind === "turno" ? (
                        <>
                          <NativeSelectOption value="pago">
                            Pago de turno
                          </NativeSelectOption>
                          <NativeSelectOption value="seña">
                            Seña
                          </NativeSelectOption>
                          <NativeSelectOption value="saldo">
                            Pago del saldo
                          </NativeSelectOption>
                        </>
                      ) : (
                        <NativeSelectOption value="mensual">
                          Mensual
                        </NativeSelectOption>
                      )}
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
                    Importe
                    <Input name="amount" type="number" min="1" required />
                  </label>
                  <label>
                    Medio
                    <NativeSelect name="method" className="w-full">
                      <NativeSelectOption value="efectivo">
                        Efectivo
                      </NativeSelectOption>
                      <NativeSelectOption value="transferencia">
                        Transferencia
                      </NativeSelectOption>
                      <NativeSelectOption value="mercado_pago">
                        Mercado Pago
                      </NativeSelectOption>
                      <NativeSelectOption value="otro">Otro</NativeSelectOption>
                    </NativeSelect>
                  </label>
                  <label className="span-2">
                    Fecha
                    <Input
                      name="paidAt"
                      type="datetime-local"
                      defaultValue={`${localParts(new Date().toISOString()).date}T${localParts(new Date().toISOString()).time}`}
                      required
                    />
                  </label>
                  <label className="span-2">
                    Observaciones
                    <Input name="notes" />
                  </label>
                  <Button className="span-2" type="submit" disabled={busy}>
                    {busy ? "Guardando…" : "Guardar pago"}
                  </Button>
                </form>
              </DialogContent>
            </Dialog>
          </div>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Fecha</TableHead>
              <TableHead>Reserva / abono</TableHead>
              <TableHead>Destino / medio</TableHead>
              <TableHead>Notas</TableHead>
              <TableHead>Importe</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data?.payments.map((item) => (
              <TableRow key={item.id}>
                <TableCell>{dateTime.format(new Date(item.paidAt))}</TableCell>
                <TableCell>
                  {item.clientName ??
                    data.reservations.find(
                      (reservation) => reservation.id === item.reservationId,
                    )?.clientName ??
                    `${item.monthlyLabel ?? data.subscriptions.find((subscription) => subscription.seriesId === item.seriesId)?.clientName ?? "Abono"} ${item.period ?? ""}`}
                </TableCell>
                <TableCell>
                  {item.recipient === "madryn_norte"
                    ? "Madryn Norte"
                    : item.recipient === "buffet_madryn_norte"
                      ? "Buffet Madryn Norte"
                      : "Sin especificar"}
                  <small>
                    {item.paymentKind} · {item.method.replaceAll("_", " ")}
                  </small>
                </TableCell>
                <TableCell>{item.notes}</TableCell>
                <TableCell>
                  <strong>{money.format(item.amount)}</strong>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>
    </>
  );
}

function StaffView({
  data,
  open,
  setOpen,
  onSaved,
  weekStart,
  onWeekChange,
}: {
  data: DashboardData | null;
  open: boolean;
  setOpen: (value: boolean) => void;
  onSaved: () => Promise<void>;
  weekStart: string;
  onWeekChange: (value: string) => void;
}) {
  const [person, setPerson] = useState("all");
  const [day, setDay] = useState("");
  const [origin, setOrigin] = useState("all");
  const [additionalOnly, setAdditionalOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [today] = useState(() => localParts(new Date().toISOString()).date);
  const pickStaffDay = (value: string) => {
    setDay(value);
    if (value && mondayForKey(value) !== weekStart)
      onWeekChange(mondayForKey(value));
  };
  const activeDay = day && mondayForKey(day) === weekStart ? day : "";
  const from = Date.parse(`${activeDay || weekStart}T00:00:00-03:00`);
  const to = Date.parse(
    `${activeDay ? addDays(activeDay, 1) : addDays(weekStart, 7)}T00:00:00-03:00`,
  );
  const filtered = (data?.workLogs ?? []).filter(
    (item) =>
      (person === "all" || item.staffId === person) &&
      (origin === "all" ||
        (origin === "additional"
          ? !item.reservationId
          : !!item.reservationId)) &&
      Date.parse(item.startsAt) < to &&
      Date.parse(item.endsAt) > from,
  );
  const credits = creditedHours(filtered, from, to);
  const hoursFor = (item: WorkLog) =>
    overlapHours(item.startsAt, item.endsAt, from, to);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    const body = Object.fromEntries(
      new FormData(event.currentTarget).entries(),
    );
    try {
      const response = await fetch("/api/work-logs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...body,
          startsAt: new Date(`${String(body.startsAt)}:00-03:00`).toISOString(),
          endsAt: new Date(`${String(body.endsAt)}:00-03:00`).toISOString(),
        }),
      });
      const result = (await response.json()) as MutationResult;
      if (!response.ok) toast.error(result.error);
      else {
        toast.success("Horas registradas");
        setOpen(false);
        await onSaved();
      }
    } catch {
      toast.error("No se pudieron guardar las horas. Revisá la conexión.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div
        className="personal-day-picker"
        aria-label="Consultar personal por día"
      >
        <Button
          variant={!activeDay ? "default" : "outline"}
          aria-pressed={!activeDay}
          onClick={() => setDay("")}
        >
          Toda la semana
        </Button>
        {Array.from({ length: 7 }, (_, index) => {
          const date = addDays(weekStart, index);
          const label = new Intl.DateTimeFormat("es-AR", {
            weekday: "short",
            day: "numeric",
            month: "short",
          }).format(new Date(`${date}T12:00:00Z`));
          return (
            <Button
              key={date}
              variant={activeDay === date ? "default" : "outline"}
              aria-pressed={activeDay === date}
              onClick={() => pickStaffDay(date)}
            >
              {label}
            </Button>
          );
        })}
      </div>
      <div className="metric-grid">
        <Metric
          label={
            activeDay
              ? "Horas del día seleccionado"
              : "Horas de la semana filtradas"
          }
          value={`${totalStaffHours(filtered, from, to).toLocaleString("es-AR")} h`}
          tone="green"
        />
        <Metric
          label="Personas en esta consulta"
          value={String(new Set(filtered.map((item) => item.staffId)).size)}
        />
        <Metric
          label="Turnos con personal"
          value={String(
            new Set(filtered.map((item) => item.reservationId).filter(Boolean))
              .size,
          )}
        />
        <Metric
          label="Horas adicionales (sin duplicar)"
          value={`${filtered
            .filter((item) => !item.reservationId)
            .reduce((sum, item) => sum + (credits.get(item.id) ?? 0), 0)
            .toLocaleString("es-AR")} h`}
        />
      </div>
      <section className="content-card">
        <div className="section-heading">
          <div>
            <h2>Horas de personal</h2>
            <p>
              Entrada y salida reales, incluso fuera del horario de la reserva.
            </p>
          </div>
          <div className="heading-actions">
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                downloadReport("personal-" + (activeDay || weekStart), [
                  [
                    "Persona",
                    "Entrada",
                    "Salida",
                    "Horas reales sin duplicar",
                    "Duración de cobertura",
                    "Función",
                    "Reserva / adicional",
                  ],
                  ...filtered.map((item) => [
                    item.staffName,
                    dateTime.format(new Date(item.startsAt)),
                    dateTime.format(new Date(item.endsAt)),
                    credits.get(item.id) ?? 0,
                    hoursFor(item),
                    item.functionName,
                    item.reservationId
                      ? (data?.reservations.find(
                          (r) => r.id === item.reservationId,
                        )?.clientName ?? "Reserva")
                      : "Adicional",
                  ]),
                ])
              }
            >
              <Download /> Reporte
            </Button>
            <Button
              onClick={() => {
                setAdditionalOnly(true);
                setOpen(true);
              }}
            >
              + Adicionales
            </Button>
            <Dialog open={open} onOpenChange={setOpen}>
              <DialogTrigger asChild>
                <Button onClick={() => setAdditionalOnly(false)}>
                  <Plus /> Horas
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>
                    {additionalOnly
                      ? "Horas adicionales fuera de las reservas"
                      : "Cargar horas trabajadas"}
                  </DialogTitle>
                  <DialogDescription>
                    La duración se calcula con la entrada y salida reales.
                  </DialogDescription>
                </DialogHeader>
                <form className="form-grid" onSubmit={submit}>
                  <label>
                    Persona
                    <StaffSelector
                      people={(data?.staff ?? []).filter(
                        (person) => person.active,
                      )}
                      onAdded={() => void onSaved()}
                    />
                  </label>
                  <label>
                    Función
                    <NativeSelect name="functionName" className="w-full">
                      {[
                        "Atención de cancha",
                        "Organización de torneo",
                        "Atención de cumpleaños",
                        "Atención de buffet",
                        "Limpieza o cierre",
                        "Otra",
                      ].map((name) => (
                        <NativeSelectOption key={name}>
                          {name}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  </label>
                  <label>
                    Entrada
                    <Input
                      name="startsAt"
                      type="datetime-local"
                      defaultValue={`${activeDay || today}T09:00`}
                      required
                    />
                  </label>
                  <label>
                    Salida
                    <Input
                      name="endsAt"
                      type="datetime-local"
                      defaultValue={`${activeDay || today}T10:00`}
                      required
                    />
                  </label>
                  {additionalOnly ? (
                    <input type="hidden" name="reservationId" value="" />
                  ) : (
                    <label className="span-2">
                      Reserva opcional
                      <NativeSelect name="reservationId" className="w-full">
                        <NativeSelectOption value="">
                          Sin reserva asociada
                        </NativeSelectOption>
                        {data?.reservations.map((item) => (
                          <NativeSelectOption key={item.id} value={item.id}>
                            {item.clientName}
                          </NativeSelectOption>
                        ))}
                      </NativeSelect>
                    </label>
                  )}
                  <label className="span-2">
                    Observaciones
                    <Input name="notes" />
                  </label>
                  <Button className="span-2" disabled={busy}>
                    {busy ? "Guardando…" : "Guardar horas"}
                  </Button>
                </form>
              </DialogContent>
            </Dialog>
          </div>
        </div>
        <div className="data-toolbar">
          <CompactWeek weekStart={weekStart} onChange={onWeekChange} />
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setDay("");
              setPerson("all");
              setOrigin("all");
            }}
          >
            Limpiar
          </Button>
        </div>
        <div className="person-totals">
          {Array.from(new Set(filtered.map((item) => item.staffId))).map(
            (id) => (
              <span key={id}>
                <strong>
                  {filtered.find((p) => p.staffId === id)?.staffName}
                </strong>{" "}
                {totalStaffHours(
                  filtered.filter((p) => p.staffId === id),
                  from,
                  to,
                ).toLocaleString("es-AR")}{" "}
                h
              </span>
            ),
          )}
        </div>
        <p className="table-note">
          Tiempo real por persona: los horarios simultáneos cuentan una sola
          vez. Las dos coberturas se conservan.
        </p>
        <Table className="filter-table staff-table">
          <TableHeader>
            <TableRow>
              <TableHead>
                <label>
                  Persona
                  <select
                    aria-label="Filtrar personal"
                    value={person}
                    onChange={(event) => setPerson(event.target.value)}
                  >
                    <option value="all">Todos</option>
                    {(data?.staff ?? []).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
              </TableHead>
              <TableHead>
                <label>
                  Día / entrada
                  <Input
                    type="date"
                    aria-label="Día del personal"
                    value={activeDay}
                    onChange={(event) => pickStaffDay(event.target.value)}
                    onInput={(event) => pickStaffDay(event.currentTarget.value)}
                  />
                </label>
              </TableHead>
              <TableHead>Salida</TableHead>
              <TableHead>Horas reales</TableHead>
              <TableHead>Función</TableHead>
              <TableHead>
                <label>
                  Origen
                  <select
                    aria-label="Filtrar origen de horas"
                    value={origin}
                    onChange={(event) => setOrigin(event.target.value)}
                  >
                    <option value="all">Reservas y adicionales</option>
                    <option value="reservation">Reservas</option>
                    <option value="additional">Adicionales</option>
                  </select>
                </label>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!filtered.length && (
              <TableRow>
                <TableCell colSpan={6}>
                  Sin horas registradas para esta consulta.
                </TableCell>
              </TableRow>
            )}
            {filtered.map((item) => (
              <TableRow key={item.id}>
                <TableCell>
                  <strong>{item.staffName}</strong>
                </TableCell>
                <TableCell>
                  {dateTime.format(new Date(item.startsAt))}
                </TableCell>
                <TableCell>{dateTime.format(new Date(item.endsAt))}</TableCell>
                <TableCell>
                  {(credits.get(item.id) ?? 0).toLocaleString("es-AR", {
                    maximumFractionDigits: 2,
                  })}
                  {hoursFor(item) > (credits.get(item.id) ?? 0) + 0.001 && (
                    <small className="overlap-note">
                      Comparte horario · cobertura{" "}
                      {hoursFor(item).toLocaleString("es-AR")} h
                    </small>
                  )}
                </TableCell>
                <TableCell>{item.functionName}</TableCell>
                <TableCell>
                  {item.reservationId
                    ? (data?.reservations.find(
                        (booking) => booking.id === item.reservationId,
                      )?.clientName ?? "Reserva vinculada")
                    : "Horas adicionales"}
                  <small>{item.notes}</small>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>
    </>
  );
}

function ConfigView({
  user,
  onPasswordChanged,
}: {
  user: User;
  onPasswordChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    const form = event.currentTarget;
    const values = new FormData(form);
    const currentPassword = String(values.get("currentPassword"));
    const newPassword = String(values.get("newPassword"));
    const confirmation = String(values.get("confirmation"));
    if (newPassword !== confirmation) {
      toast.error("La confirmación no coincide");
      setBusy(false);
      return;
    }
    const response = await fetch("/api/auth/change-password", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    const result = (await response.json()) as MutationResult;
    setBusy(false);
    if (!response.ok) toast.error(result.error);
    else {
      toast.success("Contraseña actualizada");
      form.reset();
      onPasswordChanged();
    }
  };
  return (
    <section className="report-grid">
      <article className="content-card">
        <h2>Seguridad de {user.displayName}</h2>
        <p>La nueva clave cierra las demás sesiones de este usuario.</p>
        <form className="form-grid config-password" onSubmit={submit}>
          <label className="span-2">
            Contraseña actual
            <Input
              name="currentPassword"
              type="password"
              autoComplete="current-password"
              required
            />
          </label>
          <label className="span-2">
            Nueva contraseña
            <Input
              name="newPassword"
              type="password"
              minLength={10}
              autoComplete="new-password"
              required
            />
          </label>
          <label className="span-2">
            Repetir nueva contraseña
            <Input
              name="confirmation"
              type="password"
              minLength={10}
              autoComplete="new-password"
              required
            />
          </label>
          <small className="span-2">
            Mínimo 10 caracteres, con mayúscula, minúscula y número.
          </small>
          <Button className="span-2" disabled={busy}>
            {busy ? "Actualizando…" : "Cambiar contraseña"}
          </Button>
        </form>
      </article>
      {user.role === "administrador" && (
        <article className="content-card">
          <h2>Administradores</h2>
          <p>Los roles se aplican en el servidor.</p>
          <ul className="config-list">
            <li>
              <strong>Javier · javier</strong>
              <span>Administrador</span>
            </li>
            <li>
              <strong>Yani · yani</strong>
              <span>Administrador</span>
            </li>
            <li>
              <strong>Ezequiel · ezequiel</strong>
              <span>Administrador</span>
            </li>
          </ul>
        </article>
      )}
      <article className="content-card">
        <h2>Configuración operativa</h2>
        <ul className="config-list">
          <li>
            <strong>Canchas</strong>
            <span>
              Cancha 7 sintético ($40.000) y multideporte, fútbol 5 ($25.000)
            </span>
          </li>
          <li>
            <strong>Intervalos</strong>
            <span>30 minutos</span>
          </li>
          <li>
            <strong>Colores</strong>
            <span>Predefinidos por actividad y ajustables manualmente</span>
          </li>
          <li>
            <strong>Medios de pago</strong>
            <span>Efectivo, transferencia, Mercado Pago</span>
          </li>
          <li>
            <strong>Historial</strong>
            <span>Reservas, cobros y horas</span>
          </li>
        </ul>
      </article>
    </section>
  );
}
function Metric({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: string;
  tone?: string;
}) {
  return (
    <article className={`metric-card metric-${tone}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </article>
  );
}
