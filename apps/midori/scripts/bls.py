import csv
import hashlib
import sys
import zipfile
from decimal import Decimal
from pathlib import Path
from xml.etree.ElementTree import iterparse

SHA256 = "524bbefe25b691f5cb3de7a9f3e27fa2967aebfeabf217d99414ba7806e78c60"
DATA = Path(__file__).resolve().parent.parent / "src-tauri" / "data"
NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
ZERO = {"TR", "<LOD", "<LOQ", "<LOD or <LOQ"}
UNKNOWN = {"", "-"}
UNITS = {"g": Decimal(1), "mg": Decimal("0.001"), "µg": Decimal("0.000001"), "kcal": Decimal(1), "kJ": Decimal(1)}


def column(reference):
    index = 0
    for char in reference:
        if not char.isalpha():
            break
        index = index * 26 + ord(char) - ord("A") + 1
    return index - 1


def shared_strings(book):
    with book.open("xl/sharedStrings.xml") as stream:
        for _, element in iterparse(stream):
            if element.tag == NS + "si":
                yield "".join(t.text or "" for t in element.iter(NS + "t"))
                element.clear()


def sheet_rows(path):
    with zipfile.ZipFile(path) as book:
        strings = list(shared_strings(book))
        with book.open("xl/worksheets/sheet1.xml") as stream:
            for _, element in iterparse(stream):
                if element.tag != NS + "row":
                    continue
                row = {}
                for cell in element.iter(NS + "c"):
                    kind = cell.get("t")
                    if kind == "inlineStr":
                        text = "".join(t.text or "" for t in cell.iter(NS + "t"))
                    else:
                        text = cell.findtext(NS + "v") or ""
                        if kind == "s" and text:
                            text = strings[int(text)]
                    row[column(cell.get("r"))] = text
                yield row
                element.clear()


def convert(raw, factor):
    text = raw.strip()
    if text in UNKNOWN:
        return ""
    if text in ZERO:
        return "0"
    value = Decimal(format(float(text), ".12g")) * factor
    return format(value.normalize(), "f") if value else "0"


def locate(header, nutrients):
    found = {}
    for index, title in header.items():
        if title.endswith("/100g]"):
            found[title.split()[0]] = (index, title.rsplit("[", 1)[1].split("/")[0])
    columns = []
    for nutrient in nutrients:
        index, unit = found[nutrient["code"]]
        factor = Decimal(nutrient["factor"])
        if UNITS[unit] / UNITS[nutrient["unit"]] != factor:
            sys.exit(f"{nutrient['key']}: factor does not convert {unit} to {nutrient['unit']}")
        columns.append((index, factor))
    return columns


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: bls.py <BLS_4_0_Daten_2025_DE.xlsx>")
    source = Path(sys.argv[1])
    if hashlib.sha256(source.read_bytes()).hexdigest() != SHA256:
        sys.exit("checksum mismatch: not the expected BLS 4.0 data file")
    with open(DATA / "nutrients.csv", encoding="utf-8", newline="") as stream:
        nutrients = list(csv.DictReader(stream, delimiter=";"))
    rows = sheet_rows(source)
    columns = locate(next(rows), nutrients)
    foods = []
    for row in rows:
        names = [row.get(i, "").strip() for i in range(3)]
        if not names[0]:
            continue
        if any("\n" in name or "\r" in name for name in names):
            sys.exit(f"{names[0]}: line break in a name")
        foods.append(names + [convert(row.get(i, ""), factor) for i, factor in columns])
    foods.sort(key=lambda food: food[0])
    with open(DATA / "foods.csv", "w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream, delimiter=";", lineterminator="\n")
        writer.writerow(["code", "name_de", "name_en"] + [n["key"] for n in nutrients])
        writer.writerows(foods)
    print(f"{len(foods)} foods, {len(nutrients)} nutrients")


if __name__ == "__main__":
    main()
