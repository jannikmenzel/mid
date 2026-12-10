import { type RefObject, useEffect } from "react";
import { IS_ANDROID } from "./platform";

const RESISTANCE = 0.55;
const SETTLE = "top 420ms cubic-bezier(0.16, 1, 0.3, 1)";
const DECAY_MS = 325;

const band = (pull: number, size: number) => (1 - 1 / ((pull * RESISTANCE) / size + 1)) * size;

const unband = (offset: number, size: number) => {
  const r = Math.min(offset / size, 0.95);
  return ((r / (1 - r)) * size) / RESISTANCE;
};

function blocked(target: EventTarget | null, root: HTMLElement) {
  for (let el = target instanceof HTMLElement ? target : null; el && el !== root; el = el.parentElement) {
    const style = getComputedStyle(el);
    if (style.touchAction === "none") return true;
    if (/auto|scroll/.test(style.overflowY) && el.scrollHeight > el.clientHeight) return true;
  }
  return false;
}

export function useRubberBand(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = ref.current;
    if (!IS_ANDROID || !root) return;

    let mode: "idle" | "native" | "own" | "skip" = "idle";
    let startX = 0;
    let startY = 0;
    let lastY = 0;
    let lastT = 0;
    let velocity = 0;
    let pull = 0;
    let frame = 0;
    let bounce: Animation | null = null;
    let flinging = false;
    let prevTop = root.scrollTop;
    let prevScrollT = 0;
    let scrollVelocity = 0;

    const page = () => root.firstElementChild as HTMLElement | null;
    const max = () => root.scrollHeight - root.clientHeight;
    const calm = () => Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

    const rest = (el: HTMLElement) => {
      if (pull) return;
      el.style.transition = el.style.position = el.style.top = "";
    };
    const show = (offset: number) => {
      const el = page();
      if (!el) return;
      if (!offset) return rest(el);
      el.style.transition = "none";
      el.style.position = "relative";
      el.style.top = `${offset}px`;
    };
    const stretch = () => show(Math.sign(pull) * band(Math.abs(pull), root.clientHeight));
    const release = () => {
      pull = 0;
      const el = page();
      if (!el?.style.top) return;
      el.style.transition = SETTLE;
      el.style.top = "0px";
    };
    const settled = (e: TransitionEvent) => {
      const el = page();
      if (el && e.target === el && e.propertyName === "top" && el.style.top === "0px") rest(el);
    };

    const drag = (delta: number) => {
      if (pull === 0) {
        const room = delta > 0 ? root.scrollTop : max() - root.scrollTop;
        const step = Math.min(Math.abs(delta), Math.max(0, room));
        root.scrollTop -= Math.sign(delta) * step;
        const left = delta - Math.sign(delta) * step;
        if (Math.abs(left) < 0.5) return;
        pull = left;
      } else {
        const next = pull + delta;
        if (Math.sign(next) !== Math.sign(pull)) {
          pull = 0;
          show(0);
          if (next) drag(next);
          return;
        }
        pull = next;
      }
      stretch();
    };

    const impact = (speed: number) => {
      const el = page();
      if (!el?.animate || calm() || Math.abs(speed) < 0.5) return;
      const out = Math.sign(speed) * Math.min(Math.abs(speed) * 16, 48);
      el.style.position = "relative";
      bounce = el.animate(
        [
          { top: "0px", easing: "cubic-bezier(0.2, 0.8, 0.3, 1)" },
          { top: `${out}px`, offset: 0.3, easing: "cubic-bezier(0.4, 0, 0.2, 1)" },
          { top: "0px" },
        ],
        { duration: 560 },
      );
      bounce.onfinish = () => rest(el);
    };

    const glide = (speed: number) => {
      let t = performance.now();
      const step = (now: number) => {
        const dt = Math.min(now - t, 32);
        t = now;
        speed *= Math.exp(-dt / DECAY_MS);
        const before = root.scrollTop;
        root.scrollTop -= speed * dt;
        if (root.scrollTop === before && Math.abs(speed * dt) >= 1) return impact(speed);
        if (Math.abs(speed) > 0.02) frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
    };

    const onStart = (e: TouchEvent) => {
      cancelAnimationFrame(frame);
      flinging = false;
      if (e.touches.length > 1) {
        if (pull) release();
        mode = "skip";
        return;
      }
      const touch = e.touches[0];
      startX = touch.clientX;
      startY = lastY = touch.clientY;
      lastT = e.timeStamp;
      velocity = 0;
      mode = "idle";
      const el = page();
      const caught = el?.style.position ? parseFloat(getComputedStyle(el).top) || 0 : 0;
      bounce?.cancel();
      bounce = null;
      if (Math.abs(caught) >= 0.5) {
        pull = Math.sign(caught) * unband(Math.abs(caught), root.clientHeight);
        stretch();
        mode = "own";
      } else {
        pull = 0;
        if (el) rest(el);
      }
    };

    const onMove = (e: TouchEvent) => {
      if (mode === "skip") return;
      const touch = e.touches[0];
      const y = touch.clientY;
      if (mode === "idle") {
        const dx = touch.clientX - startX;
        const dy = y - startY;
        if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
        if (Math.abs(dx) > Math.abs(dy) || blocked(e.target, root)) {
          mode = "skip";
          return;
        }
        const room = dy > 0 ? root.scrollTop : max() - root.scrollTop;
        mode = room < 1 ? "own" : "native";
      }
      const delta = y - lastY;
      const dt = e.timeStamp - lastT;
      if (dt > 0) velocity = 0.8 * (delta / dt) + 0.2 * velocity;
      lastY = y;
      lastT = e.timeStamp;

      if (mode === "own") {
        if (e.cancelable) e.preventDefault();
        drag(delta);
      } else if (pull ? Math.sign(delta) === Math.sign(pull) : (delta > 0 && root.scrollTop <= 0) || (delta < 0 && root.scrollTop >= max() - 1)) {
        pull += delta;
        stretch();
      } else if (pull) release();
    };

    const onEnd = (e: TouchEvent) => {
      if (e.touches.length) return;
      if (pull) release();
      else if (mode === "own" && e.timeStamp - lastT < 80 && Math.abs(velocity) > 0.1) glide(velocity);
      else if (mode === "native") {
        flinging = true;
        scrollVelocity = -velocity;
      }
      mode = "idle";
    };

    const onScroll = (e: Event) => {
      const top = root.scrollTop;
      const moved = top - prevTop;
      const dt = e.timeStamp - prevScrollT;
      prevTop = top;
      prevScrollT = e.timeStamp;
      if (!flinging) return;
      if (Math.abs(moved) > root.clientHeight / 2) {
        flinging = false;
        return;
      }
      if (dt > 0 && moved) scrollVelocity = 0.7 * (moved / dt) + 0.3 * scrollVelocity;
      if (top <= 0 || top >= max() - 1) {
        flinging = false;
        impact(-scrollVelocity);
      }
    };

    root.addEventListener("touchstart", onStart, { passive: true });
    root.addEventListener("touchmove", onMove, { passive: false });
    root.addEventListener("touchend", onEnd, { passive: true });
    root.addEventListener("touchcancel", onEnd, { passive: true });
    root.addEventListener("scroll", onScroll, { passive: true });
    root.addEventListener("transitionend", settled);
    return () => {
      cancelAnimationFrame(frame);
      bounce?.cancel();
      root.removeEventListener("touchstart", onStart);
      root.removeEventListener("touchmove", onMove);
      root.removeEventListener("touchend", onEnd);
      root.removeEventListener("touchcancel", onEnd);
      root.removeEventListener("scroll", onScroll);
      root.removeEventListener("transitionend", settled);
    };
  }, [ref]);
}
