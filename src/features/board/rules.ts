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

import { reviewersOf } from "@/features/review/reviewing";

/** A user, bot, or team a pull request can wait on. Teams' `login` is their `org/slug`. */
export interface Party {
  login: string;
  avatarUrl: string;
  isTeam?: boolean;
  isBot?: boolean;
}

export interface FactReview {
  author: Party;
  state: "APPROVED" | "CHANGES_REQUESTED" | "COMMENTED" | "DISMISSED" | "PENDING";
  submittedAt: string;
}

/** An unresolved review thread: who opened it, who posted last, and who gave that comment a 👍. */
export interface FactThread {
  opener: Party | null;
  /** `thumbsUp` lists the logins of the first 10 users who reacted 👍. */
  last: { author: Party | null; createdAt: string; pending: boolean; thumbsUp: string[] };
}

/** What the board knows about an open pull request, besides its list row. */
export interface PullFacts {
  author: Party | null;
  isDraft: boolean;
  createdAt: string;
  /** When the PR last became a draft or left draft. */
  draftChangedAt: string | null;
  lastCommitAt: string | null;
  /** The head commit's check rollup state, like "SUCCESS" or "FAILURE". */
  checks: string | null;
  /** The head commit's failing checks and statuses, with each check run's title; null when they couldn't be listed. */
  failingChecks: { name: string; title: string | null }[] | null;
  conflicting: boolean;
  reviewDecision: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null;
  /** Outstanding review requests, with when each was last made. */
  requests: { reviewer: Party; requestedAt: string | null }[];
  /** Each reviewer's latest submitted review of any kind. */
  latestReviews: FactReview[];
  /** Each reviewer's latest approval or change request. */
  opinions: FactReview[];
  /** 👀 reactions on the description. */
  eyes: { user: Party; createdAt: string }[];
  threads: FactThread[];
  /** The author's latest comment in the conversation, among the last few comments. */
  authorCommentAt: string | null;
  /** When the signed-in user started the unsubmitted review they have on the PR. */
  pendingReviewAt: string | null;
}

export type Reason =
  | "draft"
  | "review-requested"
  | "reviewing"
  | "unsubmitted-review"
  | "threads"
  | "replies"
  | "changes-requested"
  | "re-review"
  | "checks-failing"
  | "conflicts"
  | "dependencies"
  | "approved"
  | "needs-approval"
  | "needs-reviewer"
  | "author";

/** A PR another one depends on. `repo` is `owner/name` when it's in another repo. */
export interface Dependency {
  repo?: string;
  number: number;
}

/**
 * One party a PR waits on, why, and since when. `count` is the number of threads for `threads` and `replies`.
 * `dependencies` waits have no party, and `deps` lists the PRs they wait on (empty when none could be read).
 */
export interface Wait {
  party: Party | null;
  reason: Reason;
  since: string;
  count?: number;
  deps?: Dependency[];
}

const latest = (...times: (string | null | undefined)[]) => times.reduce<string | null>((a, b) => (b && (!a || b > a) ? b : a), null);

/** Dependency references in a check title: `#N` or `owner/repo#N`. */
const DEPENDENCY_REF = /(?:\b([\w.-]+\/[\w.-]+))?#(\d+)\b/g;

/**
 * The PRs `f` waits on when any of `dependencyChecks` fails, read from those checks' titles,
 * like "Depends on #97 owner/repo#3"; else null.
 */
export function dependenciesOf(f: PullFacts, dependencyChecks: string[]): Dependency[] | null {
  const failing = f.failingChecks?.filter((c) => dependencyChecks.includes(c.name));
  if (!failing?.length) return null;
  const deps = new Map<string, Dependency>();
  for (const c of failing) {
    for (const [, repo, n] of (c.title ?? "").matchAll(DEPENDENCY_REF)) deps.set(`${repo ?? ""}#${n}`, { ...(repo && { repo }), number: Number(n) });
  }
  return [...deps.values()];
}

