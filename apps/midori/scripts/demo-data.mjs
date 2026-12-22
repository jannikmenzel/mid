import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const out = process.argv[2];
if (!out) {
  console.error("usage: node scripts/demo-data.mjs <path/to/midori.db> [last day, YYYY-MM-DD]");
  process.exit(1);
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const local = new Date();
const TODAY = process.argv[3] ?? [local.getFullYear(), local.getMonth() + 1, local.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
if (!/^\d{4}-\d{2}-\d{2}$/.test(TODAY) || Number.isNaN(Date.parse(TODAY))) {
  console.error(`not a day: ${TODAY}`);
  process.exit(1);
}
const DAYS = 120;

let seed = 20261222;
const rand = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const between = (lo, hi) => Math.round(lo + rand() * (hi - lo));
const pick = (list) => list[Math.floor(rand() * list.length)];
const addDays = (date, n) => new Date(Date.parse(date) + n * 86400000).toISOString().slice(0, 10);
const stamp = (date) => `${date}T00:00:00.000Z`;

const [head, ...lines] = readFileSync(join(root, "src-tauri/data/foods.csv"), "utf8").trimEnd().split("\n").map((line) => line.split(";"));
const catalog = new Map(lines.map((line) => [line[0], line]));
const bls = (code) => {
  const line = catalog.get(code);
  if (!line) throw new Error(`unknown food ${code}`);
  const nutrients = Object.fromEntries(head.slice(3).flatMap((key, i) => (key && line[i + 3] ? [[key, Number(line[i + 3])]] : [])));
  return { food_ref: `bls:${code}`, name: line[2], nutrients };
};

for (const suffix of ["", "-wal", "-shm"]) if (existsSync(out + suffix)) rmSync(out + suffix);
mkdirSync(dirname(out), { recursive: true });
const db = new DatabaseSync(out);
for (const name of ["0.1.0", "0.1.0-sleep", "0.2.0"]) db.exec(readFileSync(join(root, `src-tauri/migrations/${name}.sql`), "utf8"));
db.exec("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)");
db.exec("PRAGMA user_version = 3");
db.exec("BEGIN");

const insert = (table, row) => {
  const keys = Object.keys(row);
  db.prepare(`INSERT INTO ${table} (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`).run(...Object.values(row));
};

for (const [key, value] of [["language", "en"], ["check_updates", "0"], ["onboarded", "1"]]) insert("settings", { key, value });

const first = addDays(TODAY, 1 - DAYS);

insert("profile", {
  id: "profile",
  sex: "female",
  birth_date: "1994-05-17",
  height_mm: 1720,
  activity_factor_percent: 160,
  adjust_kcal: -200,
  protein_g: 110,
  carbs_g: 240,
  fat_g: 75,
  water_ml: 2000,
  steps: 8000,
  updated_at: stamp(first),
});

const granola = {
  food_ref: "own:granola",
  name: "Crunchy granola",
  nutrients: { energy_kcal: 452, energy_kj: 452 * 4.184, protein: 11.5, carbs: 58, sugar: 14, fibre: 8.2, fat: 17.8, saturated_fat: 2.4, salt: 0.1 },
};
insert("foods", { id: "granola", name: granola.name, brand: "Kornhof", barcode: "4006381333931", portion_name: "Bowl", portion_mg: 60_000, nutrients: JSON.stringify({ ...granola.nutrients, energy_kj: undefined }), updated_at: stamp(first) });

const recipe = (id, name, servings, parts) => {
  const ingredients = parts.map(([code, grams]) => ({ ...bls(code), amount_mg: grams * 1000 }));
  const weight = ingredients.reduce((sum, i) => sum + i.amount_mg, 0);
  insert("recipes", { id, name, servings, ingredients: JSON.stringify(ingredients), updated_at: stamp(first) });
  const keys = Object.keys(ingredients[0].nutrients).filter((key) => ingredients.every((i) => key in i.nutrients));
  const nutrients = Object.fromEntries(keys.map((key) => [key, ingredients.reduce((sum, i) => sum + i.nutrients[key] * i.amount_mg, 0) / weight]));
  return { food: { food_ref: `recipe:${id}`, name, nutrients }, grams: Math.round(weight / servings / 1000) };
};
const curry = recipe("curry", "Lentil curry", 4, [["H730032", 600], ["C352032", 700], ["G560900", 400], ["G480100", 120], ["G620100", 200], ["Q180000", 30]]);
const pasta = recipe("pasta", "Pasta with tomato sauce", 3, [["E401032", 750], ["G560900", 400], ["G480100", 80], ["Q120000", 25], ["M402600", 60]]);

for (const id of ["bls:C133000", "bls:F503100", "bls:M710100", "recipe:curry"]) insert("favourites", { id, updated_at: stamp(first) });

const oats = [[bls("C133000"), 60], [bls("M111200"), 200], [bls("F304100"), 80]];
const breakfasts = [oats, [[granola, 60], [bls("M710100"), 200], [bls("F503100"), 120]], [[bls("B101000"), 100], [bls("M402400"), 40], [bls("E111132"), 60]]];
const warm = [
  [[curry.food, curry.grams]],
  [[pasta.food, pasta.grams]],
  [[bls("V416182"), 160], [bls("C359032"), 220], [bls("G620152"), 150]],
  [[bls("T207182"), 170], [bls("K110132"), 300], [bls("G561100"), 120]],
];
const evenings = [[[bls("B101000"), 120], [bls("H960000"), 60], [bls("G561100"), 100]], [[bls("B101000"), 100], [bls("M713200"), 150], [bls("G620100"), 100]]];
const snacks = [[[bls("F110100"), 150]], [[bls("F503100"), 120]], [[bls("H120100"), 25]], [[bls("M710100"), 150], [bls("F304100"), 60]]];

let entry = 0;
const eat = (date, meal, parts, exact) => {
  for (const [food, grams] of parts) {
    const amount = exact ? grams : Math.round((grams * between(85, 120)) / 500) * 5;
    insert("diary", { id: `d${++entry}`, date, meal, food_ref: food.food_ref, name: food.name, amount_mg: amount * 1000, nutrients: JSON.stringify(food.nutrients), updated_at: stamp(date) });
  }
};

let water = 0;
const drink = (date, amounts) => {
  for (const ml of amounts) insert("water", { id: `w${String(++water).padStart(5, "0")}`, date, ml, updated_at: `${date}T00:00:00.${String(water % 1000).padStart(3, "0")}Z` });
};

let session = 0;
const train = (date, start_time, minutes, kind, active_kcal, source, note = null) =>
  insert("workouts", { id: source === "health_connect" ? `hc:demo-${++session}` : `demo-${++session}`, date, start_time, minutes, kind, active_kcal, source, note, updated_at: stamp(date) });

const clock = (minutes) => [Math.floor(minutes / 60) % 24, minutes % 60].map((n) => String(n).padStart(2, "0")).join(":");
let sleeps = 0;
const rest = (date, start, minutes, phases) =>
  insert("sleep", {
    id: phases ? `hc:sleep-${++sleeps}` : `sleep-${++sleeps}`,
    date,
    start_time: clock(start),
    end_time: clock(start + minutes),
    minutes,
    ...phases,
    source: phases ? "health_connect" : "manual",
    updated_at: stamp(date),
  });
const night = (date, start, minutes) => {
  const [deep_minutes, rem_minutes, awake_minutes] = [0.18, 0.22, 0.05].map((share) => Math.round((minutes * share * between(85, 115)) / 100));
  rest(date, start, minutes, { deep_minutes, light_minutes: minutes - deep_minutes - rem_minutes - awake_minutes, rem_minutes, awake_minutes });
};

for (let i = 0; i < DAYS; i++) {
  const date = addDays(first, i);
  const weekday = new Date(date).getUTCDay();
  const today = date === TODAY;

  if (today) {
    eat(date, "breakfast", oats, true);
    eat(date, "lunch", warm[0], true);
    eat(date, "snack", snacks[0], true);
    drink(date, [300, 500, 300, 200]);
    train(date, "07:10", 42, "running", 318, "health_connect");
    train(date, "12:35", 18, "walking", 64, "health_connect");
  } else {
    if (rand() > 0.06) {
      eat(date, "breakfast", pick(breakfasts));
      eat(date, "lunch", pick(warm));
      eat(date, "dinner", rand() > 0.35 ? pick(evenings) : pick(warm));
      eat(date, "snack", pick(snacks));
    }
    drink(date, Array.from({ length: between(4, 8) }, () => pick([200, 300, 300, 500])));
    if (weekday === 2 || weekday === 6) train(date, weekday === 2 ? "18:15" : "09:30", between(32, 58), "running", between(260, 450), "health_connect");
    if (weekday === 4) train(date, "19:00", between(45, 60), "strength", between(180, 260), "manual", pick(["Upper body", "Legs", null]));
    if (weekday === 0 && rand() > 0.4) train(date, "11:00", between(70, 150), "cycling", between(420, 780), "health_connect");
  }

  insert("activity_days", {
    id: `${date}:health_connect`,
    date,
    source: "health_connect",
    steps: today ? 6480 : between(3800, 9200) + (weekday === 2 || weekday === 6 ? between(3000, 5200) : 0),
    active_kcal: today ? 412 : between(180, 620),
    updated_at: stamp(date),
  });

  if (today) night(date, 1382, 458);
  else if (i % 17 !== 5) {
    const free = weekday === 0 || weekday === 6;
    night(date, between(1350, 1420) + (free ? 45 : 0), between(385, 465) + (free ? 50 : 0));
    if (weekday === 0 && i % 2) rest(date, between(800, 860), between(20, 45));
  }

  if (i % 3 === 0 || today || i === DAYS - 2) {
    const full = i % 30 === 0 || i === DAYS - 2;
    const done = i / DAYS;
    insert("measurements", {
      id: `m${i}`,
      date,
      time: "06:50",
      weight_g: Math.round((71_800 - done * 4_200 + between(-450, 450)) / 100) * 100,
      body_fat_permille: full ? Math.round(284 - done * 24) : null,
      muscle_g: full ? 48_200 + Math.round(done * 6) * 100 : null,
      waist_mm: full ? Math.round(812 - done * 38) : null,
      hip_mm: full ? Math.round(1004 - done * 22) : null,
      updated_at: stamp(date),
    });
  }
}

db.exec("COMMIT");
db.close();
console.log(`demo database written to ${out}`);
