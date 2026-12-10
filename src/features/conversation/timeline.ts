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

import { hashKey, useQuery, type QueryKey } from "@tanstack/react-query";
import { GitHubError, gql, gqlPartial, mapLimit, type PageInfo } from "@/api/client";
import { keys } from "@/api/keys";
import { sameData, type Release } from "@/api/heldChanges";
import { FRESH_MS, holdChange, persistedData, persistQueryData, queryClient, waitForIdle } from "@/api/queryClient";
import { onEraseLocalData } from "@/auth/token";
import type { SubjectKind } from "@/api/prefetch";
import type { ReactionGroup } from "@/api/types";
import type { ReactionCache } from "./mutations";
import * as q from "./queries";
import { countsTrusted, createMerger, FULL_RELOAD_MS, mergeReactions, reactableIds, recheckDue, reloadDue, resumed, type TimelineCounts } from "./timelineMerge";
import type { TimelineData, TimelineItem } from "./types";
/** A subject meta query fetched this recently counts as a fresh probe. */
const META_FRESH_MS = 10_000;

/** Timeline items per request; the API maximum. */
const PAGE_SIZE = 100;
/** Max ids GitHub accepts in one `nodes(ids:)` call. */
const REACTIONS_CHUNK = 100;
/** Concurrent page requests once the item count is known. */
const PARALLEL = 8;

/** Local edits per timeline key, so loads that started before an edit stop writing. */
const editGen = new Map<string, number>();

interface Page {
  nodes: TimelineItem[];
  pageInfo: PageInfo;
  /** Matching items after the `after` cursor. */
  filteredCount: number;
}

interface PageResult {
  page: Page;
  /** Matching items in the whole timeline, when requested. */
  counts?: TimelineCounts;
}

type Count = { filteredCount: number } | null;
type TimelineHolder = { timelineItems: Page; total?: Count; movable?: Count } | null;

interface Subject {
  kind: SubjectKind;
  owner: string;
  repo: string;
  number: number;
  signal?: AbortSignal;
}

/** False once GitHub refuses project events for lacking the read:project scope (classic tokens). */
let projectsReadable = true;
onEraseLocalData(() => (projectsReadable = true));

function isProjectScopeError(e: unknown): boolean {
  return e instanceof GitHubError && e.message.includes("read:project");
}

async function fetchPage(subject: Subject, after: string | null, skip: number, withTotal: boolean): Promise<PageResult> {
  try {
    return await fetchPageWith(subject, after, skip, withTotal, projectsReadable);
  } catch (e) {
    if (!projectsReadable || !isProjectScopeError(e)) throw e;
    projectsReadable = false;
    return fetchPageWith(subject, after, skip, withTotal, false);
  }
}

async function fetchPageWith(
  { kind, owner, repo, number, signal }: Subject,
  after: string | null,
  skip: number,
  withTotal: boolean,
  projects: boolean,
): Promise<PageResult> {
  signal?.throwIfAborted();
  const vars = { owner, repo, number, after, skip: skip || null, withTotal };
  let holder: TimelineHolder;
  if (kind === "issue") {
    const query = projects ? q.ISSUE_TIMELINE_QUERY : q.ISSUE_TIMELINE_QUERY_NO_PROJECTS;
    const types = projects ? q.ISSUE_ITEM_TYPES : q.ISSUE_ITEM_TYPES_NO_PROJECTS;
    const d = await gql<{ repository: { issue: TimelineHolder } }>(query, { ...vars, types }, { signal });
    holder = d.repository.issue;
  } else {
    const query = projects ? q.PULL_TIMELINE_QUERY : q.PULL_TIMELINE_QUERY_NO_PROJECTS;
    const types = projects ? q.PULL_ITEM_TYPES : q.PULL_ITEM_TYPES_NO_PROJECTS;
    const d = await gql<{ repository: { pullRequest: TimelineHolder } }>(query, { ...vars, types }, { signal });
    holder = d.repository.pullRequest;
  }
  if (!holder) throw new Error(`Failed to load the timeline: ${owner}/${repo}#${number} is not ${kind === "issue" ? "an issue" : "a pull request"}`);
  const counts = holder.total && holder.movable ? { total: holder.total.filteredCount, movable: holder.movable.filteredCount } : undefined;
  return { page: holder.timelineItems, counts };
}

interface FetchResult {
  items: TimelineItem[];
  /** Items whose ids weren't in `base`. */
  added: TimelineItem[];
  endCursor: string | null;
  complete: boolean;
  counts: TimelineCounts;
}

