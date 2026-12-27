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
const link = (id, title) => `[${title}](midashi://page/${id})`;

for (const suffix of ["", "-wal", "-shm"]) if (existsSync(out + suffix)) rmSync(out + suffix);
mkdirSync(dirname(out), { recursive: true });
const db = new DatabaseSync(out);
for (const file of ["0.1.0", "0.1.0-spaces"]) db.exec(readFileSync(join(root, `src-tauri/migrations/${file}.sql`), "utf8"));
db.exec("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)");
db.exec("PRAGMA user_version = 2");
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
property("due", "Due", "date");
property("project", "Project", "relation", { target: "project" });
property("people", "People", "relation", { target: "person" });
property("email", "Email", "text");
property("author", "Author", "text");
property("shelf", "Shelf", "select", { choices: options(["next", "Up next", "neutral"], ["reading", "Reading", "violet"], ["read", "Read", "teal"]) });
property("pages", "Pages", "number");
property("finished", "Finished", "date");

type("task", "Task", "circle-check:pos", ["status", "due", "project"]);
type("project", "Project", "folder:info", ["status", "due", "people"], "[Task](midashi://database/project-tasks)\n");
type("person", "Person", "user:violet", ["email"]);
type("book", "Book", "book-open:neg", ["author", "shelf", "pages", "finished"], "## Quotes\n\n## What stays\n");

view("task/board", "task", "Board", "board", { group: "status" });
view("task/table", "task", "Table", "table", { sorts: [{ property: "due", descending: false }] });
view("task/calendar", "task", "Calendar", "calendar", { date: "due" });
view("project/table", "project", "All projects", "table");
view("person/list", "person", "All people", "list");
view("book/table", "book", "All books", "table");
view("book/shelves", "book", "Shelves", "board", { group: "shelf" });
view("book/gallery", "book", "Gallery", "gallery");
view("project-tasks/1", "task", "Tasks", "table", { filters: [{ property: "project", op: "is", value: ["this"] }], sorts: [{ property: "due", descending: false }], hidden: ["project"] }, "project-tasks");
view("project-tasks/2", "task", "Board", "board", { filters: [{ property: "project", op: "is", value: ["this"] }], group: "status", hidden: ["project"] }, "project-tasks");
view("start-tasks/1", "task", "Open", "table", { filters: [{ property: "status", op: "is_not", value: ["done"] }], sorts: [{ property: "due", descending: false }] }, "start-tasks");
view("start-tasks/2", "task", "Calendar", "calendar", { date: "due" }, "start-tasks");
view("start-books/1", "book", "Shelves", "board", { group: "shelf", hidden: ["pages", "finished"] }, "start-books");

let entries = 0;
const nav = (id, kind, target, { name = null, parent = null } = {}) => insert("nav", { id, space_id: "main", parent, kind, target, name, position: entries++, updated_at: SEEDED });
nav("n-start", "page", "start");
nav("n-task", "type", "task");
nav("n-calendar", "view", "task/calendar");
nav("n-projects", "group", null, { name: "Projects" });
nav("n-garden", "page", "garden", { parent: "n-projects" });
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
  ["boards", "Order larch boards", "todo", 3, "garden", "Six boards, 28 mm thick.\n"],
  ["fleece", "Buy fleece for the beds", "todo", 9, "garden", ""],
  ["huts", "Book the huts", "todo", 14, "trip", "The second one closes on Mondays.\n"],
  ["saw", "Pick up the saw", "doing", 1, "garden", ""],
  ["boots", "Break in the boots", "doing", 40, "trip", "Start with short walks.\n"],
  ["wall", "Measure the wall", "done", -4, "garden", "6.40 m in total.\n"],
  ["seeds", "Sort the seeds", "done", -2, "garden", ""],
].forEach(([id, title, status, due, project, text], i) => page(id, title, { type: "task", ago: 1 + (i % 4), text, values: { status, due: day(due), project: [project] } }));

[
  ["orchard", "The Quiet Orchard", "Lena Marsh", "reading", 312, null],
  ["tides", "Notes on Tides", "Ivo Brandt", "read", 208, -20],
  ["clockwork", "A Clockwork Winter", "Samira Cole", "read", 455, -48],
  ["maps", "Maps for Nobody", "Theo Lindqvist", "next", 266, null],
  ["salt", "Salt and Letters", "Nora Vance", "next", 190, null],
].forEach(([id, title, author, shelf, pages, finished], i) =>
  page(id, title, { type: "book", ago: 4 + i, text: "## Quotes\n\n## What stays\n", values: { author, shelf, pages, ...(finished && { finished: day(finished) }) } }),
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
