import type { NavEntry } from "./api";

export type Place = "before" | "after" | "inside";
export interface Spot {
  id: string;
  parent: string | null;
}

export function moved<T>(list: T[], item: T, target: T, place: "before" | "after"): T[] {
  if (item === target) return list;
  const rest = list.filter((other) => other !== item);
  const at = rest.indexOf(target);
  if (at < 0) return list;
  return [...rest.slice(0, at + (place === "after" ? 1 : 0)), item, ...rest.slice(at + (place === "after" ? 1 : 0))];
}

export const childrenOf = (items: NavEntry[], parent: string | null) => items.filter((item) => item.parent === parent);

const flat = (items: NavEntry[]): NavEntry[] => childrenOf(items, null).flatMap((item) => [item, ...childrenOf(items, item.id)]);

export function moveNav(items: NavEntry[], id: string, target: string, place: Place): Spot[] | null {
  const item = items.find((entry) => entry.id === id);
  const goal = items.find((entry) => entry.id === target);
  if (!item || !goal || item === goal || goal.parent === item.id) return null;
  const parent = place === "inside" ? goal.id : goal.parent;
  if (item.kind === "group" && parent) return null;
  if (place === "inside" && goal.kind !== "group") return null;
  const others = flat(items).filter((entry) => entry !== item);
  const own = { ...item, parent };
  const siblings = childrenOf(others, parent);
  const at = place === "inside" ? siblings.length : siblings.indexOf(goal) + (place === "after" ? 1 : 0);
  const level = [...siblings.slice(0, at), own, ...siblings.slice(at)];
  const rest = others.filter((entry) => entry.parent !== parent);
  return flat([...level, ...rest].map((entry) => ({ ...entry }))).map((entry) => ({ id: entry.id, parent: entry.parent }));
}

export function stepNav(items: NavEntry[], id: string, step: -1 | 1): Spot[] | null {
  const item = items.find((entry) => entry.id === id);
  if (!item) return null;
  const level = childrenOf(items, item.parent);
  const next = level[level.indexOf(item) + step];
  return next ? moveNav(items, id, next.id, step < 0 ? "before" : "after") : null;
}
