import argparse
import csv
import gzip
import hashlib
import json
import re
import sqlite3
import sys
from datetime import date
from pathlib import Path

FORMAT = 1
COUNTRY = "en:germany"
KJ_PER_KCAL = 4.184
MAX_KCAL = 950
MAX_NAME = 200
MAX_BRAND = 100
SCHEMA = """
CREATE TABLE meta (date TEXT NOT NULL, products INTEGER NOT NULL);
CREATE TABLE products (
    code INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    brand TEXT,
    portion_mg INTEGER,
    energy_kcal REAL NOT NULL,
    fat REAL NOT NULL,
    carbs REAL NOT NULL,
    protein REAL NOT NULL,
    saturated_fat REAL,
    sugar REAL,
    fibre REAL,
    salt REAL,
    vegan INTEGER,
    vegetarian INTEGER,
    pescetarian INTEGER,
    allergens TEXT,
    traces TEXT,
    free_from TEXT
);
"""
REQUIRED = [("fat", "fat_100g"), ("carbs", "carbohydrates_100g"), ("protein", "proteins_100g")]
OPTIONAL = [("saturated_fat", "saturated-fat_100g"), ("sugar", "sugars_100g"), ("fibre", "fiber_100g"), ("salt", "salt_100g")]

NO, YES, MAYBE = 0, 1, 2
FISH = {"en:fish", "en:seafood", "en:crustacean", "en:mollusc", "en:fishes", "en:fishes-and-their-products", "en:crustaceans", "en:molluscs"}
MEAT = {"en:meat", "en:meats", "en:meats-and-their-products", "en:poultry", "en:poultries", "en:beef", "en:pork", "en:lard", "en:tallow", "en:gelatin", "en:gelatine", "en:e428"}
MEATLESS = {"en:meat-alternatives", "en:meat-analogues"}
ALLERGENS = {
    "gluten": ("en:gluten", "wheat durum-wheat wheat-starch wheat-protein barley malted-barley barley-malt-extract malt malt-extract rye spelt triticale emmer gluten"),
    "milk": ("en:milk", "milk dairy lactose casein milk-proteins milk-chocolate whey whey-protein cream butter cheese yogurt"),
    "eggs": ("en:eggs", "egg e1105"),
    "nuts": ("en:nuts", "almond hazelnut walnut cashew-nut cashew-nuts pistachio pistachio-nuts pecan-nut brazil-nut macadamia-nut"),
    "peanuts": ("en:peanuts", "peanut peanut-oil"),
    "soy": ("en:soybeans", "soya soya-bean soya-lecithin soy-protein soy-protein-isolate hydrolysed-soy-protein soy-sauce"),
    "sesame": ("en:sesame-seeds", "sesame sesame-seeds sesame-oil"),
    "mustard": ("en:mustard", "mustard"),
    "celery": ("en:celery", "celery celeriac celery-salt"),
    "fish": ("en:fish", "fish"),
    "crustaceans": ("en:crustaceans", "crustacean"),
    "molluscs": ("en:molluscs", "mollusc"),
    "lupin": ("en:lupin", "lupin lupin-bean lupin-flour"),
    "sulphites": ("en:sulphur-dioxide-and-sulphites", "sulfite e220 e221 e222 e223 e224 e226 e227 e228"),
}
ANIMAL = {"milk", "eggs", "fish", "crustaceans", "molluscs"}
GLUTEN_FREE = {"en:no-gluten", "en:certified-gluten-free"}
NO_NUTS = {"en:chestnut", "en:pine-nuts"}
LACTOSE_FREE = {"en:no-lactose"}


def gtin(code):
    if not re.fullmatch(r"[0-9]{8,14}", code) or not int(code):
        return None
    total = sum(int(digit) * (3 if i % 2 else 1) for i, digit in enumerate(reversed(code)))
    return int(code) if total % 10 == 0 else None


def number(text):
    try:
        value = float(text)
    except (TypeError, ValueError):
        return None
    return round(value, 3) if 0 <= value < 1e9 else None


def grams(text):
    value = number(text)
    return value if value is not None and value <= 100 else None


def energy(row):
    kcal = number(row["energy-kcal_100g"])
    if kcal is None:
        kj = number(row["energy_100g"])
        kcal = None if kj is None else kj / KJ_PER_KCAL
    return round(kcal, 1) if kcal is not None and kcal <= MAX_KCAL else None


def portion(row):
    if not re.search(r"\d\s*(g|gr|gramm?|ml|cl)\b", row["serving_size"] or "", re.IGNORECASE):
        return None
    quantity = number(row["serving_quantity"])
    return round(quantity * 1000) if quantity is not None and 1 <= quantity <= 2000 else None


def text(value, limit):
    return " ".join((value or "").split())[:limit].strip()


def tags(row, column):
    return {tag.strip() for tag in (row.get(column) or "").split(",") if tag.strip()}


def declared(row, column):
    found = tags(row, column)
    return {key for key, (tag, _) in ALLERGENS.items() if tag in found}


def listed(row):
    found = tags(row, "ingredients_tags")
    return {key for key, (_, names) in ALLERGENS.items() if any(f"en:{name}" in found for name in names.split())}


