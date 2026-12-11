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
import { gql, repoRestPath, rest } from "@/api/client";
import { gqlMutation, gqlQuery } from "@/api/operation";
import { keys } from "@/api/keys";
import { holdChange, queryClient } from "@/api/queryClient";
import type { ReactionGroup, ReviewComment, ReviewThread } from "@/api/types";
import { auth, type Viewer } from "@/auth/token";
import { patchSubject, setReaction } from "@/features/conversation/mutations";
import type { PullMeta } from "@/features/pull/api";

/** The viewer's unsubmitted review on a PR, visible and submittable on github.com too. */
export interface PendingReview {
  id: string;
  body: string;
  comments: { totalCount: number };
}

/** Everything the review UI needs about the viewer's relationship to a PR, fetched in one request. */
export interface PendingState {
  pullId: string;
  headRefOid: string;
  /** The viewer authored the PR, so GitHub rejects Approve and Request changes. */
  viewerDidAuthor: boolean;
  review: PendingReview | null;
}

export type ReviewEvent = "COMMENT" | "APPROVE" | "REQUEST_CHANGES";
export type DiffSide = "LEFT" | "RIGHT";

const PENDING_QUERY = gqlQuery("PendingReview", "$owner: String!, $repo: String!, $number: Int!", `
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        id headRefOid viewerDidAuthor
        reviews(states: PENDING, first: 20) { nodes { id body viewerDidAuthor comments { totalCount } } }
      }
    }
  `);

type PendingData = {
  repository: {
    pullRequest: {
      id: string;
      headRefOid: string;
      viewerDidAuthor: boolean;
      reviews: { nodes: (PendingReview & { viewerDidAuthor: boolean })[] };
    };
  };
};

export async function fetchPendingState(owner: string, repo: string, number: number): Promise<PendingState> {
  const pr = (await gql<PendingData>(PENDING_QUERY, { owner, repo, number })).repository.pullRequest;
  const mine = pr.reviews.nodes.find((r) => r.viewerDidAuthor);
  return {
    pullId: pr.id,
    headRefOid: pr.headRefOid,
    viewerDidAuthor: pr.viewerDidAuthor,
    review: mine ? { id: mine.id, body: mine.body, comments: mine.comments } : null,
  };
}

// Several components observe this query and mount at different times; a short staleTime
// keeps each mount from refetching. Mutations here invalidate it explicitly.
const PENDING_STALE_MS = 10_000;

export function usePendingState(owner: string, repo: string, number: number) {
  return useQuery({
    queryKey: keys.pendingReview(owner, repo, number),
    queryFn: () => fetchPendingState(owner, repo, number),
    staleTime: PENDING_STALE_MS,
  });
}

/** The viewer's pending review, or null when there is none. */
export function usePendingReview(owner: string, repo: string, number: number, enabled = true) {
  return useQuery({
    queryKey: keys.pendingReview(owner, repo, number),
    queryFn: () => fetchPendingState(owner, repo, number),
    select: selectReview,
    staleTime: PENDING_STALE_MS,
    enabled,
  });
}

const selectReview = (s: PendingState) => s.review;

/** Pending state from the cache when under `staleTime` ms old, else fetched, with held changes applied. */
async function pendingState(owner: string, repo: string, number: number, staleTime = 30_000): Promise<PendingState> {
  const queryKey = keys.pendingReview(owner, repo, number);
  const fetched = await queryClient.fetchQuery({ queryKey, queryFn: () => fetchPendingState(owner, repo, number), staleTime });
  return queryClient.getQueryData<PendingState>(queryKey) ?? fetched;
}

type ReviewKey = "reviewThreads" | "pendingReview" | "timeline" | "pull";

/** Keeps cached `PullMeta`'s thread count nonzero after creating a thread, so the refetch runs. */
function bumpThreadCount(owner: string, repo: string, number: number) {
  queryClient.setQueryData<{ reviewThreads?: { totalCount: number } }>(keys.pull(owner, repo, number), (p) =>
    p ? { ...p, reviewThreads: { totalCount: (p.reviewThreads?.totalCount ?? 0) + 1 } } : p,
  );
}

/** Invalidates the given per-PR queries (all of them by default). */
export function invalidateReview(owner: string, repo: string, number: number, which: ReviewKey[] = ["reviewThreads", "pendingReview", "timeline", "pull"]) {
  return Promise.all(which.map((k) => queryClient.invalidateQueries({ queryKey: keys[k](owner, repo, number) })));
}

export interface NewThreadInput {
  owner: string;
  repo: string;
  number: number;
  pullId: string;
  /** Commit the line numbers refer to; defaults to the PR head. */
  commitId?: string;
  path: string;
  body: string;
  subjectType: "LINE" | "FILE";
  line?: number;
  side?: DiffSide;
  startLine?: number;
  startSide?: DiffSide;
}

