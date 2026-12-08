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

/** Shared GraphQL shapes used across features. Feature-specific shapes live with each feature. */

export interface Actor {
  /** "User", "Bot", "Mannequin", or "Organization". */
  __typename?: string;
  login: string;
  avatarUrl: string;
  url: string;
}

export interface User extends Actor {
  id: string;
  name?: string | null;
}

export interface Label {
  id: string;
  name: string;
  color: string;
  description?: string | null;
}

export interface Milestone {
  id: string;
  number: number;
  title: string;
  dueOn?: string | null;
  state?: "OPEN" | "CLOSED";
}

export interface IssueType {
  id: string;
  name: string;
  color: string;
  description?: string | null;
}

export type ReactionContent =
  | "THUMBS_UP"
  | "THUMBS_DOWN"
  | "LAUGH"
  | "HOORAY"
  | "CONFUSED"
  | "HEART"
  | "ROCKET"
  | "EYES";

export interface ReactionGroup {
  content: ReactionContent;
  viewerHasReacted: boolean;
  /** The first few reactors; `totalCount` counts them all. */
  reactors: { totalCount: number; nodes: ({ login?: string } | null)[] };
}

export const REACTION_FIELDS = `reactionGroups { content viewerHasReacted reactors(first: 10) { totalCount nodes { ... on Actor { login } } } }`;
export const REACTION_COUNT_FIELDS = `reactionGroups { content viewerHasReacted reactors { totalCount } }`;

export type IssueState = "OPEN" | "CLOSED";
export type IssueStateReason = "COMPLETED" | "NOT_PLANNED" | "DUPLICATE" | "REOPENED" | null;
export type PullState = "OPEN" | "CLOSED" | "MERGED";

/**
 * Fields every cached copy of an issue or PR carries, in list rows and on its own page. `api/subjects.ts`
 * spreads the newest copy's `SUBJECT_HEADER_KEYS` to the other copies, so a field added here and to
 * `SUBJECT_HEADER_FIELDS` stays consistent everywhere it shows.
 */
export interface SubjectHeader {
  __typename: "Issue" | "PullRequest";
  id: string;
  number: number;
  title: string;
  url: string;
  state: IssueState | PullState;
  createdAt: string;
  updatedAt: string;
  labels: { nodes: Label[] };
  assignees: { nodes: User[] };
  repository: { nameWithOwner: string };
  /** Issues only (`ISSUE_HEADER_FIELDS`). */
  stateReason?: IssueStateReason;
  /** PRs only (`PULL_HEADER_FIELDS`). */
  isDraft?: boolean;
}

/** The header fields that change over an issue or PR's life, which a copy takes from a newer one. */
export const SUBJECT_HEADER_KEYS = ["title", "state", "stateReason", "isDraft", "labels", "assignees"] as const;

/** Fields shared by issues and PRs: everything the header and metadata sidebar need. */
export interface SubjectMeta extends SubjectHeader {
  author: Actor | null;
  authorAssociation: string;
  body: string;
  bodyHTML: string;
  lastEditedAt: string | null;
  viewerCanUpdate: boolean;
  viewerDidAuthor: boolean;
  locked: boolean;
  milestone: Milestone | null;
  reactionGroups: ReactionGroup[];
  repository: { id: string; nameWithOwner: string; viewerPermission: RepoPermission | null };
  /** Issues only. */
  issueType?: IssueType | null;
}

export type RepoPermission = "ADMIN" | "MAINTAIN" | "WRITE" | "TRIAGE" | "READ";

export const ACTOR_FIELDS = `__typename login avatarUrl(size: 80) url`;

export const isBot = (a: { __typename?: string } | null | undefined) => a?.__typename === "Bot";

