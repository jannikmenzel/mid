import { createContext, useContext } from "react";
import type { CoreSettings, RouteParams } from "@mid/ui";

export type Route = "notes" | "kit" | "settings";

export interface AppContextValue {
  route: Route;
  params: RouteParams;
  go: (route: Route, params?: RouteParams) => void;
  settings: CoreSettings;
  updateSettings: (patch: Partial<CoreSettings>) => Promise<void>;
}

export const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp outside AppContext");
  return ctx;
}
