import { useCallback, useState } from "react";

const read = (key: string) => {
  try {
    return localStorage.getItem(`midashi:${key}`);
  } catch {
    return null;
  }
};

export function useRemembered(key: string, fallback = ""): [string, (value: string) => void] {
  const [value, setValue] = useState(() => read(key) ?? fallback);
  const set = useCallback(
    (next: string) => {
      setValue(next);
      try {
        localStorage.setItem(`midashi:${key}`, next);
      } catch {
        return;
      }
    },
    [key],
  );
  return [value, set];
}
