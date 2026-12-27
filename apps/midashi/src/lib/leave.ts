import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

type Save = () => unknown;

const savers = new Set<Save>();

export const saveAll = () => Promise.allSettled([...savers].map(async (save) => save()));

export function useBeforeLeave(save: Save) {
  const latest = useRef(save);
  latest.current = save;
  useEffect(() => {
    const run = () => latest.current();
    savers.add(run);
    return () => void savers.delete(run);
  }, []);
}

export function trackLeaving() {
  const hide = () => document.visibilityState === "hidden" && void saveAll();
  window.addEventListener("pagehide", () => void saveAll());
  document.addEventListener("visibilitychange", hide);
  void listen("leaving", async () => {
    await saveAll();
    await invoke("leave");
  }).catch(() => {});
}
