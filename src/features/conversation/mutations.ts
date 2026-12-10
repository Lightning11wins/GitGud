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

import { gql } from "@/api/client";
import { gqlMutation } from "@/api/operation";
import { keys } from "@/api/keys";
import type { Release } from "@/api/heldChanges";
import { holdChange, holdPatch, persistQueryData, queryClient } from "@/api/queryClient";
import type { SubjectKind } from "@/api/prefetch";
import { REACTION_FIELDS, type ReactionContent, type ReactionGroup, type SubjectMeta } from "@/api/types";
import { ISSUE_COMMENT_FIELDS } from "./queries";
import type { IssueCommentItem } from "./types";

export async function addComment(subjectId: string, body: string): Promise<IssueCommentItem> {
  const d = await gql<{ addComment: { commentEdge: { node: IssueCommentItem } } }>(
    gqlMutation("AddComment", "$id: ID!, $body: String!", `
      addComment(input: { subjectId: $id, body: $body }) { commentEdge { node { __typename ${ISSUE_COMMENT_FIELDS} } } }
    `),
    { id: subjectId, body },
  );
  return d.addComment.commentEdge.node;
}

export interface RenderedBody {
  body: string;
  bodyHTML: string;
  lastEditedAt?: string | null;
}

export async function updateComment(id: string, body: string): Promise<RenderedBody> {
  const d = await gql<{ updateIssueComment: { issueComment: RenderedBody } }>(
    gqlMutation("UpdateIssueComment", "$id: ID!, $body: String!", `
      updateIssueComment(input: { id: $id, body: $body }) { issueComment { body bodyHTML lastEditedAt } }
    `),
    { id, body },
  );
  return d.updateIssueComment.issueComment;
}

export async function deleteComment(id: string) {
  await gql(gqlMutation("DeleteIssueComment", "$id: ID!", "deleteIssueComment(input: { id: $id }) { clientMutationId }"), { id });
}

export async function updateReviewBody(id: string, body: string): Promise<RenderedBody> {
  const d = await gql<{ updatePullRequestReview: { pullRequestReview: RenderedBody } }>(
    gqlMutation("UpdateReview", "$id: ID!, $body: String!", `
      updatePullRequestReview(input: { pullRequestReviewId: $id, body: $body }) { pullRequestReview { body bodyHTML lastEditedAt } }
    `),
    { id, body },
  );
  return d.updatePullRequestReview.pullRequestReview;
}

export type MinimizeReason = "SPAM" | "ABUSE" | "OFF_TOPIC" | "OUTDATED" | "DUPLICATE" | "RESOLVED";

export async function setMinimized(id: string, minimize: boolean, reason: MinimizeReason = "OUTDATED") {
  if (minimize)
    await gql(gqlMutation("MinimizeComment", "$id: ID!, $c: ReportedContentClassifiers!", "minimizeComment(input: { subjectId: $id, classifier: $c }) { clientMutationId }"), { id, c: reason });
  else await gql(gqlMutation("UnminimizeComment", "$id: ID!", "unminimizeComment(input: { subjectId: $id }) { clientMutationId }"), { id });
}

const ADD_REACTION = gqlMutation("AddReaction", "$id: ID!, $content: ReactionContent!", `addReaction(input: { subjectId: $id, content: $content }) { ${REACTION_FIELDS} }`);
const REMOVE_REACTION = gqlMutation("RemoveReaction", "$id: ID!, $content: ReactionContent!", `removeReaction(input: { subjectId: $id, content: $content }) { ${REACTION_FIELDS} }`);

export async function setReaction(subjectId: string, content: ReactionContent, add: boolean): Promise<ReactionGroup[]> {
  if (add) {
    const d = await gql<{ addReaction: { reactionGroups: ReactionGroup[] } }>(ADD_REACTION, { id: subjectId, content });
    return d.addReaction.reactionGroups;
  }
  const d = await gql<{ removeReaction: { reactionGroups: ReactionGroup[] } }>(REMOVE_REACTION, { id: subjectId, content });
  return d.removeReaction.reactionGroups;
}

/** Per-subject toggle queue so quick clicks reach GitHub in order. */
const reactionQueues = new Map<string, { chain: Promise<void>; pending: number }>();

/** The cached reaction groups of one reactable, like a comment or a subject's description. */
export interface ReactionCache {
  /** Applies `fn` to the groups now and to every read while GitHub's reads lag behind a change. */
  hold(fn: (groups: ReactionGroup[]) => ReactionGroup[]): Release;
  /** Applies `fn` to the cached groups once. */
  update(fn: (groups: ReactionGroup[]) => ReactionGroup[]): void;
}

/**
 * Applies an optimistic reaction toggle at once and holds it while reads lag, runs the mutations for
 * `subjectId` in order, and writes GitHub's returned groups once the last queued toggle settles.
 */
