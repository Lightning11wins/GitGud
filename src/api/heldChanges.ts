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

import { hashKey, type Query, type QueryClient, type QueryKey } from "@tanstack/react-query";

/**
 * Changes made from this tab, kept on screen while GitHub's reads lag behind them. For a few seconds
 * after a write, GitHub can answer reads with data from before it. Any refetch then (the one after
 * the change, on window focus, polling, a list reload) would undo the change on screen, and the user
 * may repeat it.
 */

/** How long a change is held. GitHub's reads catch up within seconds. */
export const HOLD_MS = 120_000;

/**
 * Applies a change to data read for its query. Returns `data` itself when the read already shows the
 * change or has moved past it, e.g. someone changed the same thing again elsewhere.
 */
export type Reapply<T> = (data: T) => T;

/** Ends a hold, e.g. when the change failed; refetch the query afterward. */
export type Release = () => void;

/**
 * Holds changes for `client`'s queries: every time held data arrives, from a fetch or `setQueryData`,
 * the held changes are applied to it again, oldest first. `persist` saves data that was changed.
 */
export function createHeldChanges(client: QueryClient, persist: (key: QueryKey) => void) {
  const held = new Map<string, { until: number; reapply: Reapply<unknown> }[]>();
  let busy = false;

  const reapplyAll = (query: Query) => {
    const now = Date.now();
    const live = (held.get(query.queryHash) ?? []).filter((h) => h.until > now);
    if (live.length) held.set(query.queryHash, live);
    else held.delete(query.queryHash);
    const data = query.state.data;
    if (!live.length || data === undefined) return;
    const next = live.reduce<unknown>((d, h) => h.reapply(d), data);
    if (next === data || JSON.stringify(next) === JSON.stringify(data)) return;
    busy = true;
    try {
      client.setQueryData(query.queryKey, next, { updatedAt: query.state.dataUpdatedAt });
    } finally {
      busy = false;
    }
    persist(query.queryKey);
  };

  client.getQueryCache().subscribe((event) => {
    if (!busy && event.type === "updated" && event.action.type === "success" && held.has(event.query.queryHash)) reapplyAll(event.query);
  });

  /** Applies a change to `key`'s cached data now and to every read of it for `HOLD_MS`. */
  function hold<T>(key: QueryKey, reapply: Reapply<T>): Release {
    const hash = hashKey(key);
    const entry = { until: Date.now() + HOLD_MS, reapply: reapply as Reapply<unknown> };
    held.set(hash, [...(held.get(hash) ?? []), entry]);
    const query = client.getQueryCache().get(hash);
    if (query) reapplyAll(query);
    return () => {
      const rest = (held.get(hash) ?? []).filter((h) => h !== entry);
      if (rest.length) held.set(hash, rest);
      else held.delete(hash);
    };
  }

  /**
   * Holds new values for top-level fields of `key`'s data. Reads whose fields still equal the values
   * cached now get `patch`. Does nothing when nothing is cached.
   */
  function holdPatch<T extends object>(key: QueryKey, patch: Partial<T>): Release {
    const old = client.getQueryData<T>(key);
    if (!old) return () => {};
    const before = Object.fromEntries(Object.keys(patch).map((k) => [k, old[k as keyof T]]));
    return hold<T>(key, (data) => (Object.keys(before).every((k) => sameData(data[k as keyof T], before[k])) ? { ...data, ...patch } : data));
  }

  /** Drops every held change, e.g. when the cache is cleared. */
  const clear = () => held.clear();

  return { hold, holdPatch, clear };
}

/**
 * Whether two copies of GitHub data hold the same values. GitHub objects compare by id, and lists as
 * sets, so an optimistic copy matches a fetched one with other fields or another order.
 */
export function sameData(a: unknown, b: unknown): boolean {
  return JSON.stringify(identity(a)) === JSON.stringify(identity(b));
}

function identity(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((v) => JSON.stringify(identity(v))).sort();
  if (!value || typeof value !== "object") return value;
  const id = (value as { id?: unknown }).id;
  if (typeof id === "string") return { id };
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => [k, identity(v)]),
  );
}
