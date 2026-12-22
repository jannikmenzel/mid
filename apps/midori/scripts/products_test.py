import gzip
import hashlib
import io
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path

import products

ROW = {
    "code": "4006381333931",
    "product_name": "  Hafer   Riegel ",
    "brands": "Kornhof,Other",
    "countries_tags": "en:austria,en:germany",
    "serving_size": "1 Riegel (40 g)",
    "serving_quantity": "40",
    "energy-kcal_100g": "400",
    "energy_100g": "1674",
    "fat_100g": "10",
    "saturated-fat_100g": "2",
    "carbohydrates_100g": "60",
    "sugars_100g": "20",
    "fiber_100g": "",
    "proteins_100g": "12",
    "salt_100g": "0.1",
}


def row(**changes):
    return ROW | {key.replace("__", "-"): value for key, value in changes.items()}


class Products(unittest.TestCase):
    def test_a_product_is_cleaned(self):
        found = products.product(ROW)
        self.assertEqual(found["code"], 4006381333931)
        self.assertEqual((found["name"], found["brand"]), ("Hafer Riegel", "Kornhof"))
        self.assertEqual(found["portion_mg"], 40_000)
        self.assertIsNone(found["fibre"])

    def test_unusable_products_are_dropped(self):
        for change in (
            {"countries_tags": "en:france"},
            {"code": "4006381333930"},
            {"code": "123"},
            {"code": "00000000"},
            {"product_name": " "},
            {"energy__kcal_100g": "1674"},
            {"fat_100g": ""},
            {"fat_100g": "-1"},
            {"fat_100g": "nan"},
            {"proteins_100g": "101"},
            {"carbohydrates_100g": "90"},
        ):
            self.assertIsNone(products.product(row(**change)), change)

    def test_energy_falls_back_to_kilojoule(self):
        self.assertEqual(products.product(row(energy__kcal_100g=""))["energy_kcal"], 400.1)

    def test_an_impossible_part_is_unknown(self):
        found = products.product(row(sugars_100g="70", salt_100g="500"))
        self.assertIsNone(found["sugar"])
        self.assertIsNone(found["salt"])

    def test_a_portion_needs_a_weight(self):
        self.assertIsNone(products.product(row(serving_size="1 Riegel"))["portion_mg"])
        self.assertIsNone(products.product(row(serving_quantity="0"))["portion_mg"])

    def test_the_file_matches_its_manifest(self):
        lines = ["\t".join(ROW), "\t".join(ROW.values()), "\t".join(row(product_name='5" Pizza', code="96385074").values())]
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder)
            manifest = products.publish(products.read(io.StringIO("\n".join(lines))), out, "2026-03-01", 2)
            self.assertEqual(manifest, json.loads((out / "products.json").read_text()))
            data = (out / manifest["file"]).read_bytes()
            self.assertEqual(manifest["sha256"], hashlib.sha256(data).hexdigest())
            self.assertEqual(sorted(p.name for p in out.iterdir()), ["products-2026-03-01.db.gz", "products.json"])
            (out / "test.db").write_bytes(gzip.decompress(data))
            db = sqlite3.connect(out / "test.db")
            self.assertEqual(db.execute("SELECT name FROM products ORDER BY code").fetchall(), [('5" Pizza',), ("Hafer Riegel",)])
            self.assertEqual(db.execute("SELECT * FROM meta").fetchall(), [("2026-03-01", 2)])
            db.close()

    def test_too_few_products_are_not_published(self):
        with tempfile.TemporaryDirectory() as folder:
            with self.assertRaises(SystemExit):
                products.publish([ROW], Path(folder), "2026-03-01", 2)
            self.assertEqual(list(Path(folder).iterdir()), [])


if __name__ == "__main__":
    unittest.main()
