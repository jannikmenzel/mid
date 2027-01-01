import { createContext, useCallback, useContext, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { t } from "../lib/i18n";
import { PopList, type PopItem } from "./PopList";
import { useFloatingPanel } from "./ui-fields";

export type MenuItem = PopItem & { confirm?: boolean };
type OpenMenu = (event: MouseEvent, title: string, items: MenuItem[]) => void;

const WIDTH = 220;
const MenuContext = createContext<OpenMenu>(() => {});

export function ContextMenuProvider({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState<{ key: number; title: string; items: MenuItem[] }>({ key: 0, title: "", items: [] });
  const [armed, setArmed] = useState<string | null>(null);
  const popover = useFloatingPanel(menu.items.length * 32 + 16, WIDTH, menu.title);
  const latest = useRef(popover);
  latest.current = popover;
  const open = useCallback<OpenMenu>((event, title, items) => {
    if (event.target instanceof Element && event.target.closest("input, textarea")) return;
    event.preventDefault();
    event.stopPropagation();
    setArmed(null);
    setMenu((now) => ({ key: now.key + 1, title, items }));
    const button = event.type === "click" ? event.currentTarget.getBoundingClientRect() : null;
    latest.current.show({ x: button ? button.right - WIDTH : event.clientX, y: button ? button.bottom + 4 : event.clientY, height: items.length * 32 + 16, title });
  }, []);
  const items = menu.items.map((item) => ({
    ...item,
    label: armed === item.id ? t("Sure?") : item.label,
    run: () => {
      if (item.confirm && armed !== item.id) return setArmed(item.id);
      popover.hide();
      item.run();
    },
  }));
  return (
    <MenuContext.Provider value={open}>
      {children}
      {popover.panel(<PopList key={menu.key} items={items} search={false} />)}
    </MenuContext.Provider>
  );
}

export const useContextMenu = () => useContext(MenuContext);
