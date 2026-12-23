import { useCallback, useEffect, useEffectEvent, useRef, type PointerEvent, type MouseEvent } from "react";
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

// Gesture surfaces use pointer capture only after the drag starts, so a tap
// still reaches its button. No React state or layout reads on pointermove.
export function useSwipe(actions: Partial<Record<Direction, () => void>>, sheet = false) {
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
    start.el.removeAttribute("data-dragging");
    start.el.style.removeProperty("translate");
    if (cancelled || !start.axis) return;
    const { action, complete } = direction(start, e.clientX, e.clientY);
    if (complete) actions[action]?.();
  }
  return {
    ref: touch,
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if (!e.isPrimary || e.button !== 0 || (e.target as Element).closest("input,select,textarea")) return;
      moved.current = false;
      drag.current = {
        id: e.pointerId, x: e.clientX, y: e.clientY, time: performance.now(),
        el: sheet ? e.currentTarget.closest("dialog")! : e.currentTarget,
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
        start.el.setAttribute("data-dragging", "");
      }
      const d = Math.sign(amount) * Math.min(Math.abs(amount) * (actions[action] ? .72 : .1), 160);
      start.el.style.translate = start.axis === "x" ? d + "px 0" : "0 " + d + "px";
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
  const { client, owner, content, open, panel, music, page, navigate, refresh, refreshing, arrows, go, phoneSearch, closePhoneSearch } = useStudio();

  const back = useEffectEvent((event: Event) => {
    const popup = document.querySelector<HTMLElement>("[popover]:popover-open");
    if (popup) popup.hidePopover();
    else if (panel) open("");
    else if (music.expanded) music.expand(false);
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
    content.current?.style.setProperty("--enter-x", offset * 28 + "px");
    navigate(target);
  });
  useEffect(() => {
    const main = content.current;
    if (client !== "android" || !owner || !main) return;
    let drag: (Drag & { top: boolean; nested: boolean }) | undefined;
    const parent = main.parentElement!;
    function reset() {
      drag = undefined;
      parent.style.removeProperty("--pull");
    }
    function start(event: TouchEvent) {
      reset();
      const element = event.target as HTMLElement;
      if (event.touches.length !== 1 || element.closest("input,textarea,select,[contenteditable],.grip")) return;
      const point = event.touches[0]!;
      let top = main!.scrollTop <= 0, nested = false;
      // Horizontal rails and vertically scrolling chat panes own their gestures.
      for (let el: HTMLElement | null = element; el && el !== main; el = el.parentElement) {
        if (el.scrollTop > 0) top = false;
        if (el.scrollWidth > el.clientWidth && /auto|scroll/.test(getComputedStyle(el).overflowX)) nested = true;
      }
      drag = { x: point.clientX, y: point.clientY, time: performance.now(), top, nested };
    }
    function move(event: TouchEvent) {
      if (!drag || event.touches.length !== 1) return reset();
      const point = event.touches[0]!;
      const { action, amount } = direction(drag, point.clientX, point.clientY);
      if (drag.axis === "y" && drag.top && action === "down" && main!.scrollTop <= 0)
        parent.style.setProperty("--pull", String(Math.min(amount / 92, 1)));
      else parent.style.removeProperty("--pull");
    }
    function end(event: TouchEvent) {
      if (!drag || event.touches.length) return reset();
      const point = event.changedTouches[0]!;
      const { action, amount, complete } = direction(drag, point.clientX, point.clientY);
      if (drag.axis === "y" && drag.top && amount >= 92 && main!.scrollTop <= 0) reload();
      if (drag.axis === "x" && !drag.nested && complete && Math.abs(point.clientY - drag.y) < Math.abs(amount) * .6)
        change(action === "left" ? 1 : -1);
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
