import { useSyncExternalStore } from "react";
import type { LucideIcon } from "lucide-react";

export interface IconEntry {
  name: string;
  words: string;
  Icon: LucideIcon;
}

const WORDS: Record<string, string> = {
  "file-text": "seite dokument text notiz",
  "notebook-pen": "notizbuch heft notiz schreiben",
  "book-open": "buch lesen kurs",
  book: "buch",
  library: "bibliothek bücher",
  "graduation-cap": "uni universität studium abschluss",
  school: "schule uni gebäude",
  "file-pen": "prüfung klausur test schreiben",
  pencil: "stift schreiben",
  "pen-tool": "feder zeichnen",
  highlighter: "textmarker markieren",
  calculator: "rechner mathe",
  sigma: "summe mathe",
  pi: "mathe",
  "square-function": "funktion mathe",
  binary: "informatik binär code",
  code: "programmieren informatik",
  terminal: "programmieren konsole",
  cpu: "prozessor rechner technik",
  database: "datenbank tabelle",
  network: "netzwerk graph",
  "circuit-board": "platine elektronik",
  "flask-conical": "chemie labor forschung",
  atom: "physik wissenschaft",
  dna: "biologie",
  microscope: "mikroskop forschung",
  telescope: "teleskop astronomie",
  brain: "gehirn denken lernen",
  lightbulb: "idee glühbirne",
  "circle-check": "aufgabe erledigt haken",
  "list-todo": "aufgaben liste todo",
  "square-check": "aufgabe haken",
  target: "ziel",
  flag: "flagge ziel",
  milestone: "meilenstein",
  "calendar-days": "kalender termin",
  "calendar-clock": "termin wochenplan stundenplan",
  clock: "uhr zeit",
  timer: "zeit stoppuhr",
  hourglass: "sanduhr frist",
  bell: "glocke erinnerung",
  folder: "ordner projekt",
  archive: "archiv",
  inbox: "eingang posteingang",
  tag: "etikett schlagwort",
  bookmark: "lesezeichen",
  pin: "nadel anheften",
  star: "stern favorit",
  heart: "herz",
  user: "person mensch",
  users: "personen gruppe team",
  contact: "kontakt",
  building: "gebäude firma",
  briefcase: "arbeit beruf koffer",
  house: "haus zuhause start",
  bed: "bett schlafen",
  sofa: "möbel wohnen",
  sprout: "pflanze garten",
  "tree-pine": "baum wald natur",
  flower: "blume garten",
  leaf: "blatt natur",
  sun: "sonne tag",
  moon: "mond nacht",
  cloud: "wolke wetter",
  mountain: "berg wandern",
  waves: "wasser meer",
  "map-pin": "ort karte",
  map: "karte",
  globe: "welt web internet",
  plane: "flugzeug reise",
  "train-front": "zug bahn",
  car: "auto",
  bike: "fahrrad",
  luggage: "koffer reise",
  "chef-hat": "kochen rezept",
  utensils: "essen besteck",
  coffee: "kaffee",
  apple: "apfel obst",
  "shopping-cart": "einkauf wagen",
  gift: "geschenk",
  wallet: "geld",
  "piggy-bank": "sparen geld",
  receipt: "rechnung beleg",
  "chart-line": "diagramm statistik",
  music: "musik",
  film: "film",
  tv: "serie fernsehen",
  gamepad: "spiel",
  camera: "foto kamera",
  image: "bild",
  palette: "farbe kunst design",
  dumbbell: "sport training",
  footprints: "laufen schritte",
  stethoscope: "arzt gesundheit",
  pill: "medizin tablette",
  key: "schlüssel",
  lock: "schloss privat",
  shield: "schutz sicherheit",
  wrench: "werkzeug",
  hammer: "werkzeug bauen",
  package: "paket",
  rocket: "rakete start",
  trophy: "pokal erfolg",
  flame: "feuer",
  zap: "blitz energie",
  sparkles: "glitzer neu",
  mail: "brief e-mail",
  "message-circle": "nachricht chat",
  phone: "telefon",
  link: "verknüpfung",
  paperclip: "anhang datei",
  puzzle: "rätsel teil",
  layers: "ebenen",
  box: "kiste",
  compass: "kompass",
  dog: "hund tier",
  cat: "katze tier",
  bird: "vogel tier",
  fish: "fisch tier",
};

let entries: IconEntry[] = [];
let byKey = new Map<string, LucideIcon>();
const listeners = new Set<() => void>();
let loading: Promise<void> | null = null;

const keyOf = (name: string) => name.replace(/-/g, "").toLowerCase();
const nameOf = (component: string) =>
  component
    .replace(/([a-z])([A-Z0-9])/g, "$1-$2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1-$2")
    .toLowerCase();

export function loadIcons(): Promise<void> {
  loading ??= import("lucide-react/dist/esm/icons/index.js").then((all) => {
    const found = Object.entries(all as Record<string, LucideIcon>).map(([component, Icon]) => ({ name: nameOf(component), Icon }));
    byKey = new Map(found.map(({ name, Icon }) => [keyOf(name), Icon]));
    const first = Object.keys(WORDS).flatMap((name) => found.find((icon) => icon.name === name) ?? []);
    const rest = found.filter(({ name }) => !(name in WORDS));
    entries = [...first, ...rest].map(({ name, Icon }) => ({ name, Icon, words: `${name.replace(/-/g, " ")} ${WORDS[name] ?? ""}` }));
    listeners.forEach((run) => run());
  });
  return loading;
}

const subscribe = (run: () => void) => {
  listeners.add(run);
  return () => void listeners.delete(run);
};

export const useIcons = () => useSyncExternalStore(subscribe, () => entries);

export function splitIcon(icon: string | null | undefined): { name: string; tone: string } {
  const [name = "", tone = "neutral"] = (icon ?? "").split(":");
  return { name, tone };
}

export function useIcon(name: string): LucideIcon | null {
  return useSyncExternalStore(subscribe, () => byKey.get(keyOf(name)) ?? null);
}

export function findIcons(all: IconEntry[], query: string): IconEntry[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return words.length ? all.filter((icon) => words.every((word) => icon.words.includes(word))) : all;
}
