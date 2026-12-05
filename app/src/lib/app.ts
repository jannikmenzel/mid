import { createContext, useContext } from "react";
import type { CoreSettings, RouteParams } from "@mid/ui";

export type Route = "home" | "settings";

export interface AppContextValue {
  route: Route;
  params: RouteParams;
  go: (route: Route, params?: RouteParams) => void;
  settings: CoreSettings;
  updateSettings: (patch: Partial<CoreSettings>) => Promise<boolean>;
}

export const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp outside AppContext");
  return ctx;
}
