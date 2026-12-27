export function trackViewport() {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const root = document.documentElement;
  const update = () => {
    root.style.setProperty("--view-top", `${viewport.offsetTop}px`);
    root.style.setProperty("--view-height", `${viewport.height}px`);
  };
  viewport.addEventListener("resize", update);
  viewport.addEventListener("scroll", update);
  update();
}

export function visibleArea(): { top: number; bottom: number } {
  const viewport = window.visualViewport;
  const top = viewport?.offsetTop ?? 0;
  const bar = document.querySelector<HTMLElement>(".page-bar")?.offsetHeight ?? 0;
  return { top, bottom: top + (viewport?.height ?? window.innerHeight) - bar };
}
