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
import { dependenciesOf, place, waitsOf, type FactReview, type Party, type PlaceOptions, type PullFacts } from "./rules";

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
    failingChecks: [],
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
const thread = (opener: Party, last: Party, createdAt: string, pending = false, thumbsUp: string[] = []) => ({ opener, last: { author: last, createdAt, pending, thumbsUp } });
const opts: PlaceOptions = { showReviewed: false, teamMembers: {} };
const DEPENDENCY_CHECKS = ["dpulls"];

/** `[login, reason]` pairs `f` waits on, as seen by `me`. */
const waiting = (f: PullFacts, me = carol) => waitsOf(f, me, DEPENDENCY_CHECKS).map((w) => [w.party?.login ?? null, w.reason]);
const column = (f: PullFacts, viewer: Party, o = opts) => place(f, waitsOf(f, viewer, DEPENDENCY_CHECKS), viewer.login, o).column;

describe("waitsOf", () => {
  it("waits on only the author of a draft", () => {
    const f = facts({ isDraft: true, requests: [{ reviewer: bob, requestedAt: null }], checks: "FAILURE" });
    expect(waiting(f)).toEqual([["alice", "draft"]]);
  });

  it("waits on requested reviewers, with when each was requested", () => {
    const f = facts({ requests: [{ reviewer: bob, requestedAt: "2026-11-02T00:00:00Z" }, { reviewer: team, requestedAt: null }] });
    expect(waitsOf(f, carol, DEPENDENCY_CHECKS)).toEqual([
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
    expect(waitsOf(f, carol, DEPENDENCY_CHECKS)).toEqual([{ party: carol, reason: "reviewing", since: "2026-11-04T00:00:00Z" }]);
  });

  it("counts the author's unsubmitted review on their own PR as an unsubmitted review, besides its other waits", () => {
    const requested = facts({ pendingReviewAt: "2026-11-04T00:00:00Z", requests: [{ reviewer: bob, requestedAt: "2026-11-02T00:00:00Z" }] });
    expect(waiting(requested, alice)).toEqual([
      ["bob", "review-requested"],
      ["alice", "unsubmitted-review"],
    ]);
    const approved = facts({ pendingReviewAt: "2026-11-04T00:00:00Z", opinions: [review(bob, "APPROVED", "2026-11-03T00:00:00Z")] });
    expect(waiting(approved, alice)).toEqual([
      ["bob", "approved"],
      ["alice", "unsubmitted-review"],
    ]);
    expect(column(approved, alice)).toBe("yours");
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
    expect(waitsOf(f, carol, DEPENDENCY_CHECKS)).toEqual([
      { party: alice, reason: "threads", since: "2026-11-03T00:00:00Z", count: 2 },
      { party: bob, reason: "replies", since: "2026-11-04T00:00:00Z", count: 1 },
    ]);
  });

  it("counts the author's 👍 on a thread's last comment as their reply", () => {
    const f = facts({
      threads: [thread(bob, bob, "2026-11-03T00:00:00Z", false, ["carol", "alice"])],
      latestReviews: [review(bob, "COMMENTED", "2026-11-03T00:00:00Z")],
    });
    expect(waitsOf(f, carol, DEPENDENCY_CHECKS)).toEqual([{ party: bob, reason: "replies", since: "2026-11-03T00:00:00Z", count: 1 }]);
  });

  it("keeps waiting on a reviewer who gave the author's reply a 👍 until they resolve the thread", () => {
    const f = facts({
      threads: [thread(bob, alice, "2026-11-04T00:00:00Z", false, ["bob"])],
      latestReviews: [review(bob, "COMMENTED", "2026-11-03T00:00:00Z")],
    });
    expect(waiting(f)).toEqual([["bob", "replies"]]);
  });

  it("skips threads whose last comment is still pending", () => {
    const f = facts({ threads: [thread(bob, bob, "2026-11-03T00:00:00Z", true)], latestReviews: [review(bob, "COMMENTED", "2026-11-02T00:00:00Z")] });
    expect(waiting(f)).toEqual([["alice", "author"]]);
  });

  it("waits on the author after changes are requested, until they push or comment", () => {
    const requested = facts({ opinions: [review(bob, "CHANGES_REQUESTED", "2026-11-03T00:00:00Z")], latestReviews: [review(bob, "CHANGES_REQUESTED", "2026-11-03T00:00:00Z")] });
    expect(waiting(requested)).toEqual([["alice", "changes-requested"]]);
    expect(waitsOf({ ...requested, lastCommitAt: "2026-11-04T00:00:00Z" }, carol, DEPENDENCY_CHECKS)).toEqual([{ party: bob, reason: "re-review", since: "2026-11-04T00:00:00Z" }]);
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
    expect(waitsOf(f, carol, DEPENDENCY_CHECKS)).toEqual([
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
    expect(column(f, bob)).toBe("waiting");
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
    expect(place(f, waitsOf(f, bob, DEPENDENCY_CHECKS), "bob", opts)).toEqual({ column: "waiting", since: "2026-11-02T00:00:00Z", othersReviewing: [carol], reasons: [] });
    expect(place(f, waitsOf(f, bob, DEPENDENCY_CHECKS), "bob", { ...opts, showReviewed: true })).toEqual({ column: "review", since: "2026-11-02T00:00:00Z", othersReviewing: [carol], reasons: ["review-requested"] });
  });

  it("gives the reasons a PR waits on the viewer, and none in Waiting on others", () => {
    const f = facts({ checks: "FAILURE", conflicting: true, requests: [{ reviewer: bob, requestedAt: "2026-11-02T00:00:00Z" }] });
    expect(place(f, waitsOf(f, alice, DEPENDENCY_CHECKS), "alice", opts).reasons).toEqual(["checks-failing", "conflicts"]);
    expect(place(f, waitsOf(f, bob, DEPENDENCY_CHECKS), "bob", opts).reasons).toEqual(["review-requested"]);
    expect(place(f, waitsOf(f, carol, DEPENDENCY_CHECKS), "carol", opts).reasons).toEqual([]);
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
    expect(place(f, waitsOf(f, alice, DEPENDENCY_CHECKS), "alice", opts).since).toBe("2026-11-03T00:00:00Z");
  });
});

describe("dependencies", () => {
  const dpulls = (title: string) => ({ name: "dpulls", title });
  /** Bob is asked to review Alice's PR, which dpulls holds until #97 and #170 merge. */
  const blocked = (over: Partial<PullFacts> = {}) =>
    facts({ checks: "FAILURE", failingChecks: [dpulls("Depends on  #97 #170")], requests: [{ reviewer: bob, requestedAt: "2026-11-02T00:00:00Z" }], ...over });

  it("reads same-repo and cross-repo references from a failing dependency check's title", () => {
    expect(dependenciesOf(blocked(), DEPENDENCY_CHECKS)).toEqual([{ number: 97 }, { number: 170 }]);
    expect(dependenciesOf(blocked({ failingChecks: [dpulls("Depends on  acme/lib#3 #5")] }), DEPENDENCY_CHECKS)).toEqual([{ repo: "acme/lib", number: 3 }, { number: 5 }]);
  });

  it("waits on the dependencies alone, in Waiting on others for the reviewer and the author", () => {
    const f = blocked();
    expect(waitsOf(f, carol, DEPENDENCY_CHECKS)).toEqual([{ party: null, reason: "dependencies", since: "2026-11-01T10:00:00Z", deps: [{ number: 97 }, { number: 170 }] }]);
    expect(column(f, bob)).toBe("waiting");
    expect(column(f, alice)).toBe("waiting");
  });

  it("keeps a dependency wait with no references, so nothing is dropped", () => {
    expect(waiting(blocked({ failingChecks: [dpulls("Dependencies are unresolved")] }))).toEqual([[null, "dependencies"]]);
  });

  it("asks no one to re-review or merge a PR waiting on dependencies", () => {
    const changes = review(bob, "CHANGES_REQUESTED", "2026-11-02T00:00:00Z");
    expect(waiting(blocked({ requests: [], latestReviews: [changes], opinions: [changes], lastCommitAt: "2026-11-03T00:00:00Z" }))).toEqual([[null, "dependencies"]]);
    const approval = review(bob, "APPROVED", "2026-11-02T00:00:00Z");
    const approved = blocked({ requests: [], latestReviews: [approval], opinions: [approval], reviewDecision: "APPROVED" });
    expect(waiting(approved)).toEqual([[null, "dependencies"]]);
    expect(column(approved, bob)).toBe("waiting");
  });

  it("still waits on the author for work they can do now", () => {
    const f = blocked({ threads: [thread(bob, bob, "2026-11-03T00:00:00Z")], latestReviews: [review(bob, "COMMENTED", "2026-11-03T00:00:00Z")] });
    expect(waiting(f)).toEqual([
      ["alice", "threads"],
      [null, "dependencies"],
    ]);
    expect(column(f, alice)).toBe("yours");
  });

  it("asks reviewers as usual when another check fails or the PR conflicts, without blaming the dependency check", () => {
    const conflicting = blocked({ failingChecks: [dpulls("Depends on  #170")], conflicting: true });
    expect(waiting(conflicting)).toEqual([
      ["bob", "review-requested"],
      ["alice", "conflicts"],
      [null, "dependencies"],
    ]);
    expect(column(conflicting, alice)).toBe("yours");
    expect(waiting(blocked({ failingChecks: [dpulls("Depends on  #97"), { name: "build", title: "Build failed" }] }))).toEqual([
      ["bob", "review-requested"],
      ["alice", "checks-failing"],
      [null, "dependencies"],
    ]);
  });

  it("waits on the author as usual when the checks are unknown or none is a dependency check", () => {
    const usual = [
      ["bob", "review-requested"],
      ["alice", "checks-failing"],
    ];
    expect(waiting(blocked({ failingChecks: null }))).toEqual(usual);
    expect(waiting(blocked({ failingChecks: [{ name: "ci", title: "Depends on  #97" }] }))).toEqual(usual);
  });
});
