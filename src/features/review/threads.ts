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
import { gql, gqlAll, mapLimit, type PageInfo } from "@/api/client";
import { gqlQuery } from "@/api/operation";
import { keys } from "@/api/keys";
import { queryClient } from "@/api/queryClient";
import { REVIEW_COMMENT_FIELDS, REVIEW_THREAD_FIELDS, type ReviewComment, type ReviewThread } from "@/api/types";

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

type ThreadsData = {
  repository: { pullRequest: { reviewThreads: { pageInfo: PageInfo; nodes: (ReviewThread | null)[] } } };
};
type CommentsData = { node: { comments: { pageInfo: PageInfo; nodes: ReviewComment[] } } | null };

/** Every review thread on a PR, with every comment in each thread. */
export async function fetchReviewThreads(owner: string, repo: string, number: number): Promise<ReviewThread[]> {
  const threads = await gqlAll(async (after) => {
    const d = await gql<ThreadsData>(THREADS_QUERY, { owner, repo, number, after });
    const page = d.repository.pullRequest.reviewThreads;
    return { ...page, nodes: page.nodes.filter((t): t is ReviewThread => !!t) };
  });
  // Threads deleted between the list and their comments' pages.
  const deleted = new Set<string>();
  await mapLimit(
    threads.filter((t) => t.comments.totalCount > t.comments.nodes.length),
    COMMENT_FETCHES,
    async (t) => {
      t.comments.nodes = await gqlAll(async (after) => {
        const d = await gql<CommentsData>(THREAD_COMMENTS_QUERY, { id: t.id, after });
        if (d.node) return d.node.comments;
        deleted.add(t.id);
        return { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] };
      });
    },
  );
  return threads.filter((t) => !deleted.has(t.id));
}

export function prefetchReviewThreads(owner: string, repo: string, number: number) {
  return queryClient.prefetchQuery({ queryKey: keys.reviewThreads(owner, repo, number), queryFn: () => fetchReviewThreads(owner, repo, number), staleTime: 60_000 });
}

export function useReviewThreads(owner: string, repo: string, number: number) {
  return useQuery({
    queryKey: keys.reviewThreads(owner, repo, number),
    queryFn: () => fetchReviewThreads(owner, repo, number),
  });
}