/**
 * Fetches every item after `base` (or from the start), up to `maxPages()` pages, merging by id. The
 * first page reveals the count, so the rest are fetched in parallel by offset from its cursor.
 * Progress is reported in order.
 */
async function fetchItems(
  subject: Subject,
  base: TimelineData | null,
  maxPages: () => number,
  onProgress: (items: TimelineItem[], endCursor: string | null) => void,
): Promise<FetchResult> {
  const { items, added, add: merge } = createMerger(base?.items ?? []);
  const add = (page: Page) => merge(page.nodes);

  const first = await fetchPage(subject, base?.endCursor ?? null, 0, true);
  const trusted = !!base || countsTrusted(first.counts, first.page.filteredCount);
  let last = first.page;
  let endCursor = last.pageInfo.endCursor ?? base?.endCursor ?? null;
  let pages = 1;
  add(last);
  onProgress(items, endCursor);

  const from = last.pageInfo.endCursor;
  const count = last.pageInfo.hasNextPage ? Math.min(Math.ceil((last.filteredCount - last.nodes.length) / PAGE_SIZE), maxPages() - pages) : 0;
  if (count > 0) {
    const results: Page[] = [];
    let next = 0;
    let merged = 0;
    const worker = async () => {
      while (next < count) {
        const i = next++;
        results[i] = (await fetchPage(subject, from, i * PAGE_SIZE, false)).page;
        if (merged !== i) continue;
        while (results[merged]) {
          last = results[merged++];
          add(last);
          endCursor = last.pageInfo.endCursor ?? endCursor;
        }
        onProgress(items, endCursor);
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL, count) }, worker));
    pages += count;
  }

  // Items added while loading, or a stale count: continue by cursor. Untrusted counts continue until an empty page.
  while ((last.pageInfo.hasNextPage || (!trusted && last.nodes.length > 0)) && pages < maxPages()) {
    last = (await fetchPage(subject, endCursor, 0, false)).page;
    pages++;
    add(last);
    endCursor = last.pageInfo.endCursor ?? endCursor;
    onProgress(items, endCursor);
  }
  const counts = first.counts ?? { total: items.length, movable: 0 };
  return { items, added, endCursor, complete: !last.pageInfo.hasNextPage && (trusted || !last.nodes.length), counts };
}

type ReactionNode = { id: string; reactionGroups?: ReactionGroup[] } | null;

/** Fetches current `reactionGroups` for `ids`, ignoring nodes deleted on GitHub. */
async function fetchReactions(ids: string[], signal?: AbortSignal): Promise<Map<string, ReactionGroup[]>> {
  const fresh = new Map<string, ReactionGroup[]>();
  if (!ids.length) return fresh;
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += REACTIONS_CHUNK) chunks.push(ids.slice(i, i + REACTIONS_CHUNK));
  const pages = await mapLimit(chunks, PARALLEL, async (chunk) => {
    const { data, errors } = await gqlPartial<{ nodes: ReactionNode[] }>(q.TIMELINE_REACTIONS_QUERY, { ids: chunk }, { signal });
    const unexpected = errors.filter((e) => e.type !== "NOT_FOUND");
    if (unexpected.length) {
      throw new GitHubError(`Failed to run GraphQL ${q.TIMELINE_REACTIONS_QUERY.name}: ${unexpected.map((e) => e.message).join("; ")}`, 200, unexpected);
    }
    return data?.nodes ?? [];
  });
  for (const nodes of pages) {
    for (const node of nodes) {
      if (node?.id && node.reactionGroups) fresh.set(node.id, node.reactionGroups);
    }
  }
  return fresh;
}

/** Refreshes reactions for `ids` on `data`, keeping any local edit made while the request was in flight. */
async function withFreshReactions(key: QueryKey, data: TimelineData, ids: string[], signal?: AbortSignal): Promise<TimelineData> {
  if (!ids.length) return data;
  const gen = editGen.get(hashKey(key));
  const fresh = await fetchReactions(ids, signal);
  if (editGen.get(hashKey(key)) !== gen) return queryClient.getQueryData<TimelineData>(key) ?? data;
  const items = mergeReactions(data.items, fresh);
  return items === data.items ? data : { ...data, items };
}

/**
 * Loads the timeline for a new `stamp`, or for a `recheck` of an unchanged one. A cached timeline that
 * fits in one page reloads whole, which costs the same as resuming and catches items GitHub inserted
 * before the cursor. A longer one resumes after its end cursor when the cache is recent or rechecked,
 * refreshes reactions on its cached items, and falls back to a full reload when the item counts don't
 * add up (e.g. deletions).
 */
