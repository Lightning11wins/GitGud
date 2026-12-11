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

import { QueryClient, hashKey, type Query, type QueryKey } from "@tanstack/react-query";
import { experimental_createQueryPersister, type PersistedQuery } from "@tanstack/query-persist-client-core";
import { clear, createStore, del, entries, get, getMany, keys as storedKeys, promisifyRequest, set } from "idb-keyval";
import { getToken } from "@/auth/token";
import { AuthError, GitHubError } from "./client";
import { createHeldChanges } from "./heldChanges";
import { syncSubjects } from "./subjects";

const cacheDb = createStore("gitgud-cache", "queries");

/** Bump to discard every persisted query after a breaking change to cached data shapes. */
const CACHE_VERSION = "3";
const MAX_AGE_MS = 1000 * 60 * 60 * 24 * 30;
/** Data this recent, like a prefetch just before a click, needs no refetch on mount. */
export const FRESH_MS = 10_000;

const persister = experimental_createQueryPersister<PersistedQuery>({
  storage: {
    getItem: (key) => get<PersistedQuery>(key, cacheDb),
    // Skip writes from requests that finish after sign-out.
    setItem: (key, value) => (getToken() ? set(key, value, cacheDb) : undefined),
    removeItem: (key) => del(key, cacheDb),
    entries: () => entries<string, PersistedQuery>(cacheDb),
  },
  // IndexedDB stores structured clones, so skip JSON round-trips.
  serialize: (q) => q,
  deserialize: (q) => q,
  buster: CACHE_VERSION,
  maxAge: MAX_AGE_MS,
  prefix: "q",
});

/** Bumps whenever the cache is cleared, so results of requests sent before can be dropped. */
let generation = 0;

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Results of requests sent before the cache was cleared may belong to another account.
      persister: (queryFn, context, query) => {
        const sent = generation;
        const fetchFresh: typeof queryFn = async (ctx) => {
          const data = await queryFn(ctx);
          if (sent !== generation) throw new Error(`Failed to load ${query.queryHash}: the cache was cleared while it loaded`);
          return data;
        };
        return persister.persisterFn(fetchFresh, context, query);
      },
      staleTime: FRESH_MS,
      gcTime: 1000 * 60 * 30,
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
      retry: (count, err) => !(err instanceof AuthError) && !(err instanceof GitHubError && err.status < 500) && count < 2,
    },
  },
});

// Before subject sync, so a lagging read is corrected before it spreads to other copies.
const heldChanges = createHeldChanges(queryClient, persistQueryData);
export const { hold: holdChange, holdPatch } = heldChanges;
syncSubjects(queryClient);

/** Query key roots that `restoreRecent` loads at startup: lists and their counts, which pages show first. */
const RESTORE_ROOTS = ["repo-list", "list-extras", "repo-header", "dashboard"];
const RESTORE_MAX = 60;

/**
 * Reads the most recently fetched lists from IndexedDB into memory. Pages then render from memory on
 * the first frame, and other pages can borrow their rows (see `api/subjects.ts`). Call `apply` once
 * the user is known to be signed in.
 */
export function readRecent(): Promise<{ apply: () => void }> {
  const read = async () => {
    const prefixes = RESTORE_ROOTS.map((r) => `q-["${r}"`);
    const wanted = (await storedKeys(cacheDb)).filter((k): k is string => typeof k === "string" && prefixes.some((p) => k.startsWith(p)));
    const stored = (await getMany<PersistedQuery | undefined>(wanted, cacheDb)).filter(
      (q): q is PersistedQuery => !!q && q.buster === CACHE_VERSION && q.state.dataUpdatedAt > Date.now() - MAX_AGE_MS,
    );
    return stored.sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt).slice(0, RESTORE_MAX);
  };
  return read().then(
    (stored) => ({
      apply: () => {
        // Oldest first, so subject sync spreads the newest copies last.
        for (const q of [...stored].reverse()) {
          if (queryClient.getQueryData(q.queryKey) === undefined) queryClient.setQueryData(q.queryKey, q.state.data, { updatedAt: q.state.dataUpdatedAt });
        }
      },
    }),
    () => ({ apply: () => {} }),
  );
}

/** Empties the cache in memory and in IndexedDB. Requests in flight are cancelled, and their results never stored. */
export async function clearCache() {
  generation++;
  heldChanges.clear();
  await queryClient.cancelQueries();
  queryClient.clear();
  await clear(cacheDb);
}

/** Deletes persisted queries that are expired or from another `CACHE_VERSION`, reading one at a time. */
export async function collectCacheGarbage() {
  const cutoff = Date.now() - MAX_AGE_MS;
  await cacheDb("readwrite", (store) => {
    store.openCursor().onsuccess = function () {
      const cursor = this.result;
      if (!cursor) return;
      const q = cursor.value as PersistedQuery | undefined;
      if (q?.buster !== CACHE_VERSION || !(q.state?.dataUpdatedAt > cutoff)) cursor.delete();
      cursor.continue();
    };
    return promisifyRequest(store.transaction);
  });
}

/** Bytes used by this origin (cache, drafts, token), as reported by the browser. */
export async function storageUsage(): Promise<number | undefined> {
  return (await navigator.storage?.estimate?.())?.usage;
}

/** Writes a query's current in-memory state to IndexedDB, e.g. after an optimistic `setQueryData`. */
export function persistQueryData(key: QueryKey) {
  void persister.persistQueryByKey(key, queryClient).catch(() => {});
}

export function cachedData<T>(key: QueryKey): T | undefined {
  return queryClient.getQueryData<T>(key);
}

/**
 * Cheap freshness check for expensive queries. Runs `probe` (a small query returning a
 * version stamp like `updatedAt`) and returns the cached value when the stamp matches;
 * otherwise runs `load`. Cached values must carry the stamp as `stamp`. With nothing cached,
 * `load` starts while the probe is still in flight, so it can fetch before awaiting the stamp.
 *
 *   queryFn: () => probeThenLoad(key, () => fetchUpdatedAt(), async (stamp) => fetchAll(await stamp))
 */
export async function probeThenLoad<T extends { stamp: string }>(
  key: QueryKey,
  probe: () => Promise<string>,
  load: (stamp: Promise<string>) => Promise<T>,
): Promise<T> {
  const cached = queryClient.getQueryData<T>(key) ?? (await persistedData<T>(key));
  if (cached) {
    const stamp = await probe();
    if (stamp === cached.stamp) return cached;
    return load(Promise.resolve(stamp));
  }
  return load(probe());
}

/** Resolves when `query` stops fetching, after 15s, or when `signal` aborts. */
export function waitForIdle(query: Query, signal?: AbortSignal): Promise<void> {
  if (query.state.fetchStatus !== "fetching" || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      unsubscribe();
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const unsubscribe = queryClient.getQueryCache().subscribe((e) => {
      if (e.query === query && query.state.fetchStatus !== "fetching") done();
    });
    const timer = setTimeout(done, 15_000);
    signal?.addEventListener("abort", done, { once: true });
    if (query.state.fetchStatus !== "fetching") done();
  });
}

export async function persistedData<T>(key: QueryKey): Promise<T | undefined> {
  const stored = await get<PersistedQuery>(`q-${hashKey(key)}`, cacheDb).catch(() => undefined);
  if (!stored || stored.buster !== CACHE_VERSION) return undefined;
  return stored.state.data as T | undefined;
}
