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

import { clear, createStore as createIdbStore, del, get, set } from "idb-keyval";
import { createStore, useStore } from "./store";

const draftDb = createIdbStore("gitgud-drafts", "drafts");

/** Debounced writes by key, with their text; `set`, `clear`, and `clearAll` cancel them. */
const pending = new Map<string, { timer: ReturnType<typeof setTimeout>; text: string }>();

/** Drafts whose last save failed, with the error, until a later save of the same key succeeds. */
const failures = createStore<ReadonlyMap<string, Error>>(new Map());

function setFailure(key: string, error: Error | undefined) {
  const current = failures.get();
  if (!error && !current.has(key)) return;
  const next = new Map(current);
  if (error) next.set(key, error);
  else next.delete(key);
  failures.set(next);
}

// Leaving with an unsaved draft loses it, so ask first.
const confirmLeave = (e: BeforeUnloadEvent) => e.preventDefault();
failures.subscribe(() => {
  if (failures.get().size) window.addEventListener("beforeunload", confirmLeave);
  else window.removeEventListener("beforeunload", confirmLeave);
});

function cancel(key: string) {
  clearTimeout(pending.get(key)?.timer);
  pending.delete(key);
}

/** The latest write to each key; an older write's outcome doesn't change its reported failure. */
const latestWrite = new Map<string, number>();
let writeCount = 0;

async function write(key: string, text: string) {
  const id = ++writeCount;
  latestWrite.set(key, id);
  let error: Error | undefined;
  try {
    await (text ? set(key, text, draftDb) : del(key, draftDb));
  } catch (e) {
    error = new Error(`Failed to save your draft: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
  }
  if (latestWrite.get(key) !== id) return;
  latestWrite.delete(key);
  setFailure(key, error);
}

/**
 * Unsent comment text, keyed by a caller-chosen string like `owner/repo#12:comment`
 * or `owner/repo#12:reply:<threadId>`. Survives reloads and crashes. A failed save is reported by
 * `useDraftError` rather than thrown, so callers needn't handle it.
 */
export const drafts = {
  /** The draft at `key`, including text from a `setSoon` that hasn't been written yet. */
  get: async (key: string) => {
    const soon = pending.get(key);
    if (soon) return soon.text || undefined;
    return get<string>(key, draftDb).catch(() => undefined);
  },
  set: (key: string, text: string) => {
    cancel(key);
    return write(key, text);
  },
  /** Saves `text` once typing pauses. The write still happens if the caller unmounts first. */
  setSoon: (key: string, text: string, ms = 250) => {
    cancel(key);
    const timer = setTimeout(() => {
      pending.delete(key);
      void write(key, text);
    }, ms);
    pending.set(key, { timer, text });
  },
  clear: (key: string) => {
    cancel(key);
    return write(key, "");
  },
  /** Erases every draft. Throws when they can't be erased, so another account never sees them. */
  clearAll: async () => {
    pending.forEach((p) => clearTimeout(p.timer));
    pending.clear();
    latestWrite.clear();
    await clear(draftDb);
    if (failures.get().size) failures.set(new Map());
  },
};

/** Why the draft at `key` couldn't be saved, or undefined when its last save succeeded. */
export function useDraftError(key: string): Error | undefined {
  return useStore(failures).get(key);
}