/** Selection set valid on both Issue and PullRequest, producing {@link SubjectHeader} with the issue or PR fields below. */
export const SUBJECT_HEADER_FIELDS = `
  __typename id number title url state createdAt updatedAt
  labels(first: 100) { nodes { id name color description } }
  assignees(first: 50) { nodes { id ${ACTOR_FIELDS} name } }
  repository { nameWithOwner }
`;
export const ISSUE_HEADER_FIELDS = `stateReason`;
export const PULL_HEADER_FIELDS = `isDraft`;

/** Selection set valid on both Issue and PullRequest, producing {@link SubjectMeta}. */
export const SUBJECT_META_FIELDS = `
  ${SUBJECT_HEADER_FIELDS}
  body bodyHTML lastEditedAt viewerCanUpdate viewerDidAuthor locked
  author { ${ACTOR_FIELDS} } authorAssociation
  milestone { id number title dueOn state }
  ${REACTION_FIELDS}
  repository { id nameWithOwner viewerPermission }
`;

export const ISSUE_ONLY_FIELDS = `${ISSUE_HEADER_FIELDS} issueType { id name color description }`;

export function canWrite(perm: RepoPermission | null | undefined): boolean {
  return perm === "ADMIN" || perm === "MAINTAIN" || perm === "WRITE";
}

export function canTriage(perm: RepoPermission | null | undefined): boolean {
  return canWrite(perm) || perm === "TRIAGE";
}

/**
 * A review thread on a PR diff, shared by the conversation timeline and the Files tab.
 * Query with {@link REVIEW_THREAD_FIELDS}.
 */
export interface ReviewThread {
  id: string;
  path: string;
  line: number | null;
  originalLine: number | null;
  startLine: number | null;
  originalStartLine: number | null;
  diffSide: "LEFT" | "RIGHT";
  startDiffSide: "LEFT" | "RIGHT" | null;
  isResolved: boolean;
  isOutdated: boolean;
  isCollapsed: boolean;
  subjectType: "LINE" | "FILE";
  viewerCanResolve: boolean;
  viewerCanUnresolve: boolean;
  viewerCanReply: boolean;
  resolvedBy: Actor | null;
  comments: { totalCount: number; nodes: ReviewComment[] };
}

export interface ReviewComment {
  id: string;
  databaseId: number;
  author: Actor | null;
  authorAssociation: string;
  body: string;
  bodyHTML: string;
  createdAt: string;
  lastEditedAt: string | null;
  url: string;
  diffHunk: string;
  state: "PENDING" | "SUBMITTED";
  isMinimized: boolean;
  minimizedReason: string | null;
  viewerCanUpdate: boolean;
  viewerCanDelete: boolean;
  viewerCanReact: boolean;
  reactionGroups: ReactionGroup[];
  pullRequestReview: { id: string; state: string } | null;
  replyTo: { id: string } | null;
}

const REVIEW_COMMENT_BASE_FIELDS = `
  id databaseId author { ${ACTOR_FIELDS} } authorAssociation body bodyHTML createdAt lastEditedAt url
  diffHunk state isMinimized minimizedReason viewerCanUpdate viewerCanDelete viewerCanReact
  pullRequestReview { id state }
  replyTo { id }
`;

export const REVIEW_COMMENT_FIELDS = `
  ${REVIEW_COMMENT_BASE_FIELDS}
  ${REACTION_FIELDS}
`;

/**
 * Review thread fields with the first 100 comments and reaction counts without reactor logins.
 * Selecting `reactors(first:)` here multiplies by threads and comments, so callers fetch reactor
 * logins separately for comments with reactions from others.
 */
export const REVIEW_THREAD_FIELDS = `
  id path line originalLine startLine originalStartLine diffSide startDiffSide
  isResolved isOutdated isCollapsed subjectType viewerCanResolve viewerCanUnresolve viewerCanReply
  resolvedBy { ${ACTOR_FIELDS} }
  comments(first: 100) { totalCount nodes { ${REVIEW_COMMENT_BASE_FIELDS} ${REACTION_COUNT_FIELDS} } }
`;
