import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, type PointerEvent, type MouseEvent } from "react";
import { useStudio } from "@/lib/studio";

export const tabs = ["home", "stats", "suggestions", "library"] as const;
type Direction = "up" | "down" | "left" | "right";
type Drag = { x: number; y: number; time: number; axis?: "x" | "y" };

function direction(start: Drag, x: number, y: number) {
  const dx = x - start.x, dy = y - start.y;
  if (!start.axis && Math.max(Math.abs(dx), Math.abs(dy)) > 9)
    start.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
  const amount = start.axis === "x" ? dx : dy;
  const distance = Math.abs(amount);
  const fast = distance / Math.max(1, performance.now() - start.time) > 0.48;
  const action: Direction = start.axis === "x" ? dx > 0 ? "right" : "left" : dy > 0 ? "down" : "up";
  return { action, amount, complete: distance > (fast ? 36 : 66) };
}

// Continue from the last touch position. Resetting the drag before starting
// a new animation would briefly send the player back towards the top.
export function minimizePlayer(expand: (value: boolean) => void) {
  const player = document.querySelector<HTMLElement>(".android.motion .phone-full");
  if (!player) return expand(false);
  if (player.hasAttribute("data-closing")) return;
  player.setAttribute("data-closing", "");
  const current = player.style.transform || "translate3d(0,0,0)";
  const exit = player.animate(
    [{ transform: current }, { transform: "translate3d(0,100%,0)" }],
    { duration: 220, easing: "cubic-bezier(.22,1,.36,1)", fill: "forwards" },
  );
  exit.onfinish = () => expand(false);
}

// Capture only after the gesture locks. Horizontal drags move the sleeve,
// vertical drags move the entire player, including its playback controls.
export function useSwipe(actions: Partial<Record<Direction, () => void>>, surface: "mini" | "player" | "sheet" = "mini") {
  const drag = useRef<(Drag & { id: number; el: HTMLElement }) | null>(null);
  const moved = useRef(false);
  // A fling can suppress the next simulated mouse click in WebView.
  // Activate on touch release, preventing a duplicate click from hitting
  // the screen underneath if this tap opens or dismisses the player.
  const touch = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    function activate(e: TouchEvent) {
      if (!e.cancelable || e.touches.length) return;
      e.preventDefault();
      if (!moved.current) (e.target as Element).closest("button")?.click();
    }
    el.addEventListener("touchend", activate, { passive: false });
    return () => el.removeEventListener("touchend", activate);
  }, []);
  function finish(e: PointerEvent<HTMLElement>, cancelled: boolean) {
    const start = drag.current;
    if (!start || start.id !== e.pointerId) return;
    drag.current = null;
    if (!start.axis) return;
    const { action, complete } = direction(start, e.clientX, e.clientY);
    if (!cancelled && complete) actions[action]?.();
    start.el.removeAttribute("data-dragging");
    if (!start.el.hasAttribute("data-closing")) start.el.style.removeProperty("transform");
  }
  return {
    ref: touch,
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if (!e.isPrimary || e.button !== 0 || (e.target as Element).closest("input,select,textarea")) return;
      moved.current = false;
      drag.current = {
        id: e.pointerId, x: e.clientX, y: e.clientY, time: performance.now(),
        el: surface === "sheet" ? e.currentTarget.closest("dialog")! : e.currentTarget,
      };
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      const start = drag.current;
      if (!start || start.id !== e.pointerId) return;
      const { action, amount } = direction(start, e.clientX, e.clientY);
      if (!start.axis) return;
      if (!moved.current) {
        moved.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        if (surface === "player") start.el = start.axis === "y"
          ? e.currentTarget.parentElement!
          : e.currentTarget.querySelector<HTMLElement>(".phone-art")!;
        start.el.setAttribute("data-dragging", "");
      }
      const dismiss = surface !== "mini" && action === "down";
      const openingQueue = surface === "player" && action === "up";
      // Subtle lift when pulling up for Queue so the full player never fights the rising sheet.
      const d = !actions[action]
        ? amount * 0.1
        : openingQueue
          ? Math.max(-42, amount * 0.22)
          : dismiss
            ? Math.max(0, amount * 0.94)
            : amount * 0.72 / (1 + Math.abs(amount) / 310);
      start.el.style.transform = start.axis === "x"
        ? `translate3d(${d.toFixed(1)}px,0,0)`
        : `translate3d(0,${d.toFixed(1)}px,0)`;
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => finish(e, false),
    onPointerCancel: (e: PointerEvent<HTMLElement>) => finish(e, true),
    onLostPointerCapture: (e: PointerEvent<HTMLElement>) => {
      if (e.target === e.currentTarget) finish(e, true);
    },
    onClickCapture(e: MouseEvent<HTMLElement>) {
      if (moved.current && e.detail) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
  };
}

