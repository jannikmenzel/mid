import { isTouch } from "./platform";

export function trackKeyboard() {
  if (!isTouch()) return;
  const keyboard = (navigator as Navigator & { virtualKeyboard?: { overlaysContent: boolean } }).virtualKeyboard;
  if (keyboard) keyboard.overlaysContent = true;
  const viewport = window.visualViewport;
  if (!viewport) return;
  const root = document.documentElement;
  let open = false;
  const update = () => {
    const height = Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop));
    root.style.setProperty("--kb", `${height}px`);
    const next = height > 80;
    root.toggleAttribute("data-keyboard", next);
    if (next && !open) requestAnimationFrame(() => (document.activeElement as HTMLElement | null)?.scrollIntoView?.({ block: "nearest" }));
    open = next;
  };
  viewport.addEventListener("resize", update);
  viewport.addEventListener("scroll", update);
  update();
}

type InsetBridge = { insets?: () => string };

export function trackInsets() {
  const bridge = (window as { MidAndroid?: InsetBridge }).MidAndroid;
  if (!bridge?.insets) return;
  const root = document.documentElement;
  const update = () => {
    try {
      const { top, bottom } = JSON.parse(bridge.insets!()) as { top: number; bottom: number };
      root.style.setProperty("--safe-top", `max(env(safe-area-inset-top), ${top}px)`);
      root.style.setProperty("--safe-bottom", `max(env(safe-area-inset-bottom), ${bottom}px)`);
    } catch {
    }
  };
  window.addEventListener("mid-insets", update);
  update();
}