def allergens(row):
    labels = tags(row, "labels_tags")
    contains, traces = declared(row, "allergens") | listed(row), declared(row, "traces_tags")
    ingredients = tags(row, "ingredients_tags")
    labelled = bool(labels & GLUTEN_FREE)
    if "en:tree-nut" in ingredients and not ingredients & NO_NUTS:
        contains.add("nuts")
    if "en:oat" in ingredients and not labelled:
        contains.add("gluten")
    free = set()
    if labels & LACTOSE_FREE:
        free.add("lactose")
    if labelled and "gluten" not in contains | traces:
        free.add("gluten")

    def joined(keys):
        return ",".join(key for key in (*ALLERGENS, "lactose") if key in keys) or None

    return {"allergens": joined(contains), "traces": joined(traces - contains), "free_from": joined(free)}


def suits(row):
    found = diets(row)
    if found["vegan"] == YES and declared(row, "allergens") & ANIMAL:
        found["vegan"] = MAYBE
    return found


def diets(row):
    labels = tags(row, "labels_tags")
    analysis = tags(row, "ingredients_analysis_tags")
    parts = tags(row, "ingredients_tags") | tags(row, "categories_tags")
    fish, meat = bool(parts & FISH), bool(parts & MEAT) and not parts & MEATLESS

    def answer(diet):
        for tag, value in ((diet, YES), (f"non-{diet}", NO), (f"maybe-{diet}", MAYBE)):
            if f"en:{tag}" in analysis:
                return value
        return None

    if labels & {"en:vegan", "en:vegetarian"}:
        ingredients = tags(row, "ingredients_tags")
        vegetarian = MAYBE if ingredients & (FISH | MEAT) else YES
        pescetarian = MAYBE if ingredients & MEAT else YES
        vegan = vegetarian if "en:vegan" in labels else answer("vegan")
        return {"vegan": vegan, "vegetarian": vegetarian, "pescetarian": pescetarian}
    vegan, vegetarian = answer("vegan"), answer("vegetarian")
    if vegetarian != YES and (fish or meat):
        vegan = vegetarian = NO
    if vegetarian == YES:
        pescetarian = YES
    elif meat:
        pescetarian = NO
    elif vegetarian == NO:
        pescetarian = YES if fish and "en:non-vegetarian" in analysis else MAYBE
    else:
        pescetarian = vegetarian
    return {"vegan": vegan, "vegetarian": vegetarian, "pescetarian": pescetarian}


def product(row):
    if COUNTRY not in (row["countries_tags"] or "").split(","):
        return None
    code = gtin(row["code"] or "")
    name = text(row["product_name"], MAX_NAME)
    kcal = energy(row)
    values = {key: grams(row[column]) for key, column in REQUIRED}
    if code is None or not name or kcal is None or None in values.values() or sum(values.values()) > 105:
        return None
    values |= {key: grams(row[column]) for key, column in OPTIONAL}
    for part, whole in (("saturated_fat", "fat"), ("sugar", "carbs")):
        if values[part] is not None and values[part] > values[whole] + 0.5:
            values[part] = None
    brand = text((row["brands"] or "").split(",")[0], MAX_BRAND) or None
    return {"code": code, "name": name, "brand": brand, "portion_mg": portion(row), "energy_kcal": kcal, **values, **suits(row), **allergens(row)}


def read(stream):
    csv.field_size_limit(sys.maxsize)
    return csv.DictReader(stream, delimiter="\t", quoting=csv.QUOTE_NONE)


def build(rows, path, day):
    path.unlink(missing_ok=True)
    db = sqlite3.connect(path)
    db.executescript(SCHEMA)
    for row in rows:
        found = product(row)
        if found:
            columns = ", ".join(found)
            db.execute(f"INSERT OR IGNORE INTO products ({columns}) VALUES ({', '.join('?' * len(found))})", list(found.values()))
    count = db.execute("SELECT COUNT(*) FROM products").fetchone()[0]
    db.execute("INSERT INTO meta VALUES (?, ?)", (day, count))
    db.execute(f"PRAGMA user_version = {FORMAT}")
    db.commit()
    db.execute("VACUUM")
    db.close()
    return count


def publish(rows, out, day, minimum):
    out.mkdir(parents=True, exist_ok=True)
    database = out / "products.db"
    count = build(rows, database, day)
    size = database.stat().st_size
    data = gzip.compress(database.read_bytes(), 9, mtime=0)
    database.unlink()
    if count < minimum:
        raise SystemExit(f"only {count} products, expected at least {minimum}")
    file = f"products-{day}.db.gz"
    (out / file).write_bytes(data)
    manifest = {
        "format": FORMAT,
        "date": day,
        "file": file,
        "products": count,
        "bytes": len(data),
        "unpacked": size,
        "sha256": hashlib.sha256(data).hexdigest(),
        "source": "https://world.openfoodfacts.org",
        "license": "https://opendatacommons.org/licenses/odbl/1-0/",
    }
    (out / "products.json").write_text(json.dumps(manifest, indent=2) + "\n")
    return manifest


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("export", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--date", default=date.today().isoformat())
    parser.add_argument("--minimum", type=int, default=200_000)
    args = parser.parse_args()
    with gzip.open(args.export, "rt", encoding="utf-8", errors="replace", newline="\n") as stream:
        print(json.dumps(publish(read(stream), args.out, args.date, args.minimum), indent=2))


if __name__ == "__main__":
    main()
