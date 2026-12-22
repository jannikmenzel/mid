import { useRef } from "react";
import { type Query, useQuery } from "@mid/ui";

export function useShown<T>(query: Query<T>, matches: (data: T) => boolean) {
  const result = useQuery(query);
  const last = useRef<T | null>(null);
  const settled = result.data !== null && matches(result.data);
  if (settled) last.current = result.data;
  return { ...result, settled, data: settled ? result.data : result.error ? null : last.current };
}
