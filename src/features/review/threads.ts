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

import { useQuery } from "@tanstack/react-query";
import { gql, gqlAll, gqlPartial, mapLimit, type PageInfo } from "@/api/client";
import { gqlQuery } from "@/api/operation";
import { keys } from "@/api/keys";
import { queryClient, waitForIdle } from "@/api/queryClient";
import { REACTION_FIELDS, REVIEW_COMMENT_FIELDS, REVIEW_THREAD_FIELDS, type ReactionGroup, type ReviewComment, type ReviewThread } from "@/api/types";

/** A PR metadata query fetched this recently counts as fresh enough to skip loading 0 threads. */
const META_FRESH_MS = 10_000;
const REACTION_BATCH = 100;

const THREADS_QUERY = gqlQuery("ReviewThreads", "$owner: String!, $repo: String!, $number: Int!, $after: String", `
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        reviewThreads(first: 100, after: $after) {
          pageInfo { hasNextPage endCursor }
          nodes { ${REVIEW_THREAD_FIELDS} }
        }
      }
    }
  `);

const THREAD_COMMENTS_QUERY = gqlQuery("ReviewThreadComments", "$id: ID!, $after: String", `
    node(id: $id) {
      ... on PullRequestReviewThread {
        comments(first: 100, after: $after) {
          pageInfo { hasNextPage endCursor }
          nodes { ${REVIEW_COMMENT_FIELDS} }
        }
      }
    }
  `);

/** Threads whose remaining comments load at once, so a PR with many long threads doesn't trip GitHub's secondary rate limits. */
const COMMENT_FETCHES = 4;

const COMMENT_REACTIONS_QUERY = gqlQuery("ReviewCommentReactions", "$ids: [ID!]!", `
    nodes(ids: $ids) {
      ... on PullRequestReviewComment {
        id
        ${REACTION_FIELDS}
      }
    }
  `);

type ThreadsData = {
  repository: { pullRequest: { reviewThreads: { pageInfo: PageInfo; nodes: (ReviewThread | null)[] } } };
};
type CommentsData = { node: { comments: { pageInfo: PageInfo; nodes: ReviewComment[] } } | null };
type ReactionsData = { nodes: ({ id?: string; reactionGroups?: ReactionGroup[] } | null)[] };

async function hasNoThreads(owner: string, repo: string, number: number, signal?: AbortSignal): Promise<boolean> {
  // Let refetches triggered in the same tick (mount, focus, hover prefetch) start first.
  await new Promise((r) => setTimeout(r, 0));
  signal?.throwIfAborted();
  if (queryClient.getQueryData<{ review?: unknown }>(keys.pendingReview(owner, repo, number))?.review) return false;
  const query = queryClient.getQueryCache().find({ queryKey: keys.pull(owner, repo, number), exact: true });
  if (!query) return false;
  await waitForIdle(query, signal);
  signal?.throwIfAborted();
  const { status, data, dataUpdatedAt } = query.state as {
    status: string;
    data?: { reviewThreads?: { totalCount: number } };
    dataUpdatedAt: number;
  };
  return status === "success" && data?.reviewThreads?.totalCount === 0 && dataUpdatedAt > Date.now() - META_FRESH_MS;
}

function needsReactors(c: ReviewComment): boolean {
  return c.reactionGroups.some((g) => g.reactors.totalCount > (g.viewerHasReacted ? 1 : 0) && g.reactors.nodes.length === 0);
}

async function hydrateReactors(comments: ReviewComment[], signal?: AbortSignal): Promise<void> {
  if (!comments.length) return;
  const byId = new Map(comments.map((c) => [c.id, c]));
  const batches: string[][] = [];
  for (let i = 0; i < comments.length; i += REACTION_BATCH) batches.push(comments.slice(i, i + REACTION_BATCH).map((c) => c.id));
  await mapLimit(batches, 4, async (ids) => {
    const { data } = await gqlPartial<ReactionsData>(COMMENT_REACTIONS_QUERY, { ids }, { signal });
    for (const node of data.nodes) {
      if (!node?.id || !node.reactionGroups) continue;
      const comment = byId.get(node.id);
      if (comment) comment.reactionGroups = node.reactionGroups;
    }
  });
}

/** Every review thread on a PR, with every comment and reactor list in each thread. */
export async function fetchReviewThreads(owner: string, repo: string, number: number, signal?: AbortSignal): Promise<ReviewThread[]> {
  if (await hasNoThreads(owner, repo, number, signal)) return [];
  const threads = await gqlAll(async (after) => {
    const d = await gql<ThreadsData>(THREADS_QUERY, { owner, repo, number, after }, { signal });
    const page = d.repository.pullRequest.reviewThreads;
    return { ...page, nodes: page.nodes.filter((t): t is ReviewThread => !!t) };
  });
  for (const t of threads) {
    for (const c of t.comments.nodes) {
      for (const g of c.reactionGroups) g.reactors.nodes ??= [];
    }
  }
  const longThreads = threads.filter((t) => t.comments.totalCount > t.comments.nodes.length);
  const reactedComments = threads
    .filter((t) => t.comments.totalCount <= t.comments.nodes.length)
    .flatMap((t) => t.comments.nodes)
    .filter(needsReactors);
  // Threads deleted between the list and their comments' pages.
  const deleted = new Set<string>();
  await Promise.all([
    hydrateReactors(reactedComments, signal),
    mapLimit(longThreads, COMMENT_FETCHES, async (t) => {
      t.comments.nodes = await gqlAll(async (after) => {
        const d = await gql<CommentsData>(THREAD_COMMENTS_QUERY, { id: t.id, after }, { signal });
        if (d.node) return d.node.comments;
        deleted.add(t.id);
        return { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] };
      });
    }),
  ]);
  return threads.filter((t) => !deleted.has(t.id));
}

export function prefetchReviewThreads(owner: string, repo: string, number: number) {
  return queryClient.prefetchQuery({
    queryKey: keys.reviewThreads(owner, repo, number),
    queryFn: ({ signal }) => fetchReviewThreads(owner, repo, number, signal),
    staleTime: 60_000,
  });
}

export function useReviewThreads(owner: string, repo: string, number: number, enabled = true) {
  return useQuery({
    queryKey: keys.reviewThreads(owner, repo, number),
    queryFn: ({ signal }) => fetchReviewThreads(owner, repo, number, signal),
    enabled,
  });
}
