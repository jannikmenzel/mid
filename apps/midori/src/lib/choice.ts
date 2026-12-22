import { useState } from "react";

export function useChoice<T extends string>(key: string, items: { value: T }[], fallback: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = localStorage.getItem(key);
      return items.find((item) => item.value === stored)?.value ?? fallback;
    } catch {
      return fallback;
    }
  });
  const choose = (next: T) => {
    setValue(next);
    try {
      localStorage.setItem(key, next);
    } catch {
    }
  };
  return [value, choose];
}
