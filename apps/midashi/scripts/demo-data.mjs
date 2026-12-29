import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const out = process.argv[2];
if (!out) {
  console.error("usage: node scripts/demo-data.mjs <path/to/midashi.db> [today, YYYY-MM-DD]");
  process.exit(1);
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const local = new Date();
const TODAY = process.argv[3] ?? [local.getFullYear(), local.getMonth() + 1, local.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
if (!/^\d{4}-\d{2}-\d{2}$/.test(TODAY) || Number.isNaN(Date.parse(TODAY))) {
  console.error(`not a day: ${TODAY}`);
  process.exit(1);
}

const day = (n) => new Date(Date.parse(TODAY) + n * 86400000).toISOString().slice(0, 10);
const FENCE = "```";
const link = (id, title) => `[${title}](midashi://page/${id})`;

for (const suffix of ["", "-wal", "-shm"]) if (existsSync(out + suffix)) rmSync(out + suffix);
mkdirSync(dirname(out), { recursive: true });
const db = new DatabaseSync(out);
const migrations = ["0.1.0", "0.1.0-spaces", "0.1.0-unlisted", "0.1.0-full-width", "0.1.0-narrow"];
for (const file of migrations) db.exec(readFileSync(join(root, `src-tauri/migrations/${file}.sql`), "utf8"));
db.exec("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)");
db.exec(`PRAGMA user_version = ${migrations.length}`);
db.exec("BEGIN");

const insert = (table, row) => {
  const keys = Object.keys(row);
  db.prepare(`INSERT INTO ${table} (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`).run(...Object.values(row));
};

for (const [key, value] of [["language", "en"], ["check_updates", "0"], ["onboarded", "1"]]) insert("settings", { key, value });

const SEEDED = "2000-01-01T00:00:00.000Z";
let minute = 0;
const written = (ago) => `${day(-ago)}T0${8 - (minute % 3)}:${String(59 - (minute++ % 60)).padStart(2, "0")}:00.000Z`;

function page(id, title, { icon = null, type = null, ago = 1, text = "", values = {} } = {}) {
  const updated_at = written(ago);
  insert("pages", { id, title, icon, type_id: type, space_id: "main", created_at: `${day(-ago - 9)}T08:00:00.000Z`, trashed_at: null, updated_at });
  insert("bodies", { id, markdown: text, origin: "demo", updated_at });
  for (const [property_id, value] of Object.entries(values)) insert("page_values", { id: `${id}/${property_id}`, page_id: id, property_id, value: JSON.stringify(value), updated_at });
}

db.prepare("UPDATE spaces SET name = 'Home', icon = 'house:info', home = 'start', updated_at = ? WHERE id = 'main'").run(written(1));

const config = (rest = {}) => JSON.stringify({ filters: [], any: false, sorts: [], group: null, date: null, hidden: [], order: [], widths: {}, size: "medium", ...rest });
const options = (...list) => list.map(([id, name, color]) => ({ id, name, color }));

function property(id, name, kind, { choices = [], target = null } = {}) {
  db.prepare("DELETE FROM properties WHERE id = ?").run(id);
  insert("properties", { id, name, kind, options: JSON.stringify(choices), target, space_id: "main", updated_at: SEEDED });
}

let types = 0;
function type(id, name, icon, properties, template = "") {
  for (const [table, key] of [["types", "id"], ["type_properties", "type_id"], ["views", "type_id"]]) db.prepare(`DELETE FROM ${table} WHERE ${key} = ?`).run(id);
  insert("types", { id, name, icon, template, position: types++, space_id: "main", updated_at: SEEDED });
  properties.forEach((property_id, position) => insert("type_properties", { id: `${id}/${property_id}`, type_id: id, property_id, position, updated_at: SEEDED }));
}

let views = 0;
const view = (id, type_id, name, layout, rest, block_id = null) => insert("views", { id, type_id, block_id, name, layout, config: config(rest), position: views++, updated_at: SEEDED });

property("status", "Status", "select", { choices: options(["todo", "To do", "neutral"], ["doing", "In progress", "info"], ["done", "Done", "pos"]) });
property("begin", "Start", "date");
property("due", "Due", "date");
property("project", "Project", "relation", { target: "project" });
property("people", "People", "relation", { target: "person" });
property("email", "Email", "text");
property("author", "Author", "text");
property("shelf", "Shelf", "select", { choices: options(["next", "Up next", "neutral"], ["reading", "Reading", "violet"], ["read", "Read", "teal"]) });
property("pages", "Pages", "number");
property("rating", "Rating", "number");
property("finished", "Finished", "date");

type("task", "Task", "circle-check:pos", ["status", "begin", "due", "project"]);
type("project", "Project", "folder:info", ["status", "due", "people"], "[Task](midashi://database/project-tasks)\n");
type("person", "Person", "user:violet", ["email"]);
type("book", "Book", "book-open:neg", ["author", "shelf", "pages", "rating", "finished"], "## Quotes\n\n## What stays\n");

view("task/board", "task", "Board", "board", { group: "status", hidden: ["begin"], sorts: [{ property: "due", descending: false }], size: "large" });
view("task/table", "task", "Table", "table", { sorts: [{ property: "due", descending: false }] });
view("task/calendar", "task", "Calendar", "calendar", { date: "due" });
view("task/timeline", "task", "Timeline", "timeline", { date: "begin", end: "due", group: "status", sorts: [{ property: "begin", descending: false }] });
view("project/table", "project", "All projects", "table");
view("person/list", "person", "All people", "list");
view("book/table", "book", "All books", "table", { sorts: [{ property: "shelf", descending: false }, { property: "finished", descending: true }], widths: { title: 280, author: 190 }, totals: { title: "COUNT([title])", pages: "SUM([pages])", rating: "AVG([rating])" } });
view("book/shelves", "book", "Shelves", "board", { group: "shelf" });
view("book/chart", "book", "Pages read", "chart", { group: "finished", chart: "bar", measure: "SUM([pages])", filters: [{ property: "shelf", op: "is", value: ["read"] }] });
view("book/gallery", "book", "Gallery", "gallery");
view("project-tasks/1", "task", "Tasks", "table", { filters: [{ property: "project", op: "is", value: ["this"] }], sorts: [{ property: "due", descending: false }], hidden: ["project", "begin"] }, "project-tasks");
view("project-tasks/2", "task", "Board", "board", { filters: [{ property: "project", op: "is", value: ["this"] }], group: "status", hidden: ["project", "begin"] }, "project-tasks");
view("start-tasks/1", "task", "Open", "table", { filters: [{ property: "status", op: "is_not", value: ["done"] }], sorts: [{ property: "due", descending: false }], hidden: ["begin"] }, "start-tasks");
view("start-tasks/2", "task", "Calendar", "calendar", { date: "due" }, "start-tasks");
view("start-books/1", "book", "Shelves", "board", { group: "shelf", hidden: ["pages", "rating", "finished"], size: "auto" }, "start-books");

let entries = 0;
const nav = (id, kind, target, { name = null, parent = null } = {}) => insert("nav", { id, space_id: "main", parent, kind, target, name, position: entries++, updated_at: SEEDED });
nav("n-start", "page", "start");
nav("n-task", "type", "task");
nav("n-calendar", "view", "task/calendar");
nav("n-projects", "group", null, { name: "Projects" });
nav("n-garden", "page", "garden", { parent: "n-projects" });
nav("n-barrel", "page", "barrel", { parent: "n-projects" });
nav("n-trip", "page", "trip", { parent: "n-projects" });
nav("n-home", "group", null, { name: "At home" });
nav("n-book", "type", "book", { parent: "n-home" });
nav("n-bread", "page", "bread", { parent: "n-home" });
nav("n-person", "type", "person", { parent: "n-home" });

insert("spaces", { id: "club", name: "Garden club", icon: "sprout:pos", home: null, position: 1, updated_at: SEEDED });

page("mira", "Mira Holt", { type: "person", ago: 12, text: "Runs the seed swap in the community garden.\n", values: { email: "mira@example.org" } });
page("jonas", "Jonas Reed", { type: "person", ago: 15, text: "Neighbour with the circular saw.\n", values: { email: "jonas@example.org" } });

page("garden", "Raised beds", {
  icon: "sprout:pos",
  type: "project",
  ago: 0,
  values: { status: "doing", due: day(38), people: ["mira", "jonas"] },
  text: `Three beds along the south wall, filled before the last frost. The planting order is in the ${link("planting", "Planting plan")}.

[Task](midashi://database/project-tasks)

## Next steps

- [x] Measure the wall
- [x] Ask ${link("jonas", "Jonas")} about the saw
- [ ] Order larch boards
- [ ] Line the beds with fleece

> [!tip]
> Leave 60 cm between the beds, so the wheelbarrow fits through.

| Bed | Size | Soil |
| --- | --- | --- |
| Left | 200 × 80 cm | 640 l |
| Middle | 200 × 80 cm | 640 l |
| Right | 120 × 80 cm | 380 l |

<details>
<summary>Why larch</summary>

It lasts about ten years outside without any treatment.

</details>
`,
});
page("planting", "Planting plan", {
  icon: "calendar-days",
  ago: 1,
  text: `Part of ${link("garden", "Raised beds")}. Seeds come from the swap with ${link("mira", "Mira")}.

## Left bed

1. Radishes and spinach in March
2. Tomatoes with basil from mid May

## Middle bed

1. Peas along the trellis
2. Beans once the peas are done
`,
});
page("barrel", "Rain barrel", {
  icon: "droplets:info",
  ago: 1,
  text: String.raw`How big does the barrel for the ${link("garden", "Raised beds")} have to be? The shed roof has 12 m², and a dry spell rarely lasts longer than ten days.

<!-- columns: 50 50 -->

## What comes in

A good shower brings 15 mm. About a fifth is lost on the way.

$$
V = A \cdot h \cdot \eta = 12 \cdot 15 \cdot 0.8 = 144\ \text{l}
$$

<!-- column -->

## What goes out

All three beds need 5 l per m² every other day.

$$
W = \frac{10}{2} \cdot 4.2 \cdot 5 = 105\ \text{l}
$$

<!-- /columns -->

## How it runs

${FENCE}mermaid
flowchart LR
  roof[Shed roof] --> filter[Leaf filter] --> barrel[Barrel, 200 l]
  barrel --> beds[Raised beds]
  barrel -->|full| drain[Drain]
${FENCE}

> [!tip]
> One shower fills more than a dry spell uses, so 200 l are enough.
`,
});
page("trip", "Week in the Harz", {
  icon: "footprints:warn",
  type: "project",
  ago: 2,
  values: { status: "todo", due: day(74), people: ["mira"] },
  text: "Five days on foot, with a hut every evening.\n\n- [ ] Book the huts\n- [ ] Break in the new boots\n",
});
page("bread", "Rye bread", {
  icon: "chef-hat",
  ago: 3,
  text: "For one loaf of about 900 g.\n\n- 400 g rye flour\n- 100 g sourdough\n- 320 ml water\n- 10 g salt\n\nMix, rest for three hours, then bake for 55 minutes at 230 °C.\n",
});

[
  ["boards", "Order larch boards", "todo", 1, 3, "garden", "Six boards, 28 mm thick.\n"],
  ["fleece", "Buy fleece for the beds", "todo", 4, 9, "garden", ""],
  ["huts", "Book the huts", "todo", 6, 14, "trip", "The second one closes on Mondays.\n"],
  ["build", "Build the frames", "todo", 10, 20, "garden", "The left bed first.\n"],
  ["soil", "Order the soil", "todo", 21, 27, "garden", "1660 l for all three beds.\n"],
  ["route", "Plan the route", "doing", -3, 6, "trip", ""],
  ["saw", "Pick up the saw", "doing", -1, 1, "garden", ""],
  ["boots", "Break in the boots", "doing", -6, 24, "trip", "Start with short walks.\n"],
  ["wall", "Measure the wall", "done", -7, -4, "garden", "6.40 m in total.\n"],
  ["seeds", "Sort the seeds", "done", -5, -2, "garden", ""],
  ["dates", "Agree on a week", "done", -12, -8, "trip", ""],
].forEach(([id, title, status, begin, due, project, text], i) => page(id, title, { type: "task", ago: 1 + (i % 4), text, values: { status, begin: day(begin), due: day(due), project: [project] } }));

[
  ["orchard", "The Quiet Orchard", "Lena Marsh", "reading", 312, null, null],
  ["ferry", "Last Ferry North", "Aino Vesala", "reading", 384, null, null],
  ["tides", "Notes on Tides", "Ivo Brandt", "read", 208, 4, -20],
  ["clockwork", "A Clockwork Winter", "Samira Cole", "read", 455, 5, -48],
  ["lantern", "The Lantern Keeper", "Paul Averin", "read", 298, 3, -71],
  ["moss", "Moss and Stone", "Greta Lindholm", "read", 176, 4, -86],
  ["harbour", "Harbour Lights", "Ivo Brandt", "read", 341, 5, -112],
  ["glass", "The Glass Orchard", "Nora Vance", "read", 402, 4, -139],
  ["paper", "Paper Boats", "Lena Marsh", "read", 224, 3, -170],
  ["maps", "Maps for Nobody", "Theo Lindqvist", "next", 266, null, null],
  ["salt", "Salt and Letters", "Nora Vance", "next", 190, null, null],
  ["birch", "Under the Birches", "Emil Sand", "next", 328, null, null],
].forEach(([id, title, author, shelf, pages, rating, finished], i) =>
  page(id, title, { type: "book", ago: 4 + i, text: "## Quotes\n\n## What stays\n", values: { author, shelf, pages, ...(rating && { rating, finished: day(finished) }) } }),
);

page("start", "Home", {
  icon: "house:info",
  ago: 0,
  text: `The beds come first, then the ${link("trip", "Harz")}. ${link("mira", "Mira")} has the seeds.

[Task](midashi://database/start-tasks)

[Book](midashi://database/start-books)

> [!tip]
> Slow is smooth, and smooth gets the boards straight.
`,
});

db.exec("COMMIT");
db.close();
console.log(out);
