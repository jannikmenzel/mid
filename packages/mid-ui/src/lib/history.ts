export type RouteParams = Record<string, string>;

interface Entry {
  route?: string;
  params?: RouteParams;
  depth?: number;
  overlay?: number;
}

const overlays: { token: number; close: () => void }[] = [];
let seq = 0;
let skip = 0;
const waiting: (() => void)[] = [];

const current = (): Entry => (window.history.state as Entry | null) ?? {};
const isDead = (entry: Entry) => entry.overlay !== undefined && !overlays.some((o) => o.token === entry.overlay);

function back() {
  skip++;
  window.history.back();
}

let home = "";

export function startHistory(start: string, onRoute: (route: string, params: RouteParams) => void) {
  home = start;
  if (!current().route) window.history.replaceState({ route: home, params: {}, depth: 0 }, "");
  const onPop = (e: PopStateEvent) => {
    if (skip > 0) {
      skip--;
      if (skip === 0) waiting.splice(0).forEach((run) => run());
      return;
    }
    const entry: Entry = e.state ?? {};
    const top = overlays.pop();
    if (top) top.close();
    else onRoute(entry.route ?? home, entry.params ?? {});
    if (isDead(entry)) back();
  };
  window.addEventListener("popstate", onPop);
  return () => window.removeEventListener("popstate", onPop);
}

export function navigateTo(route: string, params: RouteParams) {
  const entry = current();
  const depth = entry.depth ?? 0;
  if (route === home && depth > 0 && entry.overlay === undefined) return back();
  const next: Entry = { route, params, depth: route === home ? depth : 1 };
  if (depth === 0 && route !== home) window.history.pushState(next, "");
  else window.history.replaceState(next, "");
}

export function afterBack(run: () => void) {
  setTimeout(() => (skip > 0 ? waiting.push(run) : run()));
}

export function openOverlay(close: () => void): number {
  const token = ++seq;
  overlays.push({ token, close });
  const push = () => {
    if (overlays.some((o) => o.token === token)) window.history.pushState({ ...current(), overlay: token }, "");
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