/**
 * Posts a new thread immediately. GitHub rejects this while the viewer has a pending
 * review on the PR ("one pending review per pull request"), so callers offer only
 * {@link addReviewComment} then.
 */
export async function addSingleComment(input: NewThreadInput): Promise<void> {
  const { owner, repo, number } = input;
  const { headRefOid, review } = await pendingState(owner, repo, number);
  if (review) throw new Error(`Failed to add a single comment to ${owner}/${repo}#${number}: you have a pending review, so add it to the review`);
  const multi = input.subjectType === "LINE" && input.startLine != null && input.startLine !== input.line;
  await rest(`${repoRestPath(owner, repo)}/pulls/${number}/comments`, {
    method: "POST",
    body: {
      body: input.body,
      commit_id: input.commitId ?? headRefOid,
      path: input.path,
      // REST rejects subject_type alongside line.
      ...(input.subjectType === "FILE" ? { subject_type: "file" } : { line: input.line, side: input.side ?? "RIGHT" }),
      ...(multi && { start_line: input.startLine, start_side: input.startSide ?? input.side ?? "RIGHT" }),
    },
  });
  bumpThreadCount(owner, repo, number);
  await invalidateReview(owner, repo, number, ["reviewThreads", "timeline"]);
}

const ADD_REVIEW = gqlMutation("AddPendingReview", "$pullId: ID!, $commitOID: GitObjectID", `
    addPullRequestReview(input: { pullRequestId: $pullId, commitOID: $commitOID }) { pullRequestReview { id body comments { totalCount } } }
  `);

const ADD_THREAD = gqlMutation("AddReviewThread", "$input: AddPullRequestReviewThreadInput!", `
    addPullRequestReviewThread(input: $input) { thread { id } }
  `);

// Pending review creations in flight, so concurrent comments share one review.
const creating = new Map<string, Promise<string>>();

/** Returns the viewer's pending review id, creating an empty pending review (at `commitId`, default head) when none exists. */
export function ensurePendingReview(owner: string, repo: string, number: number, pullId: string, commitId?: string): Promise<string> {
  const key = `${owner}/${repo}#${number}`;
  let p = creating.get(key);
  if (!p) {
    p = startPendingReview(owner, repo, number, pullId, commitId).finally(() => creating.delete(key));
    creating.set(key, p);
  }
  return p;
}

async function startPendingReview(owner: string, repo: string, number: number, pullId: string, commitId?: string): Promise<string> {
  let state = await pendingState(owner, repo, number);
  // Recheck before creating: a review started on github.com may not be cached yet.
  if (!state.review) state = await pendingState(owner, repo, number, 0);
  if (state.review) return state.review.id;
  const d = await gql<{ addPullRequestReview: { pullRequestReview: PendingReview } }>(ADD_REVIEW, { pullId, commitOID: commitId ?? null });
  const review = d.addPullRequestReview.pullRequestReview;
  // A read that lags behind the creation would offer to start another review.
  holdChange<PendingState>(keys.pendingReview(owner, repo, number), (s) => (s.review ? s : { ...s, review }));
  markReviewing(owner, repo, number, pullId, true);
  return review.id;
}

/** Starts or ends the viewer's 👀 for their pending review. Best effort: a failure here leaves the review itself alone. */
function markReviewing(owner: string, repo: string, number: number, pullId: string, reviewing: boolean) {
  // Ending fails when there's no 👀, as after a review submitted without one.
  void setReviewing(owner, repo, number, pullId, reviewing).catch((e) => reviewing && console.warn(e));
}

/**
 * Marks the viewer as reviewing a PR, or not, with their 👀 on its description, which GitGud reads as
 * "reviewing" until they submit a review. Shows the change on the cached PR at once. A pending review
 * adds and removes it on its own.
 */
export async function setReviewing(owner: string, repo: string, number: number, pullId: string, reviewing: boolean): Promise<void> {
  const viewer = auth.get().viewer;
  const at = new Date().toISOString();
  const release = viewer ? holdChange<PullMeta>(keys.pull(owner, repo, number), (p) => withEye(p, viewer, reviewing ? at : null)) : () => {};
  let groups: ReactionGroup[];
  try {
    // Re-adding gives the 👀 a fresh time, newer than the viewer's last review. Removing a missing one fails harmlessly.
    if (reviewing) await setReaction(pullId, "EYES", false).catch(() => null);
    groups = await setReaction(pullId, "EYES", reviewing);
  } catch (e) {
    release();
    throw new Error(`Failed to ${reviewing ? "add" : "remove"} your 👀 on ${owner}/${repo}#${number}: ${e instanceof Error ? e.message : e}`, { cause: e });
  }
  patchSubject("pull", owner, repo, number, () => ({ reactionGroups: groups }));
}