/**
 * Who a PR waits on and why. `me` is the signed-in user, whose unsubmitted review (`pendingReviewAt`)
 * only they can see. Rules, in order: a draft waits on its author alone. Then it waits on requested
 * reviewers, anyone reviewing (a 👀 on the description newer than their last review), whoever didn't
 * post last in each unresolved thread (the author's 👍 on the last comment counts as their reply), reviewers who requested changes (or the author, until they push
 * or comment), and the author for failing checks or conflicts. When none of those apply, it waits on
 * every approver except bots to merge it, or else on the author. An unsubmitted review by `me` on their
 * own PR also waits on them, whatever else the PR waits on.
 *
 * A failing dependency check (see `dependenciesOf`) means the PR waits on its dependencies, never on the
 * author for checks. When nothing else blocks it (other failing checks or conflicts), it waits on them
 * instead of on requested reviewers, re-reviews, or approvers.
 */
export function waitsOf(f: PullFacts, me: Party, dependencyChecks: string[]): Wait[] {
  const author = f.author?.login;
  if (f.isDraft) return f.author ? [{ party: f.author, reason: "draft", since: f.draftChangedAt ?? f.createdAt }] : [];
  const deps = dependenciesOf(f, dependencyChecks);
  const isDependencyCheck = (c: { name: string }) => dependencyChecks.includes(c.name);
  const otherChecksFail = (f.checks === "FAILURE" || f.checks === "ERROR") && !(f.failingChecks?.length && f.failingChecks.every(isDependencyCheck));
  const onlyDeps = !!deps && !otherChecksFail && !f.conflicting;
  const waits: Wait[] = [];
  const add = (party: Party | null, reason: Reason, since: string, count?: number) => {
    if (!party) return;
    const found = waits.find((w) => w.party?.login === party.login && w.reason === reason);
    if (!found) waits.push({ party, reason, since, ...(count && { count }) });
    else {
      if (since < found.since) found.since = since;
      if (count) found.count = (found.count ?? 0) + count;
    }
  };
  const unsubmittedAt = me.login === author ? f.pendingReviewAt : null;
  const withUnsubmitted = (ws: Wait[]): Wait[] => (unsubmittedAt ? [...ws, { party: me, reason: "unsubmitted-review", since: unsubmittedAt }] : ws);
  const lastReviewAt = (login: string) => f.latestReviews.find((r) => r.author.login === login && r.state !== "PENDING")?.submittedAt;

  const reviewing = new Map<string, Wait>();
  if (f.pendingReviewAt && !unsubmittedAt) reviewing.set(me.login, { party: me, reason: "reviewing", since: f.pendingReviewAt });
  for (const r of reviewersOf(f.eyes, f.latestReviews, author)) {
    if (!reviewing.has(r.user.login)) reviewing.set(r.user.login, { party: r.user, reason: "reviewing", since: r.since });
  }

  for (const r of f.requests) {
    if (onlyDeps || reviewing.has(r.reviewer.login)) continue;
    add(r.reviewer, "review-requested", r.requestedAt ?? f.draftChangedAt ?? f.createdAt);
  }
  for (const w of reviewing.values()) add(w.party, "reviewing", w.since);

  const inThreads = new Set<string>();
  for (const t of f.threads) {
    if (t.last.pending) continue;
    const last = t.last.author;
    if ((last && last.login === author) || (author && t.last.thumbsUp.includes(author))) {
      if (t.opener && t.opener.login !== author) {
        add(t.opener, "replies", t.last.createdAt, 1);
        inThreads.add(t.opener.login);
      }
    } else {
      add(f.author, "threads", t.last.createdAt, 1);
      if (last) inThreads.add(last.login);
      if (t.opener) inThreads.add(t.opener.login);
    }
  }

  const authorReviewAt = author ? lastReviewAt(author) : undefined;
  const requested = new Set(f.requests.map((r) => r.reviewer.login));
  for (const o of f.opinions) {
    const login = o.author.login;
    if (o.state !== "CHANGES_REQUESTED" || login === author || requested.has(login) || reviewing.has(login) || inThreads.has(login)) continue;
    const response = latest(f.lastCommitAt, f.authorCommentAt, authorReviewAt);
    if (!response || response <= o.submittedAt) add(f.author, "changes-requested", o.submittedAt);
    else if (!onlyDeps) add(o.author, "re-review", response);
  }

  const touched = f.lastCommitAt ?? f.createdAt;
  if (otherChecksFail) add(f.author, "checks-failing", touched);
  if (f.conflicting) add(f.author, "conflicts", touched);
  if (deps) waits.push({ party: null, reason: "dependencies", since: touched, deps });
  if (waits.length) return withUnsubmitted(waits);

  const human = (r: FactReview) => r.author.login !== author && !r.author.isBot;
  const approvals = f.opinions.filter((o) => o.state === "APPROVED" && human(o));
  if (approvals.length && f.reviewDecision !== "REVIEW_REQUIRED") {
    for (const a of approvals) add(a.author, "approved", latest(a.submittedAt, f.lastCommitAt)!);
  } else if (approvals.length) {
    add(f.author, "needs-approval", latest(...approvals.map((a) => a.submittedAt))!);
  } else if (!f.latestReviews.some(human)) {
    add(f.author, "needs-reviewer", f.draftChangedAt ?? f.createdAt);
  } else {
    add(f.author, "author", latest(...f.latestReviews.map((r) => r.submittedAt), f.lastCommitAt) ?? f.createdAt);
  }
  return withUnsubmitted(waits);
}

