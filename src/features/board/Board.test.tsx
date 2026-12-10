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

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ListItem } from "@/features/repo/searchList";
import { auth } from "@/auth/token";
import { Board, boardColumns } from "./Board";
import type { BoardData } from "./data";
import type { Party, PullFacts } from "./rules";

const shown = vi.hoisted(() => ({ data: undefined as BoardData | undefined }));
vi.mock("./data", async (load) => ({ ...(await load<typeof import("./data")>()), useBoard: () => ({ data: shown.data, error: null, isFetching: false }) }));

afterEach(cleanup);

const alice: Party = { login: "alice", avatarUrl: "https://avatars.githubusercontent.com/u/2" };
const bob: Party = { login: "bob", avatarUrl: "https://avatars.githubusercontent.com/u/3" };

/** An open PR opened at `createdAt` that no one has reviewed yet, so it waits on its author. */
function pull(number: number, author: Party, createdAt: string, isDraft = false): { item: ListItem; facts: PullFacts } {
  const item = { __typename: "PullRequest", id: `PR_${number}`, number, title: `Change ${number}`, state: "OPEN", createdAt, updatedAt: createdAt, isDraft, author } as unknown as ListItem;
  const facts: PullFacts = {
    author,
    isDraft,
    createdAt,
    draftChangedAt: null,
    lastCommitAt: createdAt,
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
  };
  return { item, facts };
}

function board(pulls: { item: ListItem; facts: PullFacts }[]): BoardData {
  return {
    items: pulls.map((p) => p.item),
    total: pulls.length,
    hasNextPage: false,
    endCursor: null,
    facts: Object.fromEntries(pulls.map((p) => [p.item.id, p.facts])),
    threadsRead: {},
    teams: {},
    stamp: "",
    loadedAt: 0,
  };
}

describe("boardColumns", () => {
  it("puts the viewer's drafts in Your drafts and leaves other people's drafts off", () => {
    const data = board([pull(1, alice, "2026-11-01T00:00:00Z", true), pull(2, alice, "2026-11-05T00:00:00Z"), pull(3, bob, "2026-11-02T00:00:00Z", true)]);
    const cols = boardColumns(data, alice, "alice", { showReviewed: false, sort: "longest" });
    expect(cols.drafts.map((c) => c.item.number)).toEqual([1]);
    expect(cols.yours.map((c) => c.item.number)).toEqual([2]);
    expect(Object.values(cols).flat().map((c) => c.item.number)).not.toContain(3);
  });

  it("orders cards by how long they've waited, either way", () => {
    const data = board([pull(1, alice, "2026-11-05T00:00:00Z"), pull(2, alice, "2026-11-01T00:00:00Z"), pull(3, alice, "2026-11-03T00:00:00Z")]);
    expect(boardColumns(data, alice, "alice", { showReviewed: false, sort: "longest" }).yours.map((c) => c.item.number)).toEqual([2, 3, 1]);
    expect(boardColumns(data, alice, "alice", { showReviewed: false, sort: "shortest" }).yours.map((c) => c.item.number)).toEqual([1, 3, 2]);
  });

  it("keeps a PR the viewer approved but hasn't merged in Your review in progress", () => {
    const p = pull(1, bob, "2026-11-01T00:00:00Z");
    const approval = { author: alice, state: "APPROVED" as const, submittedAt: "2026-11-02T00:00:00Z" };
    p.facts = { ...p.facts, latestReviews: [approval], opinions: [approval], reviewDecision: "APPROVED" };
    const cols = boardColumns(board([p]), alice, "alice", { showReviewed: false, sort: "longest" });
    expect(cols.reviewing.map((c) => [c.item.number, c.waits.map((w) => w.reason)])).toEqual([[1, ["approved"]]]);
  });
});

describe("Board", () => {
  it("starts empty columns and Waiting on others collapsed, and toggles any column from its title", () => {
    auth.set({ status: "signed-in", token: "ghp_test", viewer: { login: "alice", name: "Alice", avatarUrl: "", url: "https://github.com/alice" } });
    shown.data = board([pull(2, alice, "2026-11-05T00:00:00Z"), pull(4, bob, "2026-11-06T00:00:00Z")]);
    render(
      <MemoryRouter>
        <Board owner="acme" repo="app" q="" />
      </MemoryRouter>,
    );
    const expanded = (name: RegExp) => screen.getByRole("button", { name }).getAttribute("aria-expanded");
    expect(expanded(/Needs your review/)).toBe("false");
    expect(expanded(/Waiting on others/)).toBe("false");
    expect(expanded(/Your PRs/)).toBe("true");
    expect(screen.getByRole("button", { name: /Waiting on others/ }).textContent).toContain("1");

    fireEvent.click(screen.getByRole("button", { name: /Needs your review/ }));
    fireEvent.click(screen.getByRole("button", { name: /Your PRs/ }));
    expect(expanded(/Needs your review/)).toBe("true");
    expect(expanded(/Your PRs/)).toBe("false");
    expect(screen.getAllByText("Nothing here")).toHaveLength(1);
  });
});