async function loadTimeline(subject: Subject, stamp: string, maxPages: () => number, recheck = false, cached?: TimelineData): Promise<TimelineData> {
  const key = keys.timeline(subject.owner, subject.repo, subject.number);
  cached ??= queryClient.getQueryData<TimelineData>(key);
  const startedAt = Date.now();
  const gen = editGen.get(hashKey(key));
  const onProgress = (items: TimelineItem[], endCursor: string | null) => {
    // A local edit cancelled this load; its pages would overwrite the edit.
    if (editGen.get(hashKey(key)) !== gen) return;
    const current = queryClient.getQueryData<TimelineData>(key);
    if (current && current.items.length > items.length) return;
    // A refresh of a complete timeline keeps its stamp so no loading line flashes.
    queryClient.setQueryData<TimelineData>(key, {
      stamp: current?.stamp ?? "",
      items: [...items],
      endCursor,
      fullAt: current?.fullAt ?? startedAt,
      checkedAt: current?.checkedAt,
      edited: current?.edited,
    });
  };
  if (cached?.endCursor && cached.items.length >= PAGE_SIZE && (recheck || startedAt - cached.fullAt < FULL_RELOAD_MS)) {
    const next = resumed(cached, await fetchItems(subject, cached, maxPages, onProgress), stamp);
    if (next) {
      // Skip refreshing reactions on an incomplete first page just prefetched seconds ago.
      const reused = cached.stamp || startedAt - cached.fullAt >= META_FRESH_MS ? reactableIds(cached.items) : [];
      return withFreshReactions(key, { ...next, checkedAt: startedAt }, reused, subject.signal);
    }
    // Progress may have moved the cursor past the change, so a failed reload must not resume.
    queryClient.setQueryData<TimelineData>(key, (d) => d && { ...d, fullAt: 0 });
  }
  const r = await fetchItems(subject, null, maxPages, onProgress);
  return { stamp: r.complete ? stamp : "", items: r.items, endCursor: r.endCursor, fullAt: startedAt, checkedAt: startedAt };
}

function metaKey(kind: SubjectKind, owner: string, repo: string, number: number) {
  return kind === "issue" ? keys.issue(owner, repo, number) : keys.pull(owner, repo, number);
}

/**
 * The subject's `updatedAt`. Reuses the page's own metadata request when it is in flight or just
 * finished, so an unchanged thread costs no extra request; otherwise runs a 1-point probe.
 */
async function subjectStamp({ kind, owner, repo, number, signal }: Subject): Promise<string> {
  // Let refetches triggered in the same tick (focus, invalidation) start first.
  await new Promise((r) => setTimeout(r, 0));
  const query = queryClient.getQueryCache().find({ queryKey: metaKey(kind, owner, repo, number), exact: true });
  if (query) {
    await waitForIdle(query, signal);
    const { data, dataUpdatedAt } = query.state as { data?: { updatedAt?: string }; dataUpdatedAt: number };
    if (data?.updatedAt && dataUpdatedAt > Date.now() - META_FRESH_MS) return data.updatedAt;
  }
  const d = await gql<{ repository: { issueOrPullRequest: { updatedAt: string } | null } }>(q.SUBJECT_STAMP_QUERY, { owner, repo, number }, { signal });
  return d.repository.issueOrPullRequest?.updatedAt ?? "";
}

/** Loads the whole timeline, or `unwatched` pages unless a component watches it by the time they arrive. */
async function timelineQueryFn(subject: Subject, unwatched = Infinity): Promise<TimelineData> {
  const key = keys.timeline(subject.owner, subject.repo, subject.number);
  const maxPages = () => (queryClient.getQueryCache().find({ queryKey: key, exact: true })?.getObserversCount() ? Infinity : unwatched);
  const probe = () => subjectStamp(subject);
  const cached = queryClient.getQueryData<TimelineData>(key) ?? (await persistedData<TimelineData>(key));
  const now = Date.now();
  if (reloadDue(cached, now)) return loadTimeline(subject, await probe(), maxPages, false, cached);
  if (recheckDue(cached, now)) {
    const stamp = await probe();
    return loadTimeline(subject, stamp, maxPages, stamp === cached!.stamp, cached);
  }
  if (cached) {
    const stamp = await probe();
    // Reactions don't change GitHub's `updatedAt`, so refresh them even when the stamp matches.
    if (cached.stamp && stamp === cached.stamp) return withFreshReactions(key, cached, reactableIds(cached.items), subject.signal);
    return loadTimeline(subject, stamp, maxPages, false, cached);
  }
  return loadTimeline(subject, await probe(), maxPages, false, undefined);
}

