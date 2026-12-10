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

import { keys } from "@/api/keys";
import { sameData, type Release } from "@/api/heldChanges";
import { holdChange, persistQueryData, queryClient } from "@/api/queryClient";
import type { ReviewComment, ReviewThread } from "@/api/types";

interface PrRef {
  owner: string;
  repo: string;
  number: number;
}

/**
 * Shows a change made from this tab to one cached thread and persists it; return null from `fn` to
 * remove the thread. Reads whose copy of the thread still has the changed fields' old values lag
 * behind the change and get it too, for a while (`holdChange`). Release the hold if the change fails.
 */
export async function patchThread({ owner, repo, number }: PrRef, threadId: string, fn: (t: ReviewThread) => ReviewThread | null): Promise<Release> {
  const key = keys.reviewThreads(owner, repo, number);
  // A fetch already in flight would flash the old values.
  await queryClient.cancelQueries({ queryKey: key });
  const old = queryClient.getQueryData<ReviewThread[]>(key)?.find((t) => t.id === threadId);
  if (!old) return () => {};
  const next = fn(old);
  const fields = (Object.keys({ ...old, ...next }) as (keyof ReviewThread)[]).filter((k) => !next || JSON.stringify(next[k]) !== JSON.stringify(old[k]));
  const lags = (t: ReviewThread) => t.id === threadId && fields.every((k) => sameData(t[k], old[k]));
  const release = holdChange<ReviewThread[]>(key, (list) => {
    if (!list.some(lags)) return list;
    return list.flatMap((t) => (!lags(t) ? [t] : next ? [{ ...t, ...Object.fromEntries(fields.map((k) => [k, next[k]])) }] : []));
  });
  persistQueryData(key);
  return release;
}

/** Replaces one comment in the cached thread list. */
export function patchComment(pr: PrRef, threadId: string, commentId: string, fn: (c: ReviewComment) => ReviewComment) {
  return patchThread(pr, threadId, (t) => ({
    ...t,
    comments: { ...t.comments, nodes: t.comments.nodes.map((c) => (c.id === commentId ? fn(c) : c)) },
  }));
}
