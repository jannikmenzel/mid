import { createContext, useContext } from "react";
import type { EditorView } from "@codemirror/view";
import type { CoreSettings, RouteParams } from "@mid/ui";
import type { Vault } from "./api";
import type { Places } from "./places";

export type Route = "start" | "files" | "note" | "file" | "tags" | "settings";

export interface AppContextValue {
  route: Route;
  params: RouteParams;
  go: (route: Route, params?: RouteParams) => void;
  vault: Vault | null;
  places: Places;
  tags: readonly string[];
  openVault: () => Promise<void>;
  openPath: (path: string, options?: { heading?: string | null; tab?: boolean; fresh?: boolean }) => void;
  newNote: (folder?: string | null, template?: string) => Promise<void>;
  openMade: (path: string, fresh?: boolean) => Promise<void>;
  rename: (from: string, to: string) => Promise<string | undefined>;
  isTemplate: (path: string) => boolean;
  trash: (path: string) => Promise<void>;
  showEditor: (open: { path: string; view: EditorView } | null) => void;
  side: HTMLElement | null;
  settings: CoreSettings;
  updateSettings: (patch: Partial<CoreSettings>) => Promise<boolean>;
}

export const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp outside AppContext");
  return ctx;
}
