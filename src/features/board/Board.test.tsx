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
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ListItem } from "@/features/repo/searchList";
import { auth } from "@/auth/token";
import { updateSettings } from "@/lib/settings";
import { Board, boardColumns, countWaitingOnYou } from "./Board";
import type { BoardData } from "./data";
import { COLUMNS, type Party, type PullFacts } from "./rules";

/** Each repo's board, by `owner/name`. */
const shown = vi.hoisted(() => ({ data: {} as Record<string, BoardData> }));
vi.mock("./data", async (load) => ({
  ...(await load<typeof import("./data")>()),
  useBoards: (repos: string[]) => repos.map((repo) => ({ repo, data: shown.data[repo], error: null, isFetching: false, refetch: () => {} })),
}));

afterEach(() => {
  cleanup();
  shown.data = {};
});

const alice: Party = { login: "alice", avatarUrl: "https://avatars.githubusercontent.com/u/2" };
const bob: Party = { login: "bob", avatarUrl: "https://avatars.githubusercontent.com/u/3" };

/** An open PR opened at `createdAt` that no one has reviewed yet, so it waits on its author. */
function pull(number: number, author: Party, createdAt: string, isDraft = false, repo = "acme/app"): { item: ListItem; facts: PullFacts } {
  const item = { __typename: "PullRequest", id: `PR_${repo}_${number}`, number, title: `Change ${number}`, state: "OPEN", createdAt, updatedAt: createdAt, isDraft, author, repository: { nameWithOwner: repo } } as unknown as ListItem;
  const facts: PullFacts = {
    author,
    isDraft,
    createdAt,
    draftChangedAt: null,
    lastCommitAt: createdAt,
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
  it("puts the viewer's drafts in Your drafts and other people's drafts in Waiting on others", () => {
    const data = board([pull(1, alice, "2026-11-01T00:00:00Z", true), pull(2, alice, "2026-11-05T00:00:00Z"), pull(3, bob, "2026-11-02T00:00:00Z", true)]);
    const cols = boardColumns(data, alice, "alice", { showReviewed: false, sort: "longest", dependencyChecks: [] });
    expect(cols.drafts.map((c) => c.item.number)).toEqual([1]);
    expect(cols.yours.map((c) => c.item.number)).toEqual([2]);
    expect(cols.waiting.map((c) => [c.item.number, c.waits.map((w) => [w.party?.login, w.reason])])).toEqual([[3, [["bob", "draft"]]]]);
  });

  it("orders cards by how long they've waited, either way", () => {
    const data = board([pull(1, alice, "2026-11-05T00:00:00Z"), pull(2, alice, "2026-11-01T00:00:00Z"), pull(3, alice, "2026-11-03T00:00:00Z")]);
    expect(boardColumns(data, alice, "alice", { showReviewed: false, sort: "longest", dependencyChecks: [] }).yours.map((c) => c.item.number)).toEqual([2, 3, 1]);
    expect(boardColumns(data, alice, "alice", { showReviewed: false, sort: "shortest", dependencyChecks: [] }).yours.map((c) => c.item.number)).toEqual([1, 3, 2]);
  });

  it("keeps a PR the viewer approved but hasn't merged in Your review in progress", () => {
    const p = pull(1, bob, "2026-11-01T00:00:00Z");
    const approval = { author: alice, state: "APPROVED" as const, submittedAt: "2026-11-02T00:00:00Z" };
    p.facts = { ...p.facts, latestReviews: [approval], opinions: [approval], reviewDecision: "APPROVED" };
    const cols = boardColumns(board([p]), alice, "alice", { showReviewed: false, sort: "longest", dependencyChecks: [] });
    expect(cols.reviewing.map((c) => [c.item.number, c.waits.map((w) => w.reason)])).toEqual([[1, ["approved"]]]);
  });
});

