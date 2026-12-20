import { createContext, useContext } from "react";
import type { RouteParams } from "@mid/ui";
import type { Settings } from "./api";

export type Route = "overview" | "statistics" | "transactions" | "contracts" | "wealth" | "settings";

interface AppContextValue {
  route: Route;
  params: RouteParams;
  go: (route: Route, params?: RouteParams) => void;
  search: string;
  setSearch: (search: string) => void;
  settings: Settings;
  reloadSettings: () => Promise<void>;
  updateSettings: (patch: Partial<Settings>) => Promise<boolean>;
}

export const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp outside AppContext");
  return ctx;
}
