import { useEffect, useRef } from "react";
import type { Release } from "./api";

const DATA_CHANGED = "mid:data-changed";

export const UPDATE_EVENT = "mid:update-checked";

export function notifyUpdateChecked(release: Release | null) {
  window.dispatchEvent(new CustomEvent(UPDATE_EVENT, { detail: release }));
}

export function dataChanged() {
  window.dispatchEvent(new Event(DATA_CHANGED));
}

export function useDataChanged(onChange: () => void) {
  const latest = useRef(onChange);
  latest.current = onChange;
  useEffect(() => {
    const handler = () => latest.current();
    window.addEventListener(DATA_CHANGED, handler);
    return () => window.removeEventListener(DATA_CHANGED, handler);
  }, []);
}
