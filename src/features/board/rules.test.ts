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

import { describe, expect, it } from "vitest";
import { place, waitsOf, type FactReview, type Party, type PlaceOptions, type PullFacts } from "./rules";

const person = (login: string): Party => ({ login, avatarUrl: `https://avatars.githubusercontent.com/u/1?v=4&login=${login}` });
const alice = person("alice");
const bob = person("bob");
const carol = person("carol");
const greptile: Party = { ...person("greptile-apps"), isBot: true };
const team: Party = { login: "acme/web", avatarUrl: "https://avatars.githubusercontent.com/t/1", isTeam: true };

function facts(over: Partial<PullFacts> = {}): PullFacts {
  return {
    author: alice,
    isDraft: false,
    createdAt: "2026-11-01T10:00:00Z",
    draftChangedAt: null,
    lastCommitAt: "2026-11-01T10:00:00Z",
    checks: "SUCCESS",
    conflicting: false,
    reviewDecision: null,
    requests: [],
    latestReviews: [],
    opinions: [],
    eyes: [],
    threads: [],
    authorCommentAt: null,
    pendingReviewAt: null,
    ...over,
  };
}

const review = (author: Party, state: FactReview["state"], submittedAt: string): FactReview => ({ author, state, submittedAt });
const thread = (opener: Party, last: Party, createdAt: string, pending = false) => ({ opener, last: { author: last, createdAt, pending } });
const opts: PlaceOptions = { showReviewed: false, teamMembers: {} };

/** `[login, reason]` pairs `f` waits on, as seen by `me`. */
const waiting = (f: PullFacts, me = carol) => waitsOf(f, me).map((w) => [w.party.login, w.reason]);
const column = (f: PullFacts, viewer: Party, o = opts) => place(f, waitsOf(f, viewer), viewer.login, o)?.column;

