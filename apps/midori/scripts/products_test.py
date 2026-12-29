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

    def test_the_diet_comes_from_label_and_ingredients(self):
        for tags, expected in (
            ({}, (None, None, None)),
            ({"ingredients_analysis_tags": "en:palm-oil-free,en:vegan,en:vegetarian"}, (1, 1, 1)),
            ({"ingredients_analysis_tags": "en:non-vegan,en:vegetarian"}, (0, 1, 1)),
            ({"ingredients_analysis_tags": "en:maybe-vegan,en:maybe-vegetarian"}, (2, 2, 2)),
            ({"ingredients_analysis_tags": "en:vegan-status-unknown,en:vegetarian-status-unknown"}, (None, None, None)),
            ({"ingredients_analysis_tags": "en:non-vegan,en:non-vegetarian"}, (0, 0, 2)),
            ({"ingredients_analysis_tags": "en:non-vegan,en:non-vegetarian", "ingredients_tags": "en:salt,en:fish,en:tuna"}, (0, 0, 1)),
            ({"ingredients_analysis_tags": "en:non-vegan,en:non-vegetarian", "ingredients_tags": "en:fish,en:gelatine"}, (0, 0, 0)),
            ({"categories_tags": "en:meats-and-their-products,en:meats"}, (0, 0, 0)),
            ({"categories_tags": "en:seafood"}, (0, 0, 2)),
            ({"categories_tags": "en:meats,en:meat-alternatives"}, (None, None, None)),
            ({"labels_tags": "en:vegetarian,en:vegan", "ingredients_analysis_tags": "en:non-vegan"}, (1, 1, 1)),
            ({"labels_tags": "en:vegan", "ingredients_tags": "en:sugar,en:gelatin"}, (2, 2, 2)),
            ({"labels_tags": "en:vegan", "categories_tags": "en:fishes"}, (1, 1, 1)),
            ({"labels_tags": "en:vegetarian", "ingredients_analysis_tags": "en:maybe-vegan,en:maybe-vegetarian"}, (2, 1, 1)),
        ):
            found = products.product(ROW | tags)
            self.assertEqual((found["vegan"], found["vegetarian"], found["pescetarian"]), expected, tags)

    def test_allergens_come_from_declaration_and_ingredients(self):
        for tags, expected in (
            ({}, (None, None, None)),
            ({"allergens": "en:none"}, (None, None, None)),
            ({"allergens": "en:milk,en:gluten,de:Weizenprotein"}, ("gluten,milk", None, None)),
            ({"ingredients_tags": "en:cereal,en:wheat,en:dairy,en:milk,en:soya-lecithin"}, ("gluten,milk,soy", None, None)),
            ({"ingredients_tags": "en:coconut-milk,en:buckwheat,en:cocoa-butter,en:nutmeg,en:soya-oil"}, (None, None, None)),
            ({"allergens": "en:milk", "traces_tags": "en:milk,en:nuts"}, ("milk", "nuts", None)),
            ({"labels_tags": "en:no-gluten,en:no-lactose", "allergens": "en:milk"}, ("milk", None, "gluten,lactose")),
            ({"labels_tags": "en:no-gluten", "ingredients_tags": "en:wheat"}, ("gluten", None, None)),
            ({"ingredients_tags": "en:tree-nut"}, ("nuts", None, None)),
            ({"ingredients_tags": "en:tree-nut,en:chestnut"}, (None, None, None)),
            ({"ingredients_tags": "en:oat"}, ("gluten", None, None)),
            ({"labels_tags": "en:no-gluten", "ingredients_tags": "en:oat"}, (None, None, "gluten")),
            ({"labels_tags": "en:no-gluten", "traces_tags": "en:gluten"}, (None, "gluten", None)),
        ):
            found = products.product(ROW | tags)
            self.assertEqual((found["allergens"], found["traces"], found["free_from"]), expected, tags)

    def test_a_vegan_label_with_declared_milk_is_uncertain(self):
        found = products.product(ROW | {"labels_tags": "en:vegan", "allergens": "en:milk"})
        self.assertEqual((found["vegan"], found["vegetarian"]), (products.MAYBE, products.YES))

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