export function toggleReaction(subjectId: string, content: ReactionContent, add: boolean, cache: ReactionCache) {
  const release = cache.hold((g) => applyReaction(g, content, add));
  const q = reactionQueues.get(subjectId) ?? { chain: Promise.resolve(), pending: 0 };
  q.pending++;
  q.chain = q.chain.then(async () => {
    try {
      const server = await setReaction(subjectId, content, add);
      if (q.pending === 1) cache.update(() => server);
    } catch {
      release();
      cache.update((g) => applyReaction(g, content, !add));
    } finally {
      q.pending--;
      if (q.pending === 0 && reactionQueues.get(subjectId) === q) reactionQueues.delete(subjectId);
    }
  });
  reactionQueues.set(subjectId, q);
}

/** Reaction groups after the viewer adds or removes `content`: `groups` itself when they already show it. */
export function applyReaction(groups: ReactionGroup[], content: ReactionContent, add: boolean): ReactionGroup[] {
  if ((groups.find((g) => g.content === content)?.viewerHasReacted ?? false) === add) return groups;
  const found = groups.some((g) => g.content === content);
  const list = found ? groups : [...groups, { content, viewerHasReacted: false, reactors: { totalCount: 0, nodes: [] } }];
  return list.map((g) =>
    g.content !== content || g.viewerHasReacted === add
      ? g
      : { ...g, viewerHasReacted: add, reactors: { ...g.reactors, totalCount: Math.max(0, g.reactors.totalCount + (add ? 1 : -1)) } },
  );
}

export async function updateSubjectBody(kind: SubjectKind, id: string, body: string): Promise<RenderedBody> {
  if (kind === "issue") {
    const d = await gql<{ updateIssue: { issue: RenderedBody } }>(
      gqlMutation("UpdateIssueBody", "$id: ID!, $body: String!", "updateIssue(input: { id: $id, body: $body }) { issue { body bodyHTML lastEditedAt } }"),
      { id, body },
    );
    return d.updateIssue.issue;
  }
  const d = await gql<{ updatePullRequest: { pullRequest: RenderedBody } }>(
    gqlMutation("UpdatePullBody", "$id: ID!, $body: String!", "updatePullRequest(input: { pullRequestId: $id, body: $body }) { pullRequest { body bodyHTML lastEditedAt } }"),
    { id, body },
  );
  return d.updatePullRequest.pullRequest;
}

export type CloseReason = "COMPLETED" | "NOT_PLANNED" | "DUPLICATE";

export async function closeIssue(id: string, reason: CloseReason, duplicateIssueId?: string) {
  await gql(
    gqlMutation("CloseIssue", "$id: ID!, $reason: IssueClosedStateReason, $dup: ID", `
      closeIssue(input: { issueId: $id, stateReason: $reason, duplicateIssueId: $dup }) { issue { id } }
    `),
    { id, reason, dup: duplicateIssueId ?? null },
  );
}

export async function reopenIssue(id: string) {
  await gql(gqlMutation("ReopenIssue", "$id: ID!", "reopenIssue(input: { issueId: $id }) { issue { id } }"), { id });
}

export async function closePull(id: string) {
  await gql(gqlMutation("ClosePullRequest", "$id: ID!", "closePullRequest(input: { pullRequestId: $id }) { pullRequest { id } }"), { id });
}

export async function reopenPull(id: string) {
  await gql(gqlMutation("ReopenPullRequest", "$id: ID!", "reopenPullRequest(input: { pullRequestId: $id }) { pullRequest { id } }"), { id });
}

export function subjectKey(kind: SubjectKind, owner: string, repo: string, number: number) {
  return kind === "issue" ? keys.issue(owner, repo, number) : keys.pull(owner, repo, number);
}

/**
 * Shows a change made from this tab on the cached issue/PR metadata, holding it while GitHub's reads
 * lag behind (`holdPatch`). Release the hold if the change fails.
 */
export function patchSubject(kind: SubjectKind, owner: string, repo: string, number: number, patch: (s: SubjectMeta) => Partial<SubjectMeta>): Release {
  const key = subjectKey(kind, owner, repo, number);
  const old = queryClient.getQueryData<SubjectMeta>(key);
  if (!old || !("id" in old)) return () => {};
  // An in-flight refetch started before this change would flash the old values.
  void queryClient.cancelQueries({ queryKey: key, exact: true });
  const release = holdPatch<SubjectMeta>(key, patch(old));
  persistQueryData(key);
  return release;
}

/** The reaction groups of an issue or PR's description. */
export function subjectReactions(kind: SubjectKind, owner: string, repo: string, number: number): ReactionCache {
  const key = subjectKey(kind, owner, repo, number);
  const apply = (fn: (groups: ReactionGroup[]) => ReactionGroup[]) => (s: SubjectMeta) => {
    const groups = fn(s.reactionGroups);
    return groups === s.reactionGroups ? s : { ...s, reactionGroups: groups };
  };
  return {
    hold: (fn) => holdChange<SubjectMeta>(key, apply(fn)),
    update: (fn) => {
      queryClient.setQueryData<SubjectMeta>(key, (s) => s && apply(fn)(s));
      persistQueryData(key);
    },
  };
}

/** Refetches the subject metadata and its timeline after a change. */
export function invalidateSubject(kind: SubjectKind, owner: string, repo: string, number: number) {
  queryClient.invalidateQueries({ queryKey: subjectKey(kind, owner, repo, number) });
  queryClient.invalidateQueries({ queryKey: keys.timeline(owner, repo, number) });
}