describe("waitsOf", () => {
  it("waits on only the author of a draft", () => {
    const f = facts({ isDraft: true, requests: [{ reviewer: bob, requestedAt: null }], checks: "FAILURE" });
    expect(waiting(f)).toEqual([["alice", "draft"]]);
  });

  it("waits on requested reviewers, with when each was requested", () => {
    const f = facts({ requests: [{ reviewer: bob, requestedAt: "2026-11-02T00:00:00Z" }, { reviewer: team, requestedAt: null }] });
    expect(waitsOf(f, carol)).toEqual([
      { party: bob, reason: "review-requested", since: "2026-11-02T00:00:00Z" },
      { party: team, reason: "review-requested", since: "2026-11-01T10:00:00Z" },
    ]);
  });

  it("counts a 👀 newer than its owner's last review as reviewing", () => {
    const f = facts({
      eyes: [
        { user: greptile, createdAt: "2026-11-03T00:00:00Z" },
        { user: bob, createdAt: "2026-11-02T00:00:00Z" },
        { user: alice, createdAt: "2026-11-02T00:00:00Z" },
      ],
      latestReviews: [review(bob, "COMMENTED", "2026-11-02T05:00:00Z")],
      threads: [],
    });
    // Bob reviewed after reacting, and the author's own 👀 means nothing.
    expect(waiting(f)).toEqual([["greptile-apps", "reviewing"]]);
  });

  it("shows a requested reviewer with a 👀 as reviewing, not requested", () => {
    const f = facts({ requests: [{ reviewer: bob, requestedAt: "2026-11-02T00:00:00Z" }], eyes: [{ user: bob, createdAt: "2026-11-03T00:00:00Z" }] });
    expect(waiting(f)).toEqual([["bob", "reviewing"]]);
  });

  it("counts the signed-in user's unsubmitted review as reviewing", () => {
    const f = facts({ pendingReviewAt: "2026-11-04T00:00:00Z", requests: [{ reviewer: carol, requestedAt: "2026-11-02T00:00:00Z" }] });
    expect(waitsOf(f, carol)).toEqual([{ party: carol, reason: "reviewing", since: "2026-11-04T00:00:00Z" }]);
  });

  it("waits on whoever didn't post last in each unresolved thread", () => {
    const f = facts({
      threads: [
        thread(bob, bob, "2026-11-03T00:00:00Z"),
        thread(bob, alice, "2026-11-04T00:00:00Z"),
        thread(carol, carol, "2026-11-05T00:00:00Z"),
        thread(alice, alice, "2026-11-05T00:00:00Z"),
      ],
      latestReviews: [review(bob, "COMMENTED", "2026-11-03T00:00:00Z"), review(carol, "COMMENTED", "2026-11-05T00:00:00Z")],
    });
    expect(waitsOf(f, carol)).toEqual([
      { party: alice, reason: "threads", since: "2026-11-03T00:00:00Z", count: 2 },
      { party: bob, reason: "replies", since: "2026-11-04T00:00:00Z", count: 1 },
    ]);
  });

  it("skips threads whose last comment is still pending", () => {
    const f = facts({ threads: [thread(bob, bob, "2026-11-03T00:00:00Z", true)], latestReviews: [review(bob, "COMMENTED", "2026-11-02T00:00:00Z")] });
    expect(waiting(f)).toEqual([["alice", "author"]]);
  });

  it("waits on the author after changes are requested, until they push or comment", () => {
    const requested = facts({ opinions: [review(bob, "CHANGES_REQUESTED", "2026-11-03T00:00:00Z")], latestReviews: [review(bob, "CHANGES_REQUESTED", "2026-11-03T00:00:00Z")] });
    expect(waiting(requested)).toEqual([["alice", "changes-requested"]]);
    expect(waitsOf({ ...requested, lastCommitAt: "2026-11-04T00:00:00Z" }, carol)).toEqual([{ party: bob, reason: "re-review", since: "2026-11-04T00:00:00Z" }]);
    expect(waiting({ ...requested, authorCommentAt: "2026-11-04T00:00:00Z" })).toEqual([["bob", "re-review"]]);
  });

  it("leaves a change request with open threads to the thread rule", () => {
    const f = facts({
      opinions: [review(bob, "CHANGES_REQUESTED", "2026-11-03T00:00:00Z")],
      latestReviews: [review(bob, "CHANGES_REQUESTED", "2026-11-03T00:00:00Z")],
      threads: [thread(bob, bob, "2026-11-03T00:00:00Z")],
      lastCommitAt: "2026-11-04T00:00:00Z",
    });
    expect(waiting(f)).toEqual([["alice", "threads"]]);
  });

  it("waits on the author for failing checks and conflicts, but not pending checks", () => {
    expect(waiting(facts({ checks: "FAILURE", conflicting: true, requests: [{ reviewer: bob, requestedAt: null }] }))).toEqual([
      ["bob", "review-requested"],
      ["alice", "checks-failing"],
      ["alice", "conflicts"],
    ]);
    const approved = { opinions: [review(bob, "APPROVED", "2026-11-03T00:00:00Z")], latestReviews: [review(bob, "APPROVED", "2026-11-03T00:00:00Z")] };
    expect(waiting(facts({ checks: "PENDING", ...approved }))).toEqual([["bob", "approved"]]);
  });

  it("waits on every approver once nothing else blocks the merge", () => {
    const approvals = [review(bob, "APPROVED", "2026-11-03T00:00:00Z"), review(carol, "APPROVED", "2026-11-04T00:00:00Z")];
    const f = facts({ opinions: approvals, latestReviews: approvals, reviewDecision: "APPROVED" });
    expect(waitsOf(f, carol)).toEqual([
      { party: bob, reason: "approved", since: "2026-11-03T00:00:00Z" },
      { party: carol, reason: "approved", since: "2026-11-04T00:00:00Z" },
    ]);
    expect(waiting({ ...f, checks: "FAILURE" })).toEqual([["alice", "checks-failing"]]);
  });

  it("keeps an approval after a later comment-only review", () => {
    const f = facts({ opinions: [review(bob, "APPROVED", "2026-11-03T00:00:00Z")], latestReviews: [review(bob, "COMMENTED", "2026-11-04T00:00:00Z")] });
    expect(waiting(f)).toEqual([["bob", "approved"]]);
  });

  it("waits on the author when approvals aren't enough", () => {
    const f = facts({ opinions: [review(bob, "APPROVED", "2026-11-03T00:00:00Z")], latestReviews: [review(bob, "APPROVED", "2026-11-03T00:00:00Z")], reviewDecision: "REVIEW_REQUIRED" });
    expect(waiting(f)).toEqual([["alice", "needs-approval"]]);
  });

  it("waits on the author to find a reviewer when no one else but bots has reviewed", () => {
    expect(waiting(facts())).toEqual([["alice", "needs-reviewer"]]);
    const bot = review(greptile, "APPROVED", "2026-11-03T00:00:00Z");
    expect(waiting(facts({ opinions: [bot], latestReviews: [bot] }))).toEqual([["alice", "needs-reviewer"]]);
    expect(waiting(facts({ latestReviews: [review(bob, "COMMENTED", "2026-11-03T00:00:00Z")] }))).toEqual([["alice", "author"]]);
  });
});