/** `p` with the viewer's 👀 added at `at`, or removed when `at` is null; `p` itself when it already shows that. */
function withEye(p: PullMeta, viewer: Viewer, at: string | null): PullMeta {
  const nodes = p.eyes?.nodes ?? [];
  const mine = nodes.find((e) => e.user?.login === viewer.login);
  if (at ? mine && mine.createdAt >= at : !mine) return p;
  const others = nodes.filter((e) => e.user?.login !== viewer.login);
  const user = { login: viewer.login, avatarUrl: viewer.avatarUrl, url: viewer.url };
  return { ...p, eyes: { nodes: at ? [...others, { user, createdAt: at }] : others } };
}

/** Adds a thread to the viewer's pending review, starting one if needed. */
export async function addReviewComment(input: NewThreadInput): Promise<void> {
  const { owner, repo, number } = input;
  const reviewId = await ensurePendingReview(owner, repo, number, input.pullId, input.commitId);
  const multi = input.subjectType === "LINE" && input.startLine != null && input.startLine !== input.line;
  await gql(ADD_THREAD, {
    input: {
      pullRequestReviewId: reviewId,
      path: input.path,
      body: input.body,
      subjectType: input.subjectType,
      ...(input.subjectType === "LINE" && { line: input.line, side: input.side ?? "RIGHT" }),
      ...(multi && { startLine: input.startLine, startSide: input.startSide ?? input.side ?? "RIGHT" }),
    },
  });
  bumpThreadCount(owner, repo, number);
  await invalidateReview(owner, repo, number, ["reviewThreads", "pendingReview", "timeline"]);
}

export interface SubmitReviewInput {
  owner: string;
  repo: string;
  number: number;
  pullId: string;
  event: ReviewEvent;
  body: string;
  /** The pending review to submit; without it a new review is created and submitted at once. */
  pendingId?: string | null;
}

const SUBMIT_PENDING = gqlMutation("SubmitReview", "$id: ID!, $event: PullRequestReviewEvent!, $body: String", `
    submitPullRequestReview(input: { pullRequestReviewId: $id, event: $event, body: $body }) { pullRequestReview { id } }
  `);

const ADD_SUBMITTED = gqlMutation("AddReview", "$pullId: ID!, $event: PullRequestReviewEvent!, $body: String", `
    addPullRequestReview(input: { pullRequestId: $pullId, event: $event, body: $body }) { pullRequestReview { id } }
  `);

export async function submitReview({ owner, repo, number, pullId, event, body, pendingId }: SubmitReviewInput): Promise<void> {
  if (pendingId) await gql(SUBMIT_PENDING, { id: pendingId, event, body });
  else await gql(ADD_SUBMITTED, { pullId, event, body });
  markReviewing(owner, repo, number, pullId, false);
  await settlePending(owner, repo, number, pendingId, (c) => ({ ...c, state: "SUBMITTED" }));
}

const DELETE_REVIEW = gqlMutation("DiscardReview", "$id: ID!", "deletePullRequestReview(input: { pullRequestReviewId: $id }) { clientMutationId }");

/** Deletes the pending review and every comment in it. */
export async function discardPendingReview(owner: string, repo: string, number: number, pullId: string, reviewId: string): Promise<void> {
  await gql(DELETE_REVIEW, { id: reviewId });
  markReviewing(owner, repo, number, pullId, false);
  await settlePending(owner, repo, number, reviewId, () => null);
}

/**
 * Applies a submit or discard of pending review `reviewId` to the cached pending state and comments,
 * holding it while GitHub's reads lag behind (`holdChange`), then refetches. The refetch waits a
 * moment so the timeline and PR it rereads are more likely to show the review.
 */
async function settlePending(owner: string, repo: string, number: number, reviewId: string | null | undefined, fn: (c: ReviewComment) => ReviewComment | null) {
  if (reviewId) {
    const pendingKey = keys.pendingReview(owner, repo, number);
    const threadsKey = keys.reviewThreads(owner, repo, number);
    // A fetch already in flight would flash the pending review again.
    await Promise.all([queryClient.cancelQueries({ queryKey: pendingKey }), queryClient.cancelQueries({ queryKey: threadsKey })]);
    holdChange<PendingState>(pendingKey, (s) => (s.review?.id === reviewId ? { ...s, review: null } : s));
    const settled = (c: ReviewComment) => c.state === "PENDING" && c.pullRequestReview?.id === reviewId;
    holdChange<ReviewThread[]>(threadsKey, (list) => {
      if (!list.some((t) => t.comments.nodes.some(settled))) return list;
      return list.flatMap((t) => {
        if (!t.comments.nodes.some(settled)) return [t];
        const nodes = t.comments.nodes.flatMap((c) => (settled(c) ? (fn(c) ?? []) : [c]));
        return nodes.length ? [{ ...t, comments: { totalCount: t.comments.totalCount - (t.comments.nodes.length - nodes.length), nodes } }] : [];
      });
    });
  }
  setTimeout(() => invalidateReview(owner, repo, number), SETTLE_MS);
}

const SETTLE_MS = 1500;
