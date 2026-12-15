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

import { onEraseLocalData } from "@/auth/token";
import { createStore } from "@/lib/store";

/** Pin slots per row, at every width, so slots never reflow. */
export const PIN_COLUMNS = 3;
export const MAX_PIN_ROWS = 4;

export interface HomePrefs {
  /** Pin slots, row by row: an `owner/name` or null for an empty slot. Always whole rows. */
  slots: (string | null)[];
  /** Owners whose repository lists are expanded. */
  openOwners: string[];
  sort: "pushed" | "name";
}

const KEY = "gitgud-home";
const DEFAULTS: HomePrefs = { slots: Array(PIN_COLUMNS).fill(null), openOwners: [], sort: "pushed" };

function read(): HomePrefs {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (!saved || typeof saved !== "object") return DEFAULTS;
    const slots: unknown[] = Array.isArray(saved.slots) && saved.slots.length % PIN_COLUMNS === 0 ? saved.slots.slice(0, MAX_PIN_ROWS * PIN_COLUMNS) : DEFAULTS.slots;
    return {
      slots: slots.map((s, i) => (typeof s === "string" && slots.indexOf(s) === i ? s : null)),
      openOwners: Array.isArray(saved.openOwners) ? saved.openOwners.filter((o: unknown) => typeof o === "string") : [],
      sort: saved.sort === "name" ? "name" : "pushed",
    };
  } catch {
    return DEFAULTS;
  }
}

export const homePrefs = createStore<HomePrefs>(read());

export function updateHomePrefs(patch: Partial<HomePrefs>) {
  const next = { ...homePrefs.get(), ...patch };
  homePrefs.set(next);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Storage blocked; the choice lasts for this session.
  }
}

onEraseLocalData(() => {
  homePrefs.set(DEFAULTS);
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Storage blocked, so nothing was saved.
  }
});

/** `slots` with an empty row added at the end. */
export function addRow(slots: (string | null)[]): (string | null)[] {
  if (slots.length >= MAX_PIN_ROWS * PIN_COLUMNS) throw new Error(`Failed to add a pin row: already ${MAX_PIN_ROWS} rows`);
  return [...slots, ...Array<null>(PIN_COLUMNS).fill(null)];
}

/** `slots` without the empty row `row`. */
export function removeRow(slots: (string | null)[], row: number): (string | null)[] {
  const cells = slots.slice(row * PIN_COLUMNS, (row + 1) * PIN_COLUMNS);
  if (cells.length !== PIN_COLUMNS || cells.some(Boolean)) throw new Error(`Failed to remove pin row ${row}: it is missing or holds pins`);
  return slots.toSpliced(row * PIN_COLUMNS, PIN_COLUMNS);
}

/**
 * `slots` with `repo` put in slot `to`. A repo already pinned elsewhere moves there, swapping with what `to` held;
 * otherwise it replaces what `to` held.
 */
export function placePin(slots: (string | null)[], repo: string, to: number): (string | null)[] {
  if (to < 0 || to >= slots.length) throw new Error(`Failed to pin ${repo}: no slot ${to}`);
  const next = [...slots];
  const from = slots.indexOf(repo);
  if (from >= 0) next[from] = slots[to];
  next[to] = repo;
  return next;
}

/** `slots` with slot `at` emptied. */
export function unpinSlot(slots: (string | null)[], at: number): (string | null)[] {
  return slots.with(at, null);
}
