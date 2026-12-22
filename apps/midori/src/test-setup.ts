import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

window.matchMedia = ((query: string) => ({ matches: false, media: query })) as unknown as typeof window.matchMedia;

afterEach(() => {
  cleanup();
  localStorage.clear();
});