export function useTimeline(kind: SubjectKind, owner: string, repo: string, number: number) {
  return useQuery({
    queryKey: keys.timeline(owner, repo, number),
    queryFn: ({ signal }) => timelineQueryFn({ kind, owner, repo, number, signal }),
    // A partial timeline, like a prefetched first page, resumes on mount.
    staleTime: (query) => (query.state.data?.stamp === "" ? 0 : FRESH_MS),
  });
}

/** Warms the first page of a timeline; opening the page loads the rest. */
export function prefetchTimeline(kind: SubjectKind, owner: string, repo: string, number: number) {
  return queryClient.prefetchQuery({
    queryKey: keys.timeline(owner, repo, number),
    queryFn: ({ signal }) => timelineQueryFn({ kind, owner, repo, number, signal }, 1),
    staleTime: 60_000,
  });
}

/** Cancels in-flight loads of the timeline at `key`, whose pages would overwrite a local edit. */
function cancelLoads(key: QueryKey) {
  editGen.set(hashKey(key), (editGen.get(hashKey(key)) ?? 0) + 1);
  void queryClient.cancelQueries({ queryKey: key, exact: true });
}

/** Applies `fn` to the cached timeline once, if any, cancelling an in-flight load that would overwrite it. */
export function updateTimeline(owner: string, repo: string, number: number, fn: (items: TimelineItem[]) => TimelineItem[]) {
  const key = keys.timeline(owner, repo, number);
  if (!queryClient.getQueryData(key)) return;
  cancelLoads(key);
  queryClient.setQueryData<TimelineData>(key, (old) => old && { ...old, items: fn(old.items) });
  // The probe skips reloads while the stamp is unchanged, so the stored copy must include local edits.
  persistQueryData(key);
}

/**
 * Applies `fn` to the timeline's items now and to every load while GitHub's reads lag behind a change
 * made from this tab (`holdChange`). `fn` returns `items` itself when they already show the change.
 */
function holdTimeline(owner: string, repo: string, number: number, fn: (items: TimelineItem[]) => TimelineItem[]): Release {
  const key = keys.timeline(owner, repo, number);
  cancelLoads(key);
  return holdChange<TimelineData>(key, (data) => {
    const items = fn(data.items);
    return items === data.items ? data : { ...data, items };
  });
}

/** Holds a posted item in the timeline, appending it to loads that lack it. */
export function holdAddedItem(owner: string, repo: string, number: number, item: TimelineItem): Release {
  return holdTimeline(owner, repo, number, (items) => (items.some((it) => it.id === item.id) ? items : [...items, item]));
}

/** Holds the deletion of item `id`, removing it from loads that still have it. */
export function holdDeletedItem(owner: string, repo: string, number: number, id: string): Release {
  return holdTimeline(owner, repo, number, (items) => (items.some((it) => it.id === id) ? items.filter((it) => it.id !== id) : items));
}

/**
 * Holds new values for fields of item `id`. Loads whose fields still equal the values cached now get
 * `patch`. Does nothing when the item isn't cached.
 */
export function holdItemPatch<T extends TimelineItem>(owner: string, repo: string, number: number, id: string, patch: Partial<T>): Release {
  const cached = queryClient.getQueryData<TimelineData>(keys.timeline(owner, repo, number))?.items.find((it) => it.id === id) as T | undefined;
  if (!cached) return () => {};
  const fields = Object.keys(patch) as (keyof T)[];
  const before = fields.map((k) => cached[k]);
  return holdTimeline(owner, repo, number, (items) => {
    const i = items.findIndex((it) => it.id === id);
    if (i < 0 || !fields.every((k, j) => sameData((items[i] as T)[k], before[j]))) return items;
    return items.with(i, { ...items[i], ...patch });
  });
}

/** The reaction groups of timeline item `id`. */
export function itemReactions(owner: string, repo: string, number: number, id: string): ReactionCache {
  const apply = (fn: (groups: ReactionGroup[]) => ReactionGroup[]) => (items: TimelineItem[]) => {
    const i = items.findIndex((it) => it.id === id);
    const item = items[i];
    if (!item || !("reactionGroups" in item)) return items;
    const groups = fn(item.reactionGroups);
    return groups === item.reactionGroups ? items : items.with(i, { ...item, reactionGroups: groups });
  };
  return {
    hold: (fn) => holdTimeline(owner, repo, number, apply(fn)),
    update: (fn) => updateTimeline(owner, repo, number, apply(fn)),
  };
}
