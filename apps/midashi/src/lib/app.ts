import { createContext, useContext, useMemo } from "react";
import { useQuery, type CoreSettings, type RouteParams } from "@mid/ui";
import type { Editor } from "@tiptap/core";
import type { NewPage, PageSummary, PageType, Space } from "./api";
import { queries } from "./queries";

export type Route = "start" | "pages" | "page" | "types" | "type" | "nav" | "settings";

export interface OpenEditor {
  page: string;
  editor: Editor;
}

export interface AppContextValue {
  route: Route;
  params: RouteParams;
  go: (route: Route, params?: RouteParams) => void;
  openPage: (id: string) => void;
  newPage: (input?: Partial<NewPage>) => Promise<void>;
  space: Space;
  spaces: Space[];
  enterSpace: (id: string) => void;
  followSpace: (id: string) => void;
  showEditor: (open: OpenEditor | null) => void;
  icons: ReadonlyMap<string, string | null>;
  settings: CoreSettings;
  updateSettings: (patch: Partial<CoreSettings>) => Promise<boolean>;
}

export const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp outside AppContext");
  return ctx;
}

function useHere<T extends { space_id: string }>(list: T[] | null): T[] | null {
  const { space } = useApp();
  return useMemo(() => list?.filter((item) => item.space_id === space.id) ?? null, [list, space.id]);
}

export function useTypes(): { types: PageType[] | null; reload: () => unknown; error: string | null } {
  const { data, reload, error } = useQuery(queries.types());
  return { types: useHere(data), reload, error };
}

export function usePages(): { pages: PageSummary[] | null; reload: () => unknown; error: string | null } {
  const { data, reload, error } = useQuery(queries.pages());
  return { pages: useHere(data), reload, error };
}
