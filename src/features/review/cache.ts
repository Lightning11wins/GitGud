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
import { persistQueryData, queryClient } from "@/api/queryClient";
import type { ReviewComment, ReviewThread } from "@/api/types";

interface PrRef {
  owner: string;
  repo: string;
  number: number;
}

/** Replaces one thread in the cached thread list and persists it; return null from `fn` to remove it. */
export async function patchThread({ owner, repo, number }: PrRef, threadId: string, fn: (t: ReviewThread) => ReviewThread | null) {
  const key = keys.reviewThreads(owner, repo, number);
  // A fetch already in flight would overwrite this edit with pre-mutation data.
  await queryClient.cancelQueries({ queryKey: key });
  queryClient.setQueryData<ReviewThread[]>(key, (list) => {
    if (!list) return list;
    const out: ReviewThread[] = [];
    for (const t of list) {
      if (t.id !== threadId) out.push(t);
      else {
        const next = fn(t);
        if (next) out.push(next);
      }
    }
    return out;
  });
  persistQueryData(key);
}

/** Replaces one comment in the cached thread list. */
export function patchComment(pr: PrRef, threadId: string, commentId: string, fn: (c: ReviewComment) => ReviewComment) {
  return patchThread(pr, threadId, (t) => ({
    ...t,
    comments: { ...t.comments, nodes: t.comments.nodes.map((c) => (c.id === commentId ? fn(c) : c)) },
  }));
}
