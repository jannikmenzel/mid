# Data

## Source

Bundeslebensmittelschluessel (BLS), version 4.0, published by the Max Rubner-Institut.

- Licence: CC BY 4.0, https://creativecommons.org/licenses/by/4.0/
- DOI: 10.25826/Data20251217-134202-0
- Attribution: Max Rubner-Institut (2025): Bundeslebensmittelschlüssel (BLS), Version 4.0. Karlsruhe. CC BY 4.0. Changed for Midori.

## Files

All are CSV with `;` as separator and a header row, built into the app at compile time.

- `foods.csv`: 7140 foods with values per 100 g, one column per nutrient. Generated, do not edit.
- `nutrients.csv`: key, group, BLS code, unit, factor from the BLS unit, reference value and names. The reference values are from Regulation (EU) No 1169/2011, Annex XIII. Fibre (25 g) is the adequate intake for adults from the [EFSA opinion on carbohydrates and fibre, 2010](https://www.efsa.europa.eu/en/press/news/nda100326). Omega-3 (2.25 g, the sum of 2 g ALA and 250 mg EPA and DHA) and omega-6 (10 g linoleic acid) follow the [EFSA labelling reference values, 2009](https://www.efsa.europa.eu/en/efsajournal/pub/1176).
- `aliases.csv`: everyday words and the food codes the search lists first, written in lower case without umlauts, checked by `cargo test`.
- `portions.csv`: one usual portion per food, weight in mg and names in German and English. Rounded guide values of Midori, not from the BLS. Generated, do not edit.
- `diets.csv`: the strictest diet each food fits, `vegan`, `vegetarian`, `pescetarian` or `omnivore`. Derived from code, name and cholesterol, not from the BLS. Cheese counts as vegetarian, sauces and soups on a meat stock do not. Generated, do not edit.
- `suggestions.csv`: everyday foods that Midori suggests for a nutrient, picked by hand. No offal, no raw meat, nothing exotic. The name is only there to read the file, `cargo test` checks both columns.

## Reference values

Where neither the EU nor EFSA has a value, `nutrients.csv` holds a guide value for orientation, based on 2000 kcal where it depends on energy:

- Polyunsaturated fat, 16 g: 7 % of the energy, the lower end in the [DGE guideline on fat, 2015](https://www.dge.de/fileadmin/dok/wissenschaft/leitlinien/fette/12-Zusammenfassung-DGE-Leitlinie-Fett-2015.pdf).
- Monounsaturated fat, 34 g: own calculation, what is left of 70 g fat after 20 g saturated and 16 g polyunsaturated fat.
- Cholesterol, at most 300 mg: D-A-CH guide value, quoted by [gesundheit.gv.at](https://www.gesundheit.gv.at/leben/ernaehrung/info/fette.html).
- Alcohol, at most 3.9 g: a seventh of the 27 g per week the [DGE calls low risk, 2024](https://www.dge.de/wissenschaft/stellungnahmen-und-positionspapiere/positionen/alcohol/). The DGE advises to drink none.
- Water in food, 875 g: older D-A-CH guide value for water from solid food.

## Changes to the source

- Only the nutrients in `nutrients.csv` are kept. Data origin, references and notes are dropped.
- Vitamin B6, copper, manganese and fluoride are converted from µg to mg.
- Traces (`TR`) and values below the limit of detection or quantification are 0. The BLS describes traces as more than zero but of unknown amount.
- Missing values stay empty, which means unknown, not zero.
- Vitamin A is retinol equivalents (`VITA`), niacin is niacin equivalents (`NIAEQ`), folate is folate equivalents (`FOL`), vitamin E is alpha-tocopherol (`VITE`).
- Foods are sorted by code.
- Selenium is not part of the BLS data, so Midori does not show it.

## Regenerate

Download the BLS 4.0 release, then run from the repo root:

```sh
python3 -I apps/midori/scripts/bls.py <path>/BLS_4_0_Daten_2025_DE.xlsx
```

The script checks the SHA-256 of the file. After changing `nutrients.csv`, run it again.

The portions come from the rules in `portions.py`. Change them there, then run:

```sh
python3 -I apps/midori/scripts/portions.py
```

The diets come from the rules in `diets.py`. Change them there, then run:

```sh
python3 -I apps/midori/scripts/diets.py
python3 apps/midori/scripts/diets_test.py
```
