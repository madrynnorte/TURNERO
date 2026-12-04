"""Prepare an audited, reversible agenda refresh; never connects to production.

Reads an XLSX and a D1 SQL backup. Produces a guarded SQL plan and validates it
against an isolated copy before it can be applied. Keep inputs/outputs private.
"""
from __future__ import annotations

import argparse
import collections
from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path
import re
import sqlite3
import unicodedata
import xml.etree.ElementTree as ET

import openpyxl

TZ = timezone(timedelta(hours=-3))
COLORS = {
    "type-rental": "#F8E7A1", "type-fixed": "#BFD7F2",
    "type-birthday": "#F6C4D8", "type-training": "#CBE8C8",
    "type-tournament": "#A8D5A2", "type-tournament-external": "#BFE7F4",
}


def plain(value):
    return "".join(c for c in unicodedata.normalize("NFD", str(value).casefold())
                   if unicodedata.category(c) != "Mn")


def clean(value):
    value = re.sub(r"\s+", " ", str(value or "")).strip()
    value = re.sub(r"\s+fijo$", "", value, flags=re.I)
    names = {
        "hockey mn": "Hockey MN", "entrenamiento marcos mn": "Entrenamiento Marcos MN",
        "equipo femenino marcos mn": "Equipo Femenino Marcos MN",
        "fut adol mn": "Fútbol adolescentes MN", "futbol adol mn": "Fútbol adolescentes MN",
        "futbol adol. mn": "Fútbol adolescentes MN", "futbol nuria mn": "Fútbol Nuria MN",
        "basquet fcn": "Básquet FCN", "arqueritos tomi": "Arqueritos Tomi",
        "arquerito tomi": "Arqueritos Tomi", "lisisadas fc": "Lisiadas FC",
        "lisiadas fc": "Lisiadas FC", "silvina hockey": "Silvina Hockey",
        "silvaba hockey": "Silvina Hockey", "silvana hockey": "Silvina Hockey",
        "jose luis": "José Luis", "i\u00f1aki": "Iñaki",
    }
    return names.get(plain(value), value[:1].upper() + value[1:])


