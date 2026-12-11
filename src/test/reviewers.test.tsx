// @vitest-environment happy-dom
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

import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { keys } from "@/api/keys";
import { queryClient } from "@/api/queryClient";
import { Reviewers, ReviewingNote } from "@/features/pull/Reviewers";
import type { PullMeta } from "@/features/pull/api";
import { useFakeGitHub } from "./app";

const github = useFakeGitHub();

const ALICE = { id: "U_alice", login: "alice", name: null, avatarUrl: "https://avatars.githubusercontent.com/u/2" };

/** A PR with a pending review request from alice; only the fields the Reviewers section reads. */
function pullWithRequest(state: "OPEN" | "CLOSED" | "MERGED"): PullMeta {
  return {
    id: "PR_1",
    number: 1,
    state,
    isDraft: false,
    viewerCanUpdate: true,
    author: { login: "octo" },
    repository: { viewerPermission: "WRITE" },
    latestReviews: { nodes: [] },
    reviewRequests: { nodes: [{ requestedReviewer: { __typename: "User", ...ALICE, url: "https://github.com/alice" } }] },
  } as unknown as PullMeta;
}

describe("Reviewers", () => {
  it.each(["CLOSED", "MERGED"] as const)("removes a review request from a %s PR", async (state) => {
    const removed: unknown[] = [];
    github().gql("ReviewerUsers", () => ({ repository: { assignableUsers: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [ALICE] } } }));
    github().gql("ReviewerTeams", () => ({ repository: { owner: {} } }));
    github().rest("DELETE /repos/acme/app/pulls/1/requested_reviewers", (_, body) => {
      removed.push(body);
      return {};
    });
    render(
      <QueryClientProvider client={queryClient}>
        <Reviewers pull={pullWithRequest(state)} owner="acme" repo="app" />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Request reviewers" }));
    fireEvent.click(await screen.findByRole("option", { name: /alice/ }));
    await act(async () => fireEvent.keyDown(document, { key: "Escape" }));
    await waitFor(() => expect(removed).toEqual([{ reviewers: ["alice"], team_reviewers: [] }]));
  });
});

const ALICE_ACTOR = { __typename: "User", login: "alice", avatarUrl: ALICE.avatarUrl, url: "https://github.com/alice" };

/** An open PR by carol, which `eyes` mark people as reviewing. */
function pullWithEyes(eyes: { user: typeof ALICE_ACTOR; createdAt: string }[]): PullMeta {
  return {
    id: "PR_1",
    number: 1,
    state: "OPEN",
    isDraft: false,
    viewerCanUpdate: false,
    viewerDidAuthor: false,
    author: { login: "carol" },
    repository: { viewerPermission: "READ" },
    latestReviews: { nodes: [] },
    reviewRequests: { nodes: [] },
    reactionGroups: [],
    eyes: { nodes: eyes },
  } as unknown as PullMeta;
}

/** Answers the viewer's pending review query with a pending review, or with none. */
function pendingReview(pending: boolean) {
  const reviews = pending ? [{ id: "PRR_1", body: "", viewerDidAuthor: true, comments: { totalCount: 1 } }] : [];
  github().gql("PendingReview", () => ({ repository: { pullRequest: { id: "PR_1", headRefOid: "abc", viewerDidAuthor: false, reviews: { nodes: reviews } } } }));
}

/** Renders `node` with the PR from the cache, as the PR page does, so changes held there show. */
function renderCached(pull: PullMeta, node: (pull: PullMeta) => React.ReactNode) {
  function Cached() {
    const { data } = useQuery({ queryKey: keys.pull("acme", "app", 1), queryFn: () => new Promise<PullMeta>(() => {}), initialData: pull, staleTime: Infinity });
    return node(data);
  }
  return render(
    <QueryClientProvider client={queryClient}>
      <Cached />
    </QueryClientProvider>,
  );
}

describe("who is reviewing", () => {
  it("lists someone reviewing in the sidebar", async () => {
    pendingReview(false);
    renderCached(pullWithEyes([{ user: ALICE_ACTOR, createdAt: new Date().toISOString() }]), (p) => <Reviewers pull={p} owner="acme" repo="app" />);
    expect(screen.getByText("alice")).toBeTruthy();
    expect(screen.getByLabelText("Reviewing")).toBeTruthy();
  });

  it("marks and unmarks the viewer as reviewing with their 👀", async () => {
    pendingReview(false);
    const reactions: string[] = [];
    const groups = { reactionGroups: [] };
    github().gql("AddReaction", ({ content }) => (reactions.push(`+${content}`), { addReaction: groups }));
    github().gql("RemoveReaction", ({ content }) => (reactions.push(`-${content}`), { removeReaction: groups }));
    renderCached(pullWithEyes([]), (p) => <Reviewers pull={p} owner="acme" repo="app" />);
    fireEvent.click(await screen.findByRole("button", { name: "Mark as reviewing" }));
    fireEvent.click(await screen.findByRole("button", { name: "Stop reviewing" }));
    expect(await screen.findByRole("button", { name: "Mark as reviewing" })).toBeTruthy();
    expect(reactions).toEqual(["-EYES", "+EYES", "-EYES"]);
  });

  it("warns in Files changed that someone else is reviewing", async () => {
    pendingReview(false);
    renderCached(pullWithEyes([{ user: ALICE_ACTOR, createdAt: new Date().toISOString() }]), (p) => <ReviewingNote pull={p} owner="acme" repo="app" />);
    expect(await screen.findByText(/alice started reviewing just now/)).toBeTruthy();
  });

  it("describes each reviewer in the warning's tooltip only when there are several", async () => {
    pendingReview(false);
    const now = new Date().toISOString();
    const bob = { ...ALICE_ACTOR, login: "bob", url: "https://github.com/bob" };
    renderCached(pullWithEyes([{ user: ALICE_ACTOR, createdAt: now }]), (p) => <ReviewingNote pull={p} owner="acme" repo="app" />);
    const note = await screen.findByText(/alice started reviewing/);
    expect(note.getAttribute("aria-description")).toBeNull();
    queryClient.setQueryData(keys.pull("acme", "app", 1), pullWithEyes([{ user: ALICE_ACTOR, createdAt: now }, { user: bob, createdAt: now }]));
    const both = await screen.findByText(/alice and bob are reviewing/);
    expect(both.getAttribute("aria-description")).toBe("alice started reviewing just now\nbob started reviewing just now");
  });

  it("stops warning and offering the mark once the viewer has a pending review", async () => {
    pendingReview(true);
    renderCached(pullWithEyes([{ user: ALICE_ACTOR, createdAt: new Date().toISOString() }]), (p) => (
      <>
        <Reviewers pull={p} owner="acme" repo="app" />
        <ReviewingNote pull={p} owner="acme" repo="app" />
      </>
    ));
    await waitFor(() => expect(queryClient.getQueryData(keys.pendingReview("acme", "app", 1))).toBeTruthy());
    expect(screen.queryByText(/started reviewing/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Mark as reviewing" })).toBeNull();
  });
});
