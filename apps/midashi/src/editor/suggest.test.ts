import { expect, it } from "vitest";
import type { SuggestionProps } from "@tiptap/suggestion";
import { menuRenderer, type MenuItem, type MenuState } from "./suggest";

const item = (id: string): MenuItem => ({ id, label: id, icon: () => null });

it("keeps the list while the next one loads and only replaces it when it differs", () => {
  const states: (MenuState | null)[] = [];
  const last = () => states[states.length - 1];
  const picked: string[] = [];
  const menu = menuRenderer((state) => states.push(state))!();
  const props = (query: string, ids: string[], loading = false) => ({ items: ids.map(item), loading, clientRect: null, command: () => picked.push(query) }) as unknown as SuggestionProps<MenuItem, MenuItem>;
  menu.onStart!(props("", []));
  menu.onUpdate!(props("", ["text", "table"]));
  const { items } = last()!;
  menu.onUpdate!(props("t", [], true));
  expect(last()!.items).toBe(items);
  menu.onUpdate!(props("t", ["text", "table"]));
  expect(last()!.items).toBe(items);
  last()!.pick(items[0]);
  expect(picked).toEqual(["t"]);
  menu.onUpdate!(props("ta", ["table"]));
  expect(last()!.items.map(({ id }) => id)).toEqual(["table"]);
  menu.onUpdate!(props("tax", []));
  expect(last()!.items).toEqual([]);
});
