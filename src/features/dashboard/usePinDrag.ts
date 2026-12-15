// GitGud, a fast client for GitHub issues and pull requests.
// Copyright (C) 2026  LightSys Technology Services, Inc.
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with this program.  If not, see <https://www.gnu.org/licenses/>.

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";

/** A repository being dragged toward the pin slots. */
export interface PinDrag {
  repo: string;
  /** The slot it was dragged from, or -1 from a repository list. */
  from: number;
  /** The slot under the pointer, other than `from`, or -1. */
  over: number;
  /** Whether a pinned tile is outside the slot area, where releasing unpins it. */
  outside: boolean;
}

/** Pixels a mouse moves before a press becomes a drag, so a plain click still opens the repo. */
const DRAG_THRESHOLD = 5;
/** A touch drag starts after a hold, so a swipe still scrolls the page. */
const TOUCH_HOLD_MS = 350;
/** Distance from the viewport's top and bottom edges that scrolls the page during a drag. */
const SCROLL_EDGE = 56;
const SCROLL_STEP = 14;
/** Size of the ghost of a repository dragged from a list; a tile's ghost keeps the tile's size. */
export const GHOST_WIDTH = 240;
export const GHOST_HEIGHT = 48;
/** Slack around the slot area before a tile counts as dragged out of it. */
const OUTSIDE_PAD = 12;

interface Press {
  repo: string;
  from: number;
  pointerId: number;
  el: Element;
  x: number;
  y: number;
  touch: boolean;
  timer?: number;
}

/**
 * Pointer dragging of repositories onto pin slots. Slots are the elements with `data-slot` inside `grid`. Call
 * `onPointerDown` from a draggable element. `drop` runs when an active drag is released; the click that follows it is
 * swallowed. The ghost, rendered by the caller while `drag` is set, follows the pointer through `ghost`.
 */
export function usePinDrag(grid: RefObject<HTMLElement | null>, drop: (drag: PinDrag) => void) {
  const [drag, setDrag] = useState<PinDrag | null>(null);
  const ghost = useRef<HTMLDivElement>(null);
  /** Where the ghost sits: its size and the grab point inside it. */
  const ghostBox = useRef({ width: GHOST_WIDTH, offX: 0, offY: 0 });
  const pointer = useRef({ x: 0, y: 0 });
  const press = useRef<Press | null>(null);
  const active = useRef<PinDrag | null>(null);
  const dropRef = useRef(drop);
  dropRef.current = drop;
  const stop = useRef<() => void>(() => {});

  useEffect(() => () => stop.current(), []);

  const update = (next: PinDrag) => {
    const cur = active.current;
    if (cur && cur.over === next.over && cur.outside === next.outside) return;
    active.current = next;
    setDrag(next);
  };

  /** The slot under the pointer, and whether a tile has left the slot area. */
  const target = (p: Press): Pick<PinDrag, "over" | "outside"> => {
    const { x, y } = pointer.current;
    const inside = (r: DOMRect, pad = 0) => x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad;
    const slots = [...(grid.current?.querySelectorAll<HTMLElement>("[data-slot]") ?? [])];
    const hit = slots.find((el) => el.offsetParent && inside(el.getBoundingClientRect()));
    const over = hit ? Number(hit.dataset.slot) : -1;
    const area = grid.current?.getBoundingClientRect();
    return { over: over === p.from ? -1 : over, outside: p.from >= 0 && !!area && !inside(area, OUTSIDE_PAD) };
  };

  const onPointerDown = (e: ReactPointerEvent, repo: string, from: number) => {
    if (e.button !== 0 || press.current) return;
    const el = e.currentTarget;
    const box = el.getBoundingClientRect();
    const tile = from >= 0;
    // The ghost stays under the pointer at the point it was grabbed. A list row becomes a tile-sized ghost.
    ghostBox.current = {
      width: tile ? box.width : GHOST_WIDTH,
      offX: tile ? e.clientX - box.left : Math.min(e.clientX - box.left, GHOST_WIDTH - 12),
      offY: tile ? e.clientY - box.top : ((e.clientY - box.top) / box.height) * GHOST_HEIGHT,
    };
    pointer.current = { x: e.clientX, y: e.clientY };
    const p: Press = { repo, from, pointerId: e.pointerId, el, x: e.clientX, y: e.clientY, touch: e.pointerType === "touch" };
    press.current = p;
    let frame = 0;

    const start = () => {
      document.documentElement.classList.add("grabbing");
      try {
        p.el.setPointerCapture(p.pointerId);
      } catch {
        // The pointer is already gone; the drag ends on its next event.
      }
      update({ repo, from, over: -1, outside: false });
      const tick = () => {
        const { y } = pointer.current;
        if (y < SCROLL_EDGE) scrollBy(0, -SCROLL_STEP);
        else if (y > innerHeight - SCROLL_EDGE) scrollBy(0, SCROLL_STEP);
        if (ghost.current) {
          ghost.current.style.left = `${pointer.current.x - ghostBox.current.offX}px`;
          ghost.current.style.top = `${pointer.current.y - ghostBox.current.offY}px`;
        }
        update({ repo, from, ...target(p) });
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    };

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== p.pointerId) return;
      pointer.current = { x: ev.clientX, y: ev.clientY };
      if (active.current || Math.hypot(ev.clientX - p.x, ev.clientY - p.y) < DRAG_THRESHOLD) return;
      if (p.touch) end();
      else start();
    };
    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== p.pointerId) return;
      pointer.current = { x: ev.clientX, y: ev.clientY };
      const done = active.current && { ...active.current, ...target(p) };
      end();
      if (!done) return;
      // The click this release makes must not open the repo.
      const swallow = (c: MouseEvent) => {
        c.preventDefault();
        c.stopPropagation();
      };
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 0);
      dropRef.current(done);
    };
    const onCancel = (ev: PointerEvent) => {
      if (ev.pointerId === p.pointerId) end();
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || !active.current) return;
      ev.preventDefault();
      end();
    };
    const onTouchMove = (ev: TouchEvent) => {
      if (active.current) ev.preventDefault();
    };
    const onContextMenu = (ev: Event) => {
      if (p.touch) ev.preventDefault();
    };
    const end = () => {
      clearTimeout(p.timer);
      cancelAnimationFrame(frame);
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointercancel", onCancel);
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("touchmove", onTouchMove);
      document.removeEventListener("contextmenu", onContextMenu);
      document.documentElement.classList.remove("grabbing");
      press.current = null;
      active.current = null;
      setDrag(null);
      stop.current = () => {};
    };
    stop.current = end;

    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
    document.addEventListener("pointercancel", onCancel);
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("touchmove", onTouchMove, { passive: false });
    document.addEventListener("contextmenu", onContextMenu);
    if (p.touch) p.timer = window.setTimeout(start, TOUCH_HOLD_MS);
  };

  /** Where the ghost starts, before the first frame moves it. */
  const ghostStyle = () => ({
    width: ghostBox.current.width,
    left: pointer.current.x - ghostBox.current.offX,
    top: pointer.current.y - ghostBox.current.offY,
  });

  return { drag, ghost, ghostStyle, onPointerDown };
}