def iso(value):
    return value.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def parse_time(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()[:24]


def theme_colors(book):
    ns = {"a": "http://schemas.openxmlformats.org/drawingml/2006/main"}
    scheme = ET.fromstring(book.loaded_theme).find(".//a:clrScheme", ns)
    colors = [list(entry)[0].get("lastClr", list(entry)[0].get("val")) for entry in scheme]
    colors[0], colors[1], colors[2], colors[3] = colors[1], colors[0], colors[3], colors[2]
    return colors


def is_gray(cell, themes):
    if cell.fill.patternType != "solid":
        return False
    color = cell.fill.fgColor
    rgb = color.rgb[-6:] if color.type == "rgb" else themes[color.theme] if color.type == "theme" else None
    if not rgb or len(rgb) != 6:
        return False
    channels = [int(rgb[i:i+2], 16) for i in (0, 2, 4)]
    return max(channels) - min(channels) <= 20 and 60 < sum(channels) / 3 < 245


def classify(name, gray, charge_mn=False):
    key = plain(name)
    monthly = any(word in key for word in ("lisiadas", "lisisadas", "banfield", "silvina hockey", "silvana hockey", "silvaba hockey"))
    own = (" mn" in key or key.endswith(" mn")) and "torneo" not in key
    if "cumple" in key:
        return "type-birthday", "por_encuentro", 150000
    if "torneo" in key:
        if "polis" in key:
            return "type-tournament-external", "por_encuentro", 40000
        return "type-tournament", "bonificado", 0
    if monthly:
        return "type-fixed", "mensual", 0
    if "tomi" in key or "tomy" in key:
        return ("type-fixed" if gray else "type-rental"), "por_encuentro", 20000
    if own and not gray:
        return "type-training", ("por_encuentro" if charge_mn else "bonificado"), (40000 if charge_mn else 0)
    return ("type-fixed" if gray else "type-rental"), "por_encuentro", 40000


def read_excel(path, first_day, last_day, december_sheet="DIC 1", charge_mn=False):
    book = openpyxl.load_workbook(path, data_only=True)
    themes = theme_colors(book)
    records, warnings = [], []
    for sheet in book:
        if sheet.title.strip() == "DIC 1" and sheet.title != december_sheet:
            warnings.append(f"Hoja alternativa omitida: {sheet.title!r}")
            continue
        lookup = {}
        for merged in sheet.merged_cells.ranges:
            cell = sheet.cell(merged.min_row, merged.min_col)
            for row in range(merged.min_row, merged.max_row + 1):
                for col in range(merged.min_col, merged.max_col + 1):
                    lookup[row, col] = cell
        for court, columns in [("court-main", range(2, 9)), ("court-multi", range(11, 18))]:
            for offset, col in enumerate(columns):
                date = sheet.cell(3, col).value
                if not isinstance(date, datetime):
                    continue
                if sheet.title == "DIC 3":
                    expected = datetime(2026, 12, 14) + timedelta(days=offset)
                    if date != expected:
                        warnings.append(f"{sheet.title}!{sheet.cell(3,col).coordinate}: {date.date()} interpretado como {expected.date()}")
                        date = expected
                day = date.date().isoformat()
                if not first_day <= day < last_day:
                    continue
                slots = []
                for row in range(4, 34):
                    cell = lookup.get((row, col), sheet.cell(row, col))
                    name = clean(cell.value)
                    if name:
                        slots.append((row, name, cell))
                i = 0
                while i < len(slots):
                    row, name, cell = slots[i]
                    end = row + 1
                    i += 1
                    while i < len(slots) and slots[i][0] == end and plain(slots[i][1]) == plain(name):
                        end += 1
                        i += 1
                    start = date.replace(hour=0, minute=0, second=0, microsecond=0, tzinfo=TZ) + timedelta(minutes=540 + (row-4)*30)
                    finish = start + timedelta(minutes=(end-row)*30)
                    kind, mode, price = classify(name, is_gray(cell, themes), charge_mn)
                    if "torneo polis" in plain(name) and day >= "2026-12-01":
                        warnings.append(f"Torneo Polis omitido: {day} {sheet.title}!{cell.coordinate}")
                        continue
                    # The supplied match schedule replaces all generic own-tournament blocks.
                    if kind == "type-tournament":
                        continue
                    records.append({
                        "client_name": name, "court_id": court, "starts_at": iso(start), "ends_at": iso(finish),
                        "booking_type_id": kind, "payment_mode": mode, "list_price": price, "final_price": price,
                        "color": COLORS[kind], "notes": f"Actualizado de {path.name} · {sheet.title} {cell.coordinate}",
                        "source": "excel", "series_id": None,
                    })
    return records, warnings


def read_matches(schedule):
    result = []
    for day, time, category, round_number, home, away in schedule["matches"]:
        if schedule["recess"]["from"] <= day <= schedule["recess"]["through"]:
            raise ValueError("Hay un partido dentro del receso.")
        start = datetime.fromisoformat(f"{day}T{time}:00").replace(tzinfo=TZ)
        result.append({
            "client_name": f"{home} – {away}", "court_id": schedule["courtId"],
            "starts_at": iso(start), "ends_at": iso(start + timedelta(minutes=schedule["durationMinutes"])),
            "booking_type_id": "type-tournament", "payment_mode": "bonificado",
            "list_price": 0, "final_price": 0, "color": COLORS["type-tournament"],
            "notes": f"Clausura Madryn Norte · {category} · Fecha {round_number} · Calendario desde el 25/11",
            "source": "excel", "series_id": None,
        })
    return result


def booking_slots(row):
    start, end = parse_time(row["starts_at"]), parse_time(row["ends_at"])
    if end <= start or start.minute % 30 or end.minute % 30 or start.second or end.second:
        raise ValueError(f"Horario inválido: {row['client_name']}")
    while start < end:
        yield row["court_id"], iso(start)
        start += timedelta(minutes=30)


def sql(value):
    if value is None:
        return "NULL"
    if isinstance(value, (int, float)):
        return str(value)
    return "'" + str(value).replace("'", "''") + "'"


def insert(table, row):
    return f"INSERT INTO {table} ({','.join(row)}) VALUES ({','.join(sql(v) for v in row.values())});"


def manually_edited(db, row):
    if row.get("deleted_at"):
        return True
    if row["source"] not in ("excel", "recurring"):
        return True
    if row["version"] <= 1:
        return False
    last = db.execute("SELECT action,after_json FROM audit_log WHERE entity_type='reservation' AND entity_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1", (row["id"],)).fetchone()
    return not (last and last["action"].startswith("refresh-") and json.loads(last["after_json"]).get("version") == row["version"])


def continuous_rules(records, through, actor, person):
    fixed = collections.defaultdict(list)
    for row in records:
        if row["booking_type_id"] == "type-fixed":
            start = parse_time(row["starts_at"]).astimezone(TZ)
            key = (row["court_id"], plain(row["client_name"]), start.weekday(), start.strftime("%H:%M"))
            fixed[key].append(row)
    source_last = max(parse_time(row["starts_at"]).astimezone(TZ).date().isoformat() for row in records)
    rules, exceptions, generated = [], [], []
    for key, rows in fixed.items():
        rows.sort(key=lambda row: row["starts_at"])
        latest = rows[-1]
        start = parse_time(latest["starts_at"]).astimezone(TZ)
        minutes = int((parse_time(latest["ends_at"])-parse_time(latest["starts_at"])).total_seconds()/60)
        rule_id = "fixed-" + digest("|".join(str(v) for v in key))
        series_id = "series-import-" + hashlib.sha1(f"{key[0]}|{key[1]}".encode()).hexdigest()[:14]
        for row in rows:
            row.update(recurrence_id=rule_id, recurrence_date=parse_time(row["starts_at"]).astimezone(TZ).date().isoformat(), series_id=series_id)
        template = {
            "clientName": latest["client_name"], "courtId": latest["court_id"], "bookingTypeId": "type-fixed",
            "color": latest["color"], "paymentMode": latest["payment_mode"], "listPrice": latest["list_price"], "finalPrice": latest["final_price"],
            "notes": "Turno fijo semanal · continuidad del turnero vigente",
            "coverage": [{"staffId": person, "functionName": "Atención de cancha", "startOffsetMinutes": 0, "endOffsetMinutes": minutes}],
        }
        rules.append({"id": rule_id, "series_id": series_id, "template_json": json.dumps(template, ensure_ascii=False),
                      "weekday": (key[2]+1)%7, "local_time": key[3], "duration_minutes": minutes,
                      "starts_on": rows[0]["recurrence_date"], "ends_on": None, "active": 1, "created_by": actor})
        explicit_dates = {row["recurrence_date"] for row in rows}
        day = datetime.fromisoformat(rows[0]["recurrence_date"]).replace(tzinfo=TZ)
        while day.date().isoformat() < through:
            on_date = day.date().isoformat()
            if day.weekday() == key[2]:
                if on_date <= source_last:
                    # Preserve dated exceptions in the Excel, including holidays.
                    if on_date not in explicit_dates:
                        exceptions.append({"rule_id": rule_id, "on_date": on_date})
                else:
                    time = datetime.fromisoformat(f"{on_date}T{key[3]}:00").replace(tzinfo=TZ)
                    generated.append({**latest, "starts_at": iso(time), "ends_at": iso(time+timedelta(minutes=minutes)),
                                      "recurrence_id": rule_id, "recurrence_date": on_date, "series_id": series_id,
                                      "notes": template["notes"], "source": "recurring"})
            day += timedelta(days=1)
    return rules, exceptions, generated


def refresh(source, fixtures, snapshot, output, december_sheet="DIC 1", charge_mn=False):
    schedule = json.loads(fixtures.read_text(encoding="utf-8"))
    first, last = schedule["from"], schedule["until"]
    from_iso, to_iso = iso(datetime.fromisoformat(first).replace(tzinfo=TZ)), iso(datetime.fromisoformat(last).replace(tzinfo=TZ))
    wanted, warnings = read_excel(source, first, last, december_sheet, charge_mn)
    excel_count = len(wanted)
    rules, exceptions, generated = continuous_rules(wanted, last, "user-ezequiel", "staff-yani")
    wanted += generated
    matches = read_matches(schedule)
    wanted += matches
    unique = {}
    occupancy = {}
    for row in wanted:
        key = (row["court_id"], row["starts_at"], row["ends_at"], plain(row["client_name"]))
        if key in unique:
            continue
        unique[key] = row
        for slot in booking_slots(row):
            if slot in occupancy:
                raise ValueError(f"Superposición: {row['client_name']} / {occupancy[slot]} / {slot}")
            occupancy[slot] = row["client_name"]
    wanted = sorted(unique.values(), key=lambda r: (r["starts_at"], r["court_id"], r["client_name"]))
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.executescript(snapshot.read_text(encoding="utf-8"))
    if not db.execute("SELECT 1 FROM sqlite_master WHERE name='recurring_rules'").fetchone():
        db.executescript((Path(__file__).parent.parent/"drizzle/0006_continuous_reservations.sql").read_text(encoding="utf-8"))
    db.execute("PRAGMA foreign_keys=ON")
    old_rows = [dict(row) for row in db.execute("SELECT * FROM reservations WHERE starts_at>=? AND starts_at<?", (from_iso, to_iso))]
    history = [tuple(row) for row in db.execute("SELECT * FROM reservations WHERE starts_at<? ORDER BY id", (from_iso,))]
    payments_before = [tuple(row) for row in db.execute("SELECT * FROM payments ORDER BY id")]
    logs_before = [dict(row) for row in db.execute("SELECT * FROM work_logs ORDER BY id")]
    actor = db.execute("SELECT id FROM users WHERE username='ezequiel'").fetchone()["id"]
    person = db.execute("SELECT id FROM staff WHERE name='Yani' AND active=1").fetchone()["id"]
    existing_by_id = {r["id"]: r for r in old_rows}
    matched, used, additions, updates = [], set(), [], []
    for row in wanted:
        candidates = [r for r in old_rows if r["id"] not in used and r["court_id"] == row["court_id"] and r["starts_at"] == row["starts_at"] and plain(r["client_name"]) == plain(row["client_name"])]
        if len(candidates) > 1:
            raise ValueError(f"Identidad ambigua en la agenda: {row['client_name']}")
        before = candidates[0] if candidates else None
        if before and manually_edited(db, before):
            raise ValueError(f"Reserva editada manualmente requiere revisión: {before['id']}")
        row["id"] = before["id"] if before else "refresh-" + digest("|".join([row["court_id"], row["starts_at"], row["ends_at"], plain(row["client_name"])]))
        if row["booking_type_id"] == "type-fixed" and not row.get("series_id"):
            row["series_id"] = (before or {}).get("series_id") or "series-import-" + hashlib.sha1(f"{row['court_id']}|{plain(row['client_name'])}".encode()).hexdigest()[:14]
        if before:
            used.add(before["id"])
            updates.append((before, row))
        else:
            additions.append(row)
        matched.append(row)
    retired = [r for r in old_rows if r["id"] not in used and r["status"] != "cancelado"]
    for row in retired:
        if manually_edited(db, row) or db.execute("SELECT 1 FROM payments WHERE reservation_id=? LIMIT 1", (row["id"],)).fetchone() or db.execute("SELECT 1 FROM work_logs WHERE reservation_id=? LIMIT 1", (row["id"],)).fetchone():
            raise ValueError(f"Reserva con actividad manual requiere revisión antes de reemplazarla: {row['id']}")
    retained = [dict(r) for r in db.execute("SELECT * FROM reservations WHERE status!='cancelado'") if r["id"] not in existing_by_id]
    for row in retained:
        for slot in booking_slots(row):
            if slot in occupancy:
                raise ValueError(f"La importación se cruza con una reserva fuera del alcance: {row['id']}")
    batch = "refresh-" + digest(source.read_bytes().hex() + fixtures.read_text(encoding="utf-8") + snapshot.read_text(encoding="utf-8"))
    now = iso(datetime.now(timezone.utc))
    statements = ["PRAGMA foreign_keys=ON;", "CREATE TABLE _turnero_refresh_guard (ok INTEGER NOT NULL CHECK(ok=1));"]
    for table in ["reservations", "payments", "work_logs", "reservation_slots", "recurring_rules", "recurring_exceptions"]:
        count = db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
        statements.append(f"INSERT INTO _turnero_refresh_guard SELECT CASE WHEN (SELECT COUNT(*) FROM {table})={count} THEN 1 ELSE 0 END;")
    for row in old_rows:
        statements.append(f"INSERT INTO _turnero_refresh_guard SELECT CASE WHEN EXISTS(SELECT 1 FROM reservations WHERE id={sql(row['id'])} AND version={row['version']} AND updated_at={sql(row['updated_at'])} AND status={sql(row['status'])}) THEN 1 ELSE 0 END;")
    for row in old_rows:
        statements.append(f"DELETE FROM reservation_slots WHERE reservation_id={sql(row['id'])};")
    for rule in rules:
        old_rule = db.execute("SELECT active FROM recurring_rules WHERE id=?", (rule["id"],)).fetchone()
        if old_rule and not old_rule["active"]:
            raise ValueError(f"La continuidad {rule['id']} fue detenida manualmente y requiere revisión.")
        fields = {**rule, "updated_at": now}
        statements.append(insert("recurring_rules", fields)[:-1] + " ON CONFLICT(id) DO UPDATE SET " + ",".join(k+"=excluded."+k for k in fields if k!="id") + ";")
    for exception in exceptions:
        statements.append(insert("recurring_exceptions", exception)[:-1]+" ON CONFLICT(rule_id,on_date) DO NOTHING;")
    def audit(entity, before, after, action):
        statements.append(insert("audit_log", {
            "id": batch + "-" + digest(entity + action), "entity_type": "reservation", "entity_id": entity,
            "action": action, "before_json": json.dumps(before, ensure_ascii=False) if before else None,
            "after_json": json.dumps(after, ensure_ascii=False), "user_id": actor, "created_at": now,
        }))
    for row in retired:
        statements.append(f"UPDATE reservations SET status='cancelado',deleted_at={sql(now)},version=version+1,updated_at={sql(now)} WHERE id={sql(row['id'])};")
        audit(row["id"], row, {"status": "cancelado", "deleted_at": now, "reason": "Reemplazado por el Excel vigente y el calendario de partidos"}, "refresh-retire")
    for before, row in updates:
        fields = {k: v for k, v in row.items() if k != "id"}
        fields.update(status="confirmado", version=before["version"]+1, updated_at=now)
        statements.append(f"UPDATE reservations SET {','.join(k+'='+sql(v) for k,v in fields.items())} WHERE id={sql(row['id'])};")
        audit(row["id"], before, fields, "refresh-update")
    for row in additions:
        fields = {**row, "status": "confirmado", "created_by": actor, "created_at": now, "updated_at": now}
        statements.append(insert("reservations", fields))
        audit(row["id"], None, fields, "refresh-create")
    for row in matched:
        for court, at in booking_slots(row):
            statements.append(insert("reservation_slots", {"id": "slot-"+digest(row["id"]+at), "reservation_id": row["id"], "court_id": court, "slot_at": at}))
        same = [log for log in logs_before if log["reservation_id"] == row["id"] and log["staff_id"] == person and log["starts_at"] == row["starts_at"] and log["ends_at"] == row["ends_at"]]
        if not same:
            statements.append(insert("work_logs", {"id": "cover-"+digest(row["id"]+person+row["starts_at"]+row["ends_at"]), "reservation_id": row["id"], "staff_id": person, "starts_at": row["starts_at"], "ends_at": row["ends_at"], "function_name": "Organización de torneo" if row["booking_type_id"] == "type-tournament" else "Atención de cancha", "notes": "Cobertura asignada por Ezequiel al actualizar la agenda", "created_by": actor, "created_at": now}))
    statements.append("DROP TABLE _turnero_refresh_guard;")
    plan = "\n".join(statements) + "\n"
    db.executescript("BEGIN;\n" + plan + "\nCOMMIT;")
    assert history == [tuple(row) for row in db.execute("SELECT * FROM reservations WHERE starts_at<? ORDER BY id", (from_iso,))], "Se modificó el historial fuera del alcance"
    assert payments_before == [tuple(row) for row in db.execute("SELECT * FROM payments ORDER BY id")], "Se modificaron pagos"
    assert len(matched) == db.execute("SELECT COUNT(*) FROM reservations WHERE status!='cancelado' AND starts_at>=? AND starts_at<?", (from_iso, to_iso)).fetchone()[0]
    assert not db.execute("PRAGMA foreign_key_check").fetchall()
    for row in matched:
        assert db.execute("SELECT COUNT(*) FROM reservation_slots WHERE reservation_id=?", (row["id"],)).fetchone()[0] == len(list(booking_slots(row)))
        assert db.execute("SELECT COUNT(*) FROM work_logs WHERE reservation_id=? AND staff_id=? AND starts_at=? AND ends_at=?", (row["id"], person, row["starts_at"], row["ends_at"])).fetchone()[0] == 1
    summary = {
        "from": first, "untilExclusive": last, "sourceReservations": excel_count, "matches": len(matches),
        "continuousRules": len(rules), "fixedContinuations": len(generated), "datedExceptions": len(exceptions),
        "activeTotal": len(matched), "inserted": len(additions), "updated": len(updates), "softCanceled": len(retired),
        "assignedTo": "Yani", "byType": dict(collections.Counter(r["booking_type_id"] for r in matched)),
        "byPrice": dict(collections.Counter(r["final_price"] for r in matched)), "warnings": warnings,
        "historyPreserved": len(history), "paymentsPreserved": len(payments_before),
        "sourceSha256": hashlib.sha256(source.read_bytes()).hexdigest(), "batchId": batch,
        "verifiedOnIsolatedDatabase": True,
    }
    output.mkdir(parents=True, exist_ok=True)
    (output/"plan.sql").write_text(plan, encoding="utf-8")
    (output/"summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    (output/"reservations.json").write_text(json.dumps(matched, ensure_ascii=False, indent=2), encoding="utf-8")
    db.close()
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--fixtures", type=Path, required=True)
    parser.add_argument("--snapshot", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--december-sheet", default="DIC 1")
    parser.add_argument("--charge-mn", action="store_true")
    args = parser.parse_args()
    print(json.dumps(refresh(args.source, args.fixtures, args.snapshot, args.output, args.december_sheet, args.charge_mn), ensure_ascii=False, indent=2))
