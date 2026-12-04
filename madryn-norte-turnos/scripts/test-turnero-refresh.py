import json
from pathlib import Path
from types import SimpleNamespace
import unittest

from reconcile_turnero import classify, read_matches, booking_slots, is_gray, continuous_rules


class TurneroRefreshTests(unittest.TestCase):
    def test_continuity_preserves_dated_gaps_and_extends_after_the_excel(self):
        records = [{"client_name": "Banfield", "court_id": "court-main", "booking_type_id": "type-fixed", "color": "#BFD7F2", "payment_mode": "mensual", "list_price": 0, "final_price": 0, "source": "excel", "notes": "", "starts_at": date+"T22:00:00.000Z", "ends_at": date+"T23:00:00.000Z"} for date in ["2026-12-07","2026-12-21"]]
        rules, exceptions, generated = continuous_rules(records, "2027-01-12", "user-ezequiel", "staff-yani")
        self.assertEqual(len(rules),1)
        self.assertIsNone(rules[0]["ends_on"])
        self.assertEqual(exceptions,[{"rule_id":rules[0]["id"],"on_date":"2026-12-14"}])
        self.assertEqual([r["recurrence_date"] for r in generated],["2026-12-28","2027-01-04","2027-01-11"])
        self.assertTrue(all(r["final_price"]==0 and r["payment_mode"]=="mensual" for r in generated))
    def test_monthly_clients_take_precedence_over_hockey_or_fixed(self):
        for name in ["Lisiadas FC", "Banfield", "Silvina Hockey", "Silvana Hockey", "Silvaba hockey"]:
            self.assertEqual(classify(name, True), ("type-fixed", "mensual", 0))

    def test_fixed_and_one_off_prices(self):
        self.assertEqual(classify("Andy", True), ("type-fixed", "por_encuentro", 40000))
        self.assertEqual(classify("Naim", False), ("type-rental", "por_encuentro", 40000))
        self.assertEqual(classify("Básquet FCN", True), ("type-fixed", "por_encuentro", 40000))
        self.assertEqual(classify("Arqueritos Tomi", True), ("type-fixed", "por_encuentro", 20000))
        self.assertEqual(classify("Arqueros Tomy", False), ("type-rental", "por_encuentro", 20000))
        self.assertEqual(classify("Cumpleañito", False), ("type-birthday", "por_encuentro", 150000))

    def test_own_activities_and_own_tournament_have_no_price(self):
        for name in ["Hockey MN", "Fútbol adolescentes MN", "Equipo Femenino Marcos MN", "Entrenamiento Marcos MN"]:
            self.assertEqual(classify(name, False), ("type-training", "bonificado", 0))
        self.assertEqual(classify("Torneo +30", False), ("type-tournament", "bonificado", 0))
        self.assertEqual(classify("Torneo Polis", False), ("type-tournament-external", "por_encuentro", 40000))

    def test_gray_is_based_on_visible_fill_and_not_text(self):
        cell = lambda rgb, pattern="solid": SimpleNamespace(fill=SimpleNamespace(patternType=pattern, fgColor=SimpleNamespace(type="rgb", rgb=rgb)))
        for gray in ["FFAEAEAE", "FFB7B7B7", "FFBFBFBF", "FF999999"]:
            self.assertTrue(is_gray(cell(gray), []))
        self.assertFalse(is_gray(cell("FF92D050"), []))
        self.assertFalse(is_gray(cell("FFFFFFFF"), []))
        self.assertFalse(is_gray(cell("FFB7B7B7", None), []))

    def test_fixture_counts_dates_midnight_and_recess(self):
        schedule = json.loads((Path(__file__).parent/"data/clausura-2026-desde-2026-11-25.json").read_text(encoding="utf-8"))
        matches = read_matches(schedule)
        self.assertEqual(len(matches), 54)
        self.assertEqual(sum(r[0].startswith("2026-11") for r in schedule["matches"]), 11)
        self.assertEqual(sum(r[0].startswith("2026-12") for r in schedule["matches"]), 19)
        self.assertEqual(sum(r[0].startswith("2027-01") for r in schedule["matches"]), 24)
        self.assertEqual(matches[0]["starts_at"], "2026-11-26T00:00:00.000Z")
        self.assertEqual(matches[2]["ends_at"], "2026-11-26T03:00:00.000Z")
        occupied = set()
        for match in matches:
            self.assertEqual(match["final_price"], 0)
            self.assertEqual(match["booking_type_id"], "type-tournament")
            for slot in booking_slots(match):
                self.assertNotIn(slot, occupied)
                occupied.add(slot)
        self.assertEqual(len(occupied), 108)
        schedule["matches"].append(["2026-12-25", "20:00", "Femenino +30", 1, "A", "B"])
        with self.assertRaises(ValueError):
            read_matches(schedule)


if __name__ == "__main__":
    unittest.main()
