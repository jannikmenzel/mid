export type RouteParams = Record<string, string>;

interface Entry {
  route?: string;
  params?: RouteParams;
  depth?: number;
  steps?: number;
  overlay?: number;
  kept?: Record<string, string>;
}

const overlays: { token: number; close: () => void }[] = [];
let seq = Date.now();
let skip = 0;
const waiting: (() => void)[] = [];
let furthest = 0;
const watchers = new Set<() => void>();

const current = (): Entry => (window.history.state as Entry | null) ?? {};
const isDead = (entry: Entry) => entry.overlay !== undefined && !overlays.some((o) => o.token === entry.overlay);

const position = () => {
  const { steps, depth = 0, overlay } = current();
  return (steps ?? depth) - (overlay === undefined ? 0 : 1);
};
const moved = () => watchers.forEach((run) => run());

function pushEntry(entry: Entry) {
  window.history.pushState(entry, "");
  furthest = position();
  moved();
}

export function watchHistory(run: () => void) {
  watchers.add(run);
  return () => void watchers.delete(run);
}

export const stepsBack = () => Math.max(0, position());
export const stepsForward = () => Math.max(0, furthest - position());

export function stepHistory(by: 1 | -1) {
  if (skip === 0 && !overlays.length && (by < 0 ? stepsBack() : stepsForward()) > 0) window.history.go(by);
}

function back(steps = 1) {
  skip++;
  window.history.go(-steps);
}

let home = "";

export function startHistory(start: string, onRoute: (route: string, params: RouteParams) => void) {
  home = start;
  const { depth = 0, steps } = current();
  window.history.replaceState({ route: home, params: {}, depth, steps }, "");
  furthest = position();
  moved();
  const onPop = (e: PopStateEvent) => {
    if (skip > 0) {
      skip--;
      if (skip === 0) waiting.splice(0).forEach((run) => run());
      return moved();
    }
    const entry: Entry = e.state ?? {};
    const top = overlays.pop();
    if (top) top.close();
    else onRoute(entry.route ?? home, entry.params ?? {});
    if (isDead(entry)) back();
    moved();
  };
  window.addEventListener("popstate", onPop);
  return () => window.removeEventListener("popstate", onPop);
}

const same = (a: RouteParams = {}, b: RouteParams) => Object.keys(a).length === Object.keys(b).length && Object.keys(b).every((key) => a[key] === b[key]);

export function navigateTo(route: string, params: RouteParams, deep = false): void {
  if (skip > 0) return void waiting.push(() => navigateTo(route, params, deep));
  const entry = current();
  if (deep && entry.route === route && same(entry.params, params)) return;
  const depth = entry.depth ?? 0;
  const start = route === home && !(deep && Object.keys(params).length);
  if (start && depth > 0 && entry.overlay === undefined) return back(entry.steps);
  const push = !start && (depth === 0 || deep);
  const next: Entry = { route, params, depth: push ? depth + 1 : depth, steps: (entry.steps ?? depth) + (push ? 1 : 0) };
  if (push) pushEntry(next);
  else window.history.replaceState(next, "");
}

export const keptInEntry = (key: string): string | null => (skip > 0 ? null : (current().kept?.[key] ?? null));

export function keepInEntry(key: string, value: string): void {
  if (skip > 0) return void waiting.push(() => keepInEntry(key, value));
  const entry = current();
  window.history.replaceState({ ...entry, kept: { ...entry.kept, [key]: value } }, "");
}

export function afterBack(run: () => void) {
  setTimeout(() => (skip > 0 ? waiting.push(run) : run()));
}

export function openOverlay(close: () => void): number {
  const token = ++seq;
  overlays.push({ token, close });
  const push = () => {
    if (overlays.some((o) => o.token === token)) pushEntry({ ...current(), steps: (current().steps ?? current().depth ?? 0) + 1, overlay: token });
  };
  if (skip > 0) waiting.push(push);
  else push();
  return token;
}

export function closeOverlay(token: number) {
  const i = overlays.findIndex((o) => o.token === token);
  if (i < 0) return;
  overlays.splice(i, 1);
  if (isDead(current())) back();
}