describe("place", () => {
  it("follows the lifecycle from user B's view", () => {
    let f = facts({ isDraft: true });
    expect(column(f, bob)).toBeUndefined();
    expect(column(f, alice)).toBe("drafts");

    // Ready for review; Greptile picks it up.
    f = { ...f, isDraft: false, draftChangedAt: "2026-11-02T00:00:00Z", eyes: [{ user: greptile, createdAt: "2026-11-02T00:01:00Z" }] };
    expect(column(f, bob)).toBe("waiting");

    // Greptile reviews and signs off; Alice requests Bob.
    const greptileReview = review(greptile, "APPROVED", "2026-11-02T00:10:00Z");
    f = { ...f, latestReviews: [greptileReview], opinions: [greptileReview], requests: [{ reviewer: bob, requestedAt: "2026-11-03T00:00:00Z" }] };
    expect(column(f, bob)).toBe("review");
    expect(column(f, alice)).toBe("waiting");

    // Bob starts reviewing in GitGud, then submits comments.
    expect(column({ ...f, pendingReviewAt: "2026-11-03T01:00:00Z" }, bob)).toBe("reviewing");
    const bobReview = review(bob, "COMMENTED", "2026-11-03T02:00:00Z");
    f = { ...f, requests: [], latestReviews: [greptileReview, bobReview], threads: [thread(bob, bob, "2026-11-03T02:00:00Z")] };
    expect(column(f, bob)).toBe("waiting");
    expect(column(f, alice)).toBe("yours");

    // Alice replies, so it's back to Bob.
    f = { ...f, threads: [thread(bob, alice, "2026-11-04T00:00:00Z")] };
    expect(column(f, bob)).toBe("reviewing");
    expect(column(f, alice)).toBe("waiting");

    // Bob resolves the thread and approves: his review isn't done until he merges it.
    const bobApproval = review(bob, "APPROVED", "2026-11-05T00:00:00Z");
    f = { ...f, threads: [], latestReviews: [greptileReview, bobApproval], opinions: [greptileReview, bobApproval], reviewDecision: "APPROVED" };
    expect(column(f, bob)).toBe("reviewing");
    expect(column(f, alice)).toBe("waiting");
  });

  it("moves a PR someone else is reviewing to Waiting on others, unless asked to show it", () => {
    const f = facts({ requests: [{ reviewer: bob, requestedAt: "2026-11-02T00:00:00Z" }], eyes: [{ user: carol, createdAt: "2026-11-03T00:00:00Z" }] });
    expect(place(f, waitsOf(f, bob), "bob", opts)).toEqual({ column: "waiting", since: "2026-11-02T00:00:00Z", othersReviewing: [carol] });
    expect(place(f, waitsOf(f, bob), "bob", { ...opts, showReviewed: true })).toEqual({ column: "review", since: "2026-11-02T00:00:00Z", othersReviewing: [carol] });
  });

  it("counts a team request as the viewer's when they're on the team", () => {
    const f = facts({ requests: [{ reviewer: team, requestedAt: "2026-11-02T00:00:00Z" }] });
    expect(column(f, bob)).toBe("waiting");
    expect(column(f, bob, { ...opts, teamMembers: { "acme/web": ["bob"] } })).toBe("review");
  });

  it("puts the author's PRs that wait on others in Waiting on others", () => {
    const f = facts({ requests: [{ reviewer: bob, requestedAt: "2026-11-02T00:00:00Z" }] });
    expect(column(f, alice)).toBe("waiting");
    expect(column({ ...f, checks: "FAILURE" }, alice)).toBe("yours");
  });

  it("dates a card by the oldest wait in its column", () => {
    const f = facts({
      threads: [thread(bob, bob, "2026-11-05T00:00:00Z")],
      checks: "FAILURE",
      lastCommitAt: "2026-11-03T00:00:00Z",
      latestReviews: [review(bob, "COMMENTED", "2026-11-05T00:00:00Z")],
    });
    expect(place(f, waitsOf(f, alice), "alice", opts)?.since).toBe("2026-11-03T00:00:00Z");
  });
});
