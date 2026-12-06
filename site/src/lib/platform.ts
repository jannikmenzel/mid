import type { Os } from "./downloads";

export function detectOs(userAgent: string, maxTouchPoints = 0): Os | null {
  if (/iPhone|iPad|iPod/.test(userAgent)) return null;
  if (/Android/.test(userAgent)) return "android";
  if (/Macintosh|Mac OS X/.test(userAgent)) return maxTouchPoints > 1 ? null : "macos";
  if (/Windows/.test(userAgent)) return "windows";
  if (/Linux|X11/.test(userAgent)) return "linux";
  return null;
}
