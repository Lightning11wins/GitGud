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

// Pure timeline merge and freshness rules, kept free of the cache so they can be unit tested.
import type { ReactionGroup } from "@/api/types";
import type { ReviewItem, TimelineData, TimelineItem } from "./types";

/** Cached timelines older than this are refetched from scratch so edits by others show up. */
export const FULL_RELOAD_MS = 30 * 60_000;

/** References from other issues and commits don't change the subject's `updatedAt`, so a cached timeline resumes this often anyway. */
export const RECHECK_MS = 10 * 60_000;

/**
 * Item types GitHub can insert before the end of the timeline. Commits sort by commit date, not push
 * time, so a push can add them before the cached end cursor. Counted apart so a deletion can't hide one.
 */
export const MOVABLE_TYPENAMES = new Set(["PullRequestCommit", "PullRequestCommitCommentThread", "ReferencedEvent"]);

/** Appended events that can replace commits in place, leaving every count unchanged. */
const HISTORY_TYPENAMES = new Set(["HeadRefForcePushedEvent", "BaseRefForcePushedEvent", "BaseRefChangedEvent"]);

/** Matching items on GitHub: all of them, and those in `MOVABLE_TYPENAMES`. */
export interface TimelineCounts {
  total: number;
  movable: number;
}

/** Merges pages into `base` by id: known ids update in place, new ones append and are listed in `added`. */
export function createMerger(base: TimelineItem[]) {
  const items = [...base];
  const index = new Map(items.map((it, i) => [it.id, i]));
  const added: TimelineItem[] = [];
  return {
    items,
    added,
    add(nodes: TimelineItem[]) {
      for (const node of nodes) {
        const i = index.get(node.id);
        if (i === undefined) {
          index.set(node.id, items.length);
          items.push(node);
          added.push(node);
        } else items[i] = node;
      }
    },
  };
}

/**
 * False when GitHub's counts for a timeline loaded from the start disagree. Items hidden from the token
 * (e.g. mentions from repositories it can't read) make GitHub undercount and end pages early, so
 * `hasNextPage` can be false with items left.
 */
export function countsTrusted(counts: TimelineCounts | undefined, firstPageCount: number): boolean {
  return !counts || counts.total === firstPageCount;
}

/** True when `items` has as many items, and as many movable ones, as GitHub reports. */
export function countsMatch(items: TimelineItem[], counts: TimelineCounts): boolean {
  let movable = 0;
  for (const it of items) if (MOVABLE_TYPENAMES.has(it.__typename)) movable++;
  return items.length === counts.total && movable === counts.movable;
}

export interface ResumeResult {
  items: TimelineItem[];
  /** Items whose ids weren't cached. */
  added: TimelineItem[];
  endCursor: string | null;
  complete: boolean;
  counts: TimelineCounts;
}

/**
 * The timeline after resuming `cached` from its end cursor for a new `stamp`, or null when it must be
 * reloaded from scratch: something before the cursor was deleted or inserted, or commits were rewritten.
 */
export function resumed(cached: TimelineData, r: ResumeResult, stamp: string): TimelineData | null {
  if (r.added.some((it) => HISTORY_TYPENAMES.has(it.__typename))) return null;
  if (!r.complete) return { stamp: "", items: r.items, endCursor: r.endCursor, fullAt: cached.fullAt, edited: cached.edited };
  if (!countsMatch(r.items, r.counts)) return null;
  // A new stamp with nothing appended means an earlier item was edited.
  const edited = cached.edited || (r.endCursor === cached.endCursor && !!cached.stamp && stamp !== cached.stamp);
  return { stamp, items: r.items, endCursor: r.endCursor, fullAt: cached.fullAt, edited };
}

/** True when `cached` has edits to earlier items and is old enough to reload, even with an unchanged stamp. */
export function reloadDue(cached: TimelineData | undefined, now: number): boolean {
  return !!cached?.edited && now - cached.fullAt >= FULL_RELOAD_MS;
}

/** True when `cached` is complete but hasn't been checked for appended references in `RECHECK_MS`. */
export function recheckDue(cached: TimelineData | undefined, now: number): boolean {
  return !!cached?.stamp && !!cached.endCursor && now - (cached.checkedAt ?? cached.fullAt) >= RECHECK_MS;
}

/** Ids of timeline items whose reactions are rendered: comments and submitted reviews with a body. */
export function reactableIds(items: TimelineItem[]): string[] {
  const ids: string[] = [];
  for (const it of items) {
    if (it.id.startsWith("optimistic-")) continue;
    if (it.__typename === "IssueComment") ids.push(it.id);
    else if (it.__typename === "PullRequestReview" && (it as ReviewItem).state !== "PENDING" && (it as ReviewItem).body.trim().length > 0) ids.push(it.id);
  }
  return ids;
}

/** True when two reaction group lists have the same counts, viewer state, and reactor logins. */
export function sameReactionGroups(a: ReactionGroup[], b: ReactionGroup[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (x.content !== y.content || x.viewerHasReacted !== y.viewerHasReacted || x.reactors.totalCount !== y.reactors.totalCount) return false;
    const xn = x.reactors.nodes;
    const yn = y.reactors.nodes;
    if (xn.length !== yn.length) return false;
    for (let j = 0; j < xn.length; j++) if (xn[j]?.login !== yn[j]?.login) return false;
  }
  return true;
}

/** Applies `fresh` reactions to matching items, keeping unchanged items and the array identical. */
export function mergeReactions(items: TimelineItem[], fresh: ReadonlyMap<string, ReactionGroup[]>): TimelineItem[] {
  if (!fresh.size) return items;
  let changed = false;
  const next = items.map((it) => {
    const groups = fresh.get(it.id);
    if (!groups || !("reactionGroups" in it) || sameReactionGroups(it.reactionGroups, groups)) return it;
    changed = true;
    return { ...it, reactionGroups: groups };
  });
  return changed ? next : items;
}
