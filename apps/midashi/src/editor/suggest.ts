import type { ComponentType } from "react";
import type { SuggestionOptions, SuggestionProps } from "@tiptap/suggestion";

export interface MenuItem {
  id: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
}

export interface MenuState<T extends MenuItem = MenuItem> {
  items: T[];
  active: number;
  rect: () => DOMRect | null;
  pick: (item: T) => void;
}

export function menuRenderer<T extends MenuItem>(onChange: (state: MenuState<T> | null) => void): SuggestionOptions<T, T>["render"] {
  let state: MenuState<T> | null = null;
  const set = (next: MenuState<T> | null) => onChange((state = next));
  const show = ({ items, clientRect, command }: SuggestionProps<T, T>) => set({ items, active: 0, rect: () => clientRect?.() ?? null, pick: command });
  return () => ({
    onStart: show,
    onUpdate: (props) => {
      const { items, loading, clientRect, command } = props;
      const same = state && items.length === state.items.length && items.every((item, at) => item.id === state!.items[at].id && item.label === state!.items[at].label);
      if (state && (loading || same)) set({ ...state, rect: () => clientRect?.() ?? null, pick: command });
      else show(props);
    },
    onExit: () => set(null),
    onKeyDown: ({ event }) => {
      if (!state?.items.length) return false;
      const { items, active, pick } = state;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        const step = event.key === "ArrowDown" ? 1 : items.length - 1;
        set({ ...state, active: (active + step) % items.length });
        return true;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        pick(items[active]);
        return true;
      }
      return false;
    },
  });
}
