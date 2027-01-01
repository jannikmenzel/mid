export interface TabState {
  open: string[];
  active: number;
}

export const NO_TABS: TabState = { open: [], active: -1 };

export function readTabs(text: string): TabState {
  try {
    const { open, active } = JSON.parse(text) as TabState;
    if (Array.isArray(open) && open.every((path) => typeof path === "string") && Number.isInteger(active)) return { open, active: Math.min(active, open.length - 1) };
  } catch {
    return NO_TABS;
  }
  return NO_TABS;
}

export function showTab({ open, active }: TabState, path: string, apart = false): TabState {
  const at = open[active] === path ? active : open.indexOf(path);
  if (at >= 0 && !apart) return { open, active: at };
  if (apart || active < 0) {
    const next = [...open];
    next.splice(active + 1, 0, path);
    return { open: next, active: active + 1 };
  }
  return { open: open.map((old, i) => (i === active ? path : old)), active };
}

export function closeTab({ open, active }: TabState, at: number): TabState {
  const next = open.filter((_, i) => i !== at);
  return { open: next, active: Math.min(at < active ? active - 1 : active, next.length - 1) };
}

export const closeBelow = (tabs: TabState, path: string): TabState => tabs.open.reduceRight((now, open, at) => (open === path || open.startsWith(`${path}/`) ? closeTab(now, at) : now), tabs);

export const moveTabs = ({ open, active }: TabState, move: (path: string) => string): TabState => ({ open: open.map(move), active });

export const movedPath = (path: string, from: string, to: string) => (path === from ? to : path.startsWith(`${from}/`) ? to + path.slice(from.length) : path);