export function useAndroidNavigation() {
  const { client, owner, content, open, panel, music, page, navigate, refresh, refreshing, arrows, go, phoneSearch, closePhoneSearch, motion, design } = useStudio();
  const lastPage = useRef(page);
  useLayoutEffect(() => {
    const from = lastPage.current;
    lastPage.current = page;
    const main = content.current;
    if (client !== "android" || !main || page === from || !motion || design.transition === "Instant") return;
    const target = main.querySelector<HTMLElement>(".page") ?? main;
    const fromIdx = tabs.findIndex(t => t === from);
    const toIdx = tabs.findIndex(t => t === page);
    const offset = fromIdx >= 0 && toIdx >= 0 ? toIdx - fromIdx : 0;
    const slide = design.transition === "Slide" && offset !== 0;
    const startX = slide ? (offset < 0 ? -36 : 36) : 0;
    let animation: Animation | undefined;
    // Animate only the .page compositor layer after mount settles so React work
    // never consumes the opening frames of the transition.
    const raf = requestAnimationFrame(() => {
      animation = target.animate([
        { transform: slide ? `translate3d(${startX}px,0,0)` : "translate3d(0,8px,0)", opacity: 0.86 },
        { transform: "translate3d(0,0,0)", opacity: 1 },
      ], { duration: 240, easing: "cubic-bezier(.22,1,.36,1)" });
    });
    return () => {
      cancelAnimationFrame(raf);
      animation?.cancel();
    };
  }, [client, content, page, motion, design.transition]);

  const back = useEffectEvent((event: Event) => {
    const popup = document.querySelector<HTMLElement>("[popover]:popover-open");
    if (popup) popup.hidePopover();
    else if (panel) open("");
    else if (music.expanded) minimizePlayer(music.expand);
    else if (phoneSearch) closePhoneSearch();
    else if (arrows.back) go(-1);
    else if (page !== "home") navigate("home");
    else return;
    event.preventDefault();
  });
  const reload = useEffectEvent(() => { if (!refreshing) void refresh(); });
  const change = useEffectEvent((offset: number) => {
    const index = tabs.findIndex(tab => tab === page);
    const target = tabs[index + offset];
    if (index < 0 || !target) return;
    navigate(target);
  });
  useEffect(() => {
    const main = content.current;
    if (client !== "android" || !owner || !main) return;
    let drag: (Drag & { top: boolean; target: Element; sliding?: boolean }) | undefined;
    const indicator = main.parentElement?.querySelector<HTMLElement>(".phone-refresh");
    const pageEl = () => main.querySelector<HTMLElement>(".page");
    let pulling = false;
    function reset() {
      if (drag?.sliding) {
        const el = pageEl();
        if (el) {
          el.style.transition = "transform 180ms cubic-bezier(.22,1,.36,1)";
          el.style.removeProperty("transform");
          setTimeout(() => { if (!drag?.sliding) el.style.removeProperty("transition"); }, 190);
        }
      }
      drag = undefined;
      if (pulling) indicator?.style.removeProperty("--pull");
      pulling = false;
    }
    function start(event: TouchEvent) {
      reset();
      const element = event.target as HTMLElement;
      if (event.touches.length !== 1 || element.closest("input,textarea,select,[contenteditable],.grip")) return;
      const point = event.touches[0]!;
      const top = main!.scrollTop <= 0 && !element.closest(".chat");
      drag = { x: point.clientX, y: point.clientY, time: performance.now(), top, target: element };
    }
    function move(event: TouchEvent) {
      if (!drag || event.touches.length !== 1) return reset();
      const point = event.touches[0]!;
      const { action, amount } = direction(drag, point.clientX, point.clientY);
      if (drag.axis === "x") {
        // Subtle GPU finger-tracking while swiping between top-level tabs.
        if (!drag.sliding) {
          for (let el: Element | null = drag.target; el && el !== main; el = el.parentElement) {
            if (el.scrollWidth > el.clientWidth && /auto|scroll/.test(getComputedStyle(el).overflowX)) return;
          }
          drag.sliding = true;
        }
        const el = pageEl();
        if (el) {
          el.style.transition = "none";
          const dx = Math.max(-44, Math.min(44, amount * 0.24));
          el.style.transform = `translate3d(${dx.toFixed(1)}px,0,0)`;
        }
        return;
      }
      if (drag.axis !== "y" || !drag.top) return;
      if (action === "up" && !pulling) { drag.top = false; return; }
      if (!pulling) {
        // Inspect nested scrollers only for an actual pull, never on taps.
        for (let el: Element | null = drag.target; el && el !== main; el = el.parentElement) {
          if (el.scrollTop > 0) { drag.top = false; return; }
        }
        pulling = true;
      }
      // Scope the variable to the indicator, avoiding a cascade over the list.
      indicator?.style.setProperty("--pull", String(Math.max(0, Math.min(amount / 92, 1))));
    }
    function end(event: TouchEvent) {
      if (!drag || event.touches.length) return reset();
      const point = event.changedTouches[0]!;
      const { action, amount, complete } = direction(drag, point.clientX, point.clientY);
      if (pulling && amount >= 92 && main!.scrollTop <= 0) reload();
      if (drag.axis === "x" && complete && Math.abs(point.clientY - drag.y) < Math.abs(amount) * .6) {
        for (let el: Element | null = drag.target; el && el !== main; el = el.parentElement) {
          if (el.scrollWidth > el.clientWidth && /auto|scroll/.test(getComputedStyle(el).overflowX)) return reset();
        }
        change(action === "left" ? 1 : -1);
      }
      reset();
    }
    const handleBack = (event: Event) => back(event);
    window.addEventListener("avren-back", handleBack);
    main.addEventListener("touchstart", start, { passive: true });
    main.addEventListener("touchmove", move, { passive: true });
    main.addEventListener("touchend", end, { passive: true });
    main.addEventListener("touchcancel", reset, { passive: true });
    return () => {
      window.removeEventListener("avren-back", handleBack);
      main.removeEventListener("touchstart", start);
      main.removeEventListener("touchmove", move);
      main.removeEventListener("touchend", end);
      main.removeEventListener("touchcancel", reset);
      reset();
    };
    // Effect events read the latest player and page without rebinding a
    // touch sequence while the user is dragging.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, owner, content]);
}