export type Column = "drafts" | "yours" | "review" | "reviewing" | "waiting";

/** Board columns, left to right. */
export const COLUMNS: { id: Column; title: string; needsYou: boolean }[] = [
  { id: "drafts", title: "Your drafts", needsYou: false },
  { id: "yours", title: "Your PRs", needsYou: true },
  { id: "review", title: "Needs your review", needsYou: true },
  { id: "reviewing", title: "Your review in progress", needsYou: true },
  { id: "waiting", title: "Waiting on others", needsYou: false },
];

export interface Placement {
  column: Column;
  /** When the PR started waiting in this column, for sorting longest-waiting first. */
  since: string;
  /** Others with a review in progress, for PRs that need your review too. */
  othersReviewing: Party[];
  /** Why the PR waits on the viewer; empty in Waiting on others. */
  reasons: Reason[];
}

export interface PlaceOptions {
  /** Show PRs that need the viewer's review under "Needs your review" even while someone else reviews them. */
  showReviewed: boolean;
  /** Logins of each team's members, by `org/slug`. Teams missing here count as not including the viewer. */
  teamMembers: Record<string, string[] | null>;
}

/** The viewer's unfinished reviews; an approval they haven't merged counts. */
const OWN_REVIEW: Reason[] = ["reviewing", "replies", "re-review", "approved"];

/** The column a PR with `waits` goes in on `viewer`'s board. Other people's drafts wait on their authors, under Waiting on others. */
export function place(f: PullFacts, waits: Wait[], viewer: string, { showReviewed, teamMembers }: PlaceOptions): Placement {
  const isViewer = (p: Party | null) => !!p && (p.isTeam ? !!teamMembers[p.login]?.includes(viewer) : p.login === viewer);
  const mine = waits.filter((w) => isViewer(w.party));
  const othersReviewing = waits.flatMap((w) => (w.reason === "reviewing" && w.party && !isViewer(w.party) ? [w.party] : []));
  const at = (column: Column, list: Wait[]): Placement => ({
    column,
    since: list.reduce((a, w) => (w.since < a ? w.since : a), list[0]?.since ?? f.createdAt),
    othersReviewing,
    reasons: column === "waiting" ? [] : [...new Set(list.filter((w) => isViewer(w.party)).map((w) => w.reason))],
  });
  const of = (reasons: Reason[]) => mine.filter((w) => reasons.includes(w.reason));

  if (f.isDraft) return at(f.author?.login === viewer ? "drafts" : "waiting", waits);
  if (f.author?.login === viewer && mine.length) return at("yours", mine);
  if (of(OWN_REVIEW).length) return at("reviewing", of(OWN_REVIEW));
  const requested = of(["review-requested"]);
  if (requested.length && (showReviewed || !othersReviewing.length)) return at("review", requested);
  if (requested.length) return at("waiting", waits);
  return at("waiting", waits.filter((w) => !isViewer(w.party)));
}
