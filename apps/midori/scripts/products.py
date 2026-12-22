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
    salt REAL
);
"""
REQUIRED = [("fat", "fat_100g"), ("carbs", "carbohydrates_100g"), ("protein", "proteins_100g")]
OPTIONAL = [("saturated_fat", "saturated-fat_100g"), ("sugar", "sugars_100g"), ("fibre", "fiber_100g"), ("salt", "salt_100g")]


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
    return {"code": code, "name": name, "brand": brand, "portion_mg": portion(row), "energy_kcal": kcal, **values}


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