describe("countWaitingOnYou", () => {
  it("counts PRs in Your PRs, Needs your review, and Your review in progress, but not drafts or ones waiting on others", () => {
    const own = pull(1, alice, "2026-11-01T00:00:00Z");
    const asked = pull(2, bob, "2026-11-01T00:00:00Z");
    asked.facts = { ...asked.facts, requests: [{ reviewer: alice, requestedAt: null }] };
    const approved = pull(3, bob, "2026-11-01T00:00:00Z");
    const approval = { author: alice, state: "APPROVED" as const, submittedAt: "2026-11-02T00:00:00Z" };
    approved.facts = { ...approved.facts, latestReviews: [approval], opinions: [approval], reviewDecision: "APPROVED" };
    const draft = pull(4, alice, "2026-11-01T00:00:00Z", true);
    const others = pull(5, bob, "2026-11-01T00:00:00Z");
    const cols = boardColumns(board([own, asked, approved, draft, others]), alice, "alice", { showReviewed: false, sort: "longest", dependencyChecks: [] });
    expect(countWaitingOnYou(cols)).toBe(3);
  });
});

describe("Board", () => {
  it("starts with every column expanded and remembers the columns the user collapses", () => {
    auth.set({ status: "signed-in", token: "ghp_test", viewer: { login: "alice", name: "Alice", avatarUrl: "", url: "https://github.com/alice" } });
    shown.data["acme/app"] = board([pull(2, alice, "2026-11-05T00:00:00Z"), pull(4, bob, "2026-11-06T00:00:00Z")]);
    const show = () =>
      render(
        <MemoryRouter>
          <Board repos={["acme/app"]} q="" />
        </MemoryRouter>,
      );
    const expanded = (name: RegExp) => screen.getByRole("button", { name }).getAttribute("aria-expanded");
    show();
    expect(COLUMNS.map((c) => expanded(new RegExp(c.title)))).toEqual(COLUMNS.map(() => "true"));

    fireEvent.click(screen.getByRole("button", { name: /Waiting on others/ }));
    expect(screen.getByRole("button", { name: /Waiting on others/ }).textContent).toContain("1");
    cleanup();
    show();
    expect(expanded(/Waiting on others/)).toBe("false");
    expect(JSON.parse(localStorage.getItem("gitgud-settings")!).boardCollapsed).toEqual(["waiting"]);

    fireEvent.click(screen.getByRole("button", { name: /Waiting on others/ }));
    expect(expanded(/Waiting on others/)).toBe("true");
  });

  it("links a PR's dependencies, jumping to ones on the board and opening the rest", () => {
    auth.set({ status: "signed-in", token: "ghp_test", viewer: { login: "alice", name: "Alice", avatarUrl: "", url: "https://github.com/alice" } });
    const blocked = pull(1, bob, "2026-11-05T00:00:00Z");
    blocked.facts = { ...blocked.facts, checks: "FAILURE", failingChecks: [{ name: "dpulls", title: "Depends on  #2 #99" }] };
    shown.data["acme/app"] = board([blocked, pull(2, alice, "2026-11-06T00:00:00Z")]);
    updateSettings({ boardCollapsed: ["yours"] });
    // Give columns room, so their virtualized cards render.
    const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
    const At = () => <output aria-label="location">{useLocation().pathname}</output>;
    render(
      <MemoryRouter initialEntries={["/acme/app/pulls"]}>
        <Board repos={["acme/app"]} q="" />
        <At />
      </MemoryRouter>,
    );
    const at = () => screen.getByLabelText("location").textContent;
    expect(screen.getByRole("link", { name: "#2" }).parentElement?.textContent).toBe("Waiting on #2, #99 to merge");

    fireEvent.click(screen.getByRole("link", { name: "#2" }));
    expect(at()).toBe("/acme/app/pulls");
    expect(screen.getByRole("button", { name: /Your PRs/ }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("link", { name: "Change 2" }).closest(".board-card")?.hasAttribute("data-highlight")).toBe(true);

    fireEvent.click(screen.getByRole("link", { name: "#99" }));
    expect(at()).toBe("/acme/app/pull/99");
    updateSettings({ boardCollapsed: [] });
    height.mockRestore();
  });

  it("shows each card's repository and jumps to a dependency in another repo on the board", () => {
    auth.set({ status: "signed-in", token: "ghp_test", viewer: { login: "alice", name: "Alice", avatarUrl: "", url: "https://github.com/alice" } });
    const blocked = pull(1, alice, "2026-11-05T00:00:00Z");
    blocked.facts = { ...blocked.facts, checks: "FAILURE", failingChecks: [{ name: "dpulls", title: "Depends on acme/lib#1" }] };
    shown.data["acme/app"] = board([blocked]);
    shown.data["acme/lib"] = board([pull(1, alice, "2026-11-06T00:00:00Z", false, "acme/lib")]);
    const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
    render(
      <MemoryRouter>
        <Board repos={["acme/app", "acme/lib"]} q="" />
      </MemoryRouter>,
    );
    expect([...document.querySelectorAll(".board-card-number")].map((e) => e.textContent).sort()).toEqual(["app#1", "lib#1"]);

    fireEvent.click(screen.getByRole("link", { name: "acme/lib#1" }));
    const highlighted = document.querySelector(".board-card[data-highlight]");
    expect(highlighted?.querySelector(".board-card-number")?.textContent).toBe("lib#1");
    height.mockRestore();
  });

  it("lists the viewer's wait first and reveals the parties past the first few on request", () => {
    auth.set({ status: "signed-in", token: "ghp_test", viewer: { login: "alice", name: "Alice", avatarUrl: "", url: "https://github.com/alice" } });
    const reviewers = ["bob", "carol", "dave", "erin"].map((login) => ({ reviewer: { login, avatarUrl: "" }, requestedAt: null }));
    const p = pull(1, alice, "2026-11-01T00:00:00Z");
    p.facts = { ...p.facts, conflicting: true, requests: reviewers };
    shown.data["acme/app"] = board([p]);
    const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
    render(
      <MemoryRouter>
        <Board repos={["acme/app"]} q="" />
      </MemoryRouter>,
    );
    const who = () => [...document.querySelectorAll(".board-wait-who")].map((e) => e.textContent);
    expect(who()[0]).toBe("You");
    expect(who()).toHaveLength(3);

    fireEvent.click(screen.getByRole("button", { name: "and 2 more" }));
    expect(who().sort()).toEqual(["You", "bob", "carol", "dave", "erin"].sort());
    expect(screen.queryByRole("button", { name: /more$/ })).toBeNull();
    height.mockRestore();
  });

  it("shows only PRs waiting on the viewer for the reasons in the address, and clears the filter", () => {
    auth.set({ status: "signed-in", token: "ghp_test", viewer: { login: "alice", name: "Alice", avatarUrl: "", url: "https://github.com/alice" } });
    const conflicted = pull(1, alice, "2026-11-01T00:00:00Z");
    conflicted.facts = { ...conflicted.facts, conflicting: true, requests: [{ reviewer: bob, requestedAt: null }] };
    const failing = pull(2, alice, "2026-11-02T00:00:00Z");
    failing.facts = { ...failing.facts, checks: "FAILURE", requests: [{ reviewer: bob, requestedAt: null }] };
    const asked = pull(3, bob, "2026-11-03T00:00:00Z");
    asked.facts = { ...asked.facts, requests: [{ reviewer: alice, requestedAt: null }] };
    shown.data["acme/app"] = board([conflicted, failing, asked, pull(4, bob, "2026-11-04T00:00:00Z")]);
    const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
    const At = () => <output aria-label="location">{useLocation().search}</output>;
    render(
      <MemoryRouter initialEntries={["/acme/app/pulls?view=board&waiting=conflicts"]}>
        <Board repos={["acme/app"]} q="" />
        <At />
      </MemoryRouter>,
    );
    const titles = () => screen.queryAllByRole("link", { name: /^Change / }).map((a) => a.textContent);
    expect(titles()).toEqual(["Change 1"]);

    fireEvent.click(screen.getByRole("button", { name: "Waiting on you: Merge conflicts" }));
    expect(screen.getAllByRole("option").map((o) => o.textContent).sort()).toEqual(["Checks failing1", "Merge conflicts1", "Review requested1"]);

    fireEvent.click(screen.getByRole("button", { name: "Clear filter" }));
    expect(screen.getByLabelText("location").textContent).toBe("?view=board");
    expect(titles().sort()).toEqual(["Change 1", "Change 2", "Change 3", "Change 4"]);
    height.mockRestore();
  });
});
