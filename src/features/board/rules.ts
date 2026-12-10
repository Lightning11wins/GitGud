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

/** An unresolved review thread: who opened it and who posted last. */
export interface FactThread {
  opener: Party | null;
  last: { author: Party | null; createdAt: string; pending: boolean };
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
  | "threads"
  | "replies"
  | "changes-requested"
  | "re-review"
  | "checks-failing"
  | "conflicts"
  | "approved"
  | "needs-approval"
  | "needs-reviewer"
  | "author";

/** One party a PR waits on, why, and since when. `count` is the number of threads for `threads` and `replies`. */
export interface Wait {
  party: Party;
  reason: Reason;
  since: string;
  count?: number;
}

const latest = (...times: (string | null | undefined)[]) => times.reduce<string | null>((a, b) => (b && (!a || b > a) ? b : a), null);

/**
 * Who a PR waits on and why. `me` is the signed-in user, whose unsubmitted review (`pendingReviewAt`)
 * only they can see. Rules, in order: a draft waits on its author alone. Then it waits on requested
 * reviewers, anyone reviewing (a 👀 on the description newer than their last review), whoever didn't
 * post last in each unresolved thread, reviewers who requested changes (or the author, until they push
 * or comment), and the author for failing checks or conflicts. When none of those apply, it waits on
 * every approver except bots to merge it, or else on the author.
 */
export function waitsOf(f: PullFacts, me: Party): Wait[] {
  const author = f.author?.login;
  if (f.isDraft) return f.author ? [{ party: f.author, reason: "draft", since: f.draftChangedAt ?? f.createdAt }] : [];
  const waits: Wait[] = [];
  const add = (party: Party | null, reason: Reason, since: string, count?: number) => {
    if (!party) return;
    const found = waits.find((w) => w.party.login === party.login && w.reason === reason);
    if (!found) waits.push({ party, reason, since, ...(count && { count }) });
    else {
      if (since < found.since) found.since = since;
      if (count) found.count = (found.count ?? 0) + count;
    }
  };
  const lastReviewAt = (login: string) => f.latestReviews.find((r) => r.author.login === login && r.state !== "PENDING")?.submittedAt;

  const reviewing = new Map<string, Wait>();
  if (f.pendingReviewAt) reviewing.set(me.login, { party: me, reason: "reviewing", since: f.pendingReviewAt });
  for (const e of f.eyes) {
    const login = e.user.login;
    if (login === author || reviewing.has(login)) continue;
    const reviewed = lastReviewAt(login);
    if (!reviewed || e.createdAt > reviewed) reviewing.set(login, { party: e.user, reason: "reviewing", since: e.createdAt });
  }

  for (const r of f.requests) {
    if (reviewing.has(r.reviewer.login)) continue;
    add(r.reviewer, "review-requested", r.requestedAt ?? f.draftChangedAt ?? f.createdAt);
  }
  for (const w of reviewing.values()) add(w.party, "reviewing", w.since);

  const inThreads = new Set<string>();
  for (const t of f.threads) {
    if (t.last.pending) continue;
    const last = t.last.author;
    if (last && last.login === author) {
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
    if (response && response > o.submittedAt) add(o.author, "re-review", response);
    else add(f.author, "changes-requested", o.submittedAt);
  }

  const touched = f.lastCommitAt ?? f.createdAt;
  if (f.checks === "FAILURE" || f.checks === "ERROR") add(f.author, "checks-failing", touched);
  if (f.conflicting) add(f.author, "conflicts", touched);
  if (waits.length) return waits;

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
  return waits;
}

export type Column = "drafts" | "yours" | "review" | "reviewing" | "merge" | "waiting";

/** Board columns, left to right. `startsCollapsed` columns start as strips even with cards. */
export const COLUMNS: { id: Column; title: string; needsYou: boolean; startsCollapsed?: boolean }[] = [
  { id: "drafts", title: "Your drafts", needsYou: false },
  { id: "yours", title: "Your PRs", needsYou: true },
  { id: "review", title: "Needs your review", needsYou: true },
  { id: "reviewing", title: "Your review in progress", needsYou: true },
  { id: "merge", title: "Ready to merge", needsYou: true },
  { id: "waiting", title: "Waiting on others", needsYou: false, startsCollapsed: true },
];

export interface Placement {
  column: Column;
  /** When the PR started waiting in this column, for sorting longest-waiting first. */
  since: string;
  /** Others with a review in progress, for PRs that need your review too. */
  othersReviewing: Party[];
}

export interface PlaceOptions {
  /** Show PRs that need the viewer's review under "Needs your review" even while someone else reviews them. */
  showReviewed: boolean;
  /** Logins of each team's members, by `org/slug`. Teams missing here count as not including the viewer. */
  teamMembers: Record<string, string[] | null>;
}

const OWN_REVIEW: Reason[] = ["reviewing", "replies", "re-review"];

/** The column a PR with `waits` goes in on `viewer`'s board, or null when it stays off: other people's drafts aren't ready for anyone else. */
export function place(f: PullFacts, waits: Wait[], viewer: string, { showReviewed, teamMembers }: PlaceOptions): Placement | null {
  const isViewer = (p: Party) => (p.isTeam ? !!teamMembers[p.login]?.includes(viewer) : p.login === viewer);
  const mine = waits.filter((w) => isViewer(w.party));
  const othersReviewing = waits.filter((w) => w.reason === "reviewing" && !isViewer(w.party)).map((w) => w.party);
  const at = (column: Column, list: Wait[]): Placement => ({ column, since: list.reduce((a, w) => (w.since < a ? w.since : a), list[0]?.since ?? f.createdAt), othersReviewing });
  const of = (reasons: Reason[]) => mine.filter((w) => reasons.includes(w.reason));

  if (f.isDraft) return f.author?.login === viewer ? at("drafts", waits) : null;
  if (f.author?.login === viewer && mine.length) return at("yours", mine);
  if (of(OWN_REVIEW).length) return at("reviewing", of(OWN_REVIEW));
  const requested = of(["review-requested"]);
  if (requested.length && (showReviewed || !othersReviewing.length)) return at("review", requested);
  if (requested.length) return at("waiting", waits);
  if (of(["approved"]).length) return at("merge", of(["approved"]));
  return at("waiting", waits.filter((w) => !isViewer(w.party)));
}
