import { createContext, useContext } from "react";
import type { CoreSettings, RouteParams } from "@mid/ui";

export type Route = "today" | "nutrition" | "nutrients" | "body" | "activity" | "sleep" | "foods" | "settings";

export interface AppContextValue {
  route: Route;
  params: RouteParams;
  go: (route: Route, params?: RouteParams) => void;
  day: string | null;
  setDay: (day: string | null) => void;
  settings: CoreSettings;
  updateSettings: (patch: Partial<CoreSettings>) => Promise<boolean>;
}

export const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp outside AppContext");
  return ctx;
}
