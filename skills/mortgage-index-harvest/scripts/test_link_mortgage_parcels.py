#!/usr/bin/env python3
"""Rule tests for link_mortgage_parcels.py (no network, no data files, no duckdb needed).

Each case is a shape seen in Hillsborough FL index records; the expected outcomes are the ones
the document answer key confirmed (reference/parcel-linking.md sections 3 and 5).
Run: python3 skills/mortgage-index-harvest/scripts/test_link_mortgage_parcels.py
"""
import os, sys, unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import link_mortgage_parcels as L


class ParseLegal(unittest.TestCase):
    def test_lot_block_subdivision(self):
        p = L.parse_legal("L 15 B 83 WATERSET PH 5A-1")
        self.assertEqual((p["kind"], p["lot"], p["block"], p["sub"]), ("lot_block", "15", "83", "WATERSET PH 5A-1"))

    def test_letter_block_and_no_space(self):
        p = L.parse_legal("L8 B A COUNTRYWAY PAR B")
        self.assertEqual((p["lot"], p["block"]), ("8", "A"))

    def test_part_and_several_lots_are_flagged(self):
        p = L.parse_legal("L 12 PT L 11 PT B 62 SAMPLE ISLANDS SECTION")
        self.assertTrue(p["several_lots"] or p["part_lot"])
        self.assertTrue(L.parse_legal("PT L 17,18 B 8 SUNSET ADDN")["part_lot"])

    def test_not_attempted(self):
        self.assertEqual(L.parse_legal("")["kind"], "blank_legal")
        self.assertEqual(L.parse_legal("UNIT 236 SAMPLE CONDO")["kind"], "condo_unit")
        self.assertEqual(L.parse_legal("S 12 T 28 R 19 PT OF NE 1/4")["kind"], "section_township_range")
        self.assertEqual(L.parse_legal("SILD INST # 2020123456")["kind"], "other_instrument")


class ParcelFields(unittest.TestCase):
    def test_numeric_and_letter_fields(self):
        self.assertEqual(L.norm_field("000012"), "12")
        self.assertEqual(L.norm_field("M00000"), "M")
        self.assertEqual(L.norm_field("00000"), "0")


class Subdivision(unittest.TestCase):
    def agrees(self, a, b):
        return L.sub_agrees(a, b)[0]

    def test_apostrophe_deleted(self):
        self.assertTrue(self.agrees("KINGS FOREST", "KING'S FOREST"))

    def test_two_word_names_need_two_words(self):
        self.assertFalse(self.agrees("KINGS FOREST", "KINGS LAKE"))

    def test_clerk_abbreviations_count(self):
        for a, b in [("SUNSET PK", "SUNSET PARK"), ("CITRUS PTE #1", "CITRUS POINTE UNIT 1"),
                     ("BELMONT TWNHMS PAR F", "BELMONT TOWNHOMES PARCEL F"), ("BELLMONT HGTS", "BELLMONT HEIGHTS"),
                     ("HENDERSON RD SUBD #2", "HENDERSON ROAD SUBDIVISION UNI")]:
            self.assertTrue(self.agrees(a, b), (a, b))

    def test_one_word_parcel_text_needs_one(self):
        self.assertTrue(self.agrees("CLAYTON SUBD AT BRANDON", "CLAYTON SUBDIVISION"))

    def test_near_spelling_is_reported(self):
        ok, near = L.sub_agrees("SILVER FORREST", "SILVER FOREST")
        self.assertTrue(ok)
        self.assertTrue(near)  # FORREST/FOREST is a near spelling: the link is flagged for a check
        ok, near = L.sub_agrees("WATERSIDE", "WATERSEDGE")
        self.assertEqual((ok, near), (True, True))

    def test_different_names(self):
        self.assertFalse(self.agrees("WEST PARK ESTATES # 4", "WEST TAMPA"))

    def test_distinctive_first_word_must_match(self):
        # Wrong links found by the 2026-12-02 document check.
        self.assertFalse(self.agrees("OAKHURST PARK", "PARK VILLAGE"))
        self.assertFalse(self.agrees("GLENN WOOD SUBD", "VILLAGE WOOD"))
        self.assertFalse(self.agrees("STARLING AT FISH HAWK PH 1B-1", "FISH HAWK TRAILS UNITS 1 AND 2"))
        self.assertFalse(self.agrees("CREST VIEW ON BAYSHORE BOULEVARD", "BAYSHORE ON THE BOULEVARD A CO"))

    def test_plat_words_are_not_names(self):
        self.assertTrue(self.agrees("REVISED MAP WEST SHORE CREST", "WEST SHORE CREST"))
        self.assertFalse(self.agrees("REVISED MAP WEST SHORE CREST", "BEL MAR SHORES REVISED"))

    def test_two_letter_abbreviation_needs_same_last_letter(self):
        self.assertTrue(L.abbreviates("PK", "PARK"))
        self.assertFalse(L.abbreviates("TR", "TERRACE"))
        self.assertTrue(L.abbreviates("VILL", "VILLAGE"))


    def test_parcel_word_inside_index_word_is_not_a_match(self):
        self.assertFalse(self.agrees("RIVERBEND MANOR", "RIVER MANOR"))
        self.assertFalse(self.agrees("BAYAMO WEST TAMPA SUBD", "WEST BAY PHASE IV"))

    def test_word_cut_at_30_characters(self):
        self.assertTrue(self.agrees("EASTWOOD SUBD FIRST ADD", "EASTWOOD SUBDIVISION 1ST ADDIT"))
        self.assertTrue(self.agrees("LAKEVIEW VILLAGE SEC K # II", "LAKEVIEW VILLAGE SECTION K UNI"))

    def test_roman_numerals_and_plat_abbreviations_are_not_names(self):
        self.assertTrue(self.agrees("VILLAGE V OF CARROLLWOOD VILLAGE PH II", "VILLAGE V OF CARROLLWOOD VILLA"))
        self.assertTrue(self.agrees("SUNSHINE VILL PH 3A & 4", "SUNSHINE VILLAGE PHASES 3A AND"))
        self.assertTrue(self.agrees("SUMMERFIELD VILL 1 TR 30 PH II, III", "SUMMERFIELD VILLAGE 1 TRACT 30"))


class TieBreak(unittest.TestCase):
    def test_numbered_addition_wins(self):
        idx = L.all_tokens("WESTWOOD SUBDIVISION FIRST ADDITION")
        self.assertGreater(L.shared(idx, L.all_tokens("WESTWOOD SUBDIVISION 1ST ADDIT")),
                           L.shared(idx, L.all_tokens("WESTWOOD SUBDIVISION")))


if __name__ == "__main__":
    unittest.main()
