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

import { createContext, useContext, useEffect, useRef } from "react";

/** False inside UI that stays mounted while hidden (e.g. inactive PR tabs), disabling its hotkeys. */
export const HotkeysActive = createContext(true);

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  if (el.tagName === "INPUT") return !["checkbox", "radio", "button", "submit", "reset"].includes((el as HTMLInputElement).type);
  return el.isContentEditable || el.tagName === "TEXTAREA" || el.tagName === "SELECT";
}

/**
 * Binds a single-key shortcut like "j", "/", "?" or "shift+R". Ignored while typing in a field
 * or when a modifier other than shift is held. Pass `enabled: false` to unbind temporarily.
 */
export function useHotkey(key: string, handler: (e: KeyboardEvent) => void, enabled = true) {
  enabled = useContext(HotkeysActive) && enabled;
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!enabled) return;
    const wantShift = key.startsWith("shift+");
    const k = wantShift ? key.slice(6) : key;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      if (e.key.toLowerCase() !== k.toLowerCase() && e.key !== k) return;
      if (wantShift !== e.shiftKey && k.length === 1 && /[a-z]/i.test(k)) return;
      e.preventDefault();
      ref.current(e);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [key, enabled]);
}
