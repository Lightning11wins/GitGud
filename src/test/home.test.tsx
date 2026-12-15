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

import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { updateHomePrefs } from "@/features/dashboard/homePrefs";
import { openApp, reload, useFakeGitHub } from "./app";
import { VIEWER } from "./world";

const github = useFakeGitHub();

const AVATAR = "https://avatars.githubusercontent.com/u/2";
const repo = (name: string, pushedAt: string, extra: object = {}) => ({
  name,
  description: null,
  visibility: "PUBLIC",
  isArchived: false,
  isFork: false,
  pushedAt,
  primaryLanguage: null,
  ...extra,
});
const REPOS: Record<string, ReturnType<typeof repo>[]> = {
  [VIEWER.login]: [repo("dotfiles", "2026-03-02T00:00:00Z")],
  acme: [
    repo("api", "2026-03-01T00:00:00Z"),
    repo("web", "2026-02-01T00:00:00Z"),
    repo("old-site", "2025-01-01T00:00:00Z", { isArchived: true }),
    repo("zeta", "2026-04-01T00:00:00Z"),
  ],
};
const counted = (login: string, name: string | null) => ({ login, name, avatarUrl: AVATAR, repositories: { totalCount: REPOS[login].length } });

beforeEach(() => {
  updateHomePrefs({ slots: [null, null, null], openOwners: [], sort: "pushed" });
  const gh = github();
  gh.gql("HomeOwners", () => ({
    viewer: { ...counted(VIEWER.login, VIEWER.name), organizations: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [counted("acme", "Acme Corp")] } },
  }));
  gh.gql("HomeWork", () => ({
    reviews: { issueCount: 2, nodes: [{ repository: { nameWithOwner: "acme/api" } }, { repository: { nameWithOwner: "acme/api" } }] },
    c1: { issueCount: 5 },
    c2: { issueCount: 0 },
    c3: { issueCount: 1 },
  }));
  gh.gql("OwnerRepos", (vars) => {
    const login = vars.login as string;
    const isViewer = login === VIEWER.login;
    return {
      repositoryOwner: {
        __typename: isViewer ? "User" : "Organization",
        login,
        avatarUrl: AVATAR,
        name: isViewer ? VIEWER.name : "Acme Corp",
        ...(isViewer ? { bio: null } : { description: null }),
        repositories: { totalCount: REPOS[login].length, pageInfo: { hasNextPage: false, endCursor: null }, nodes: REPOS[login] },
      },
    };
  });
  gh.gql("HomePins", (vars) => Object.fromEntries(Object.keys(vars).filter((k) => k.startsWith("o")).map((k) => [`p${k.slice(1)}`, { pullRequests: { totalCount: 3 } }])));
});

const ownerToggle = (login: string) => screen.findByRole("button", { name: new RegExp(`^${login}\\b`) });
const pinned = () => screen.getByRole("heading", { name: "Pinned" }).parentElement!.nextElementSibling as HTMLElement;
const tileNames = () => [...pinned().querySelectorAll("[data-slot]")].map((s) => s.getAttribute("data-repo"));

describe("home page", () => {
  it("links each work queue to the dashboard with its search", async () => {
    openApp("/");
    const queue = await screen.findByRole("link", { name: /^5\s*open pull requests by you$/ });
    const url = new URL(queue.getAttribute("href")!, location.origin);
    expect(url.pathname).toBe("/dashboard");
    expect(url.searchParams.get("q")).toBe("is:open is:pr author:@me");
  });

  it("lists the viewer and their organizations, and opens an owner's repositories", async () => {
    openApp("/");
    fireEvent.click(await ownerToggle("acme"));
    expect(await screen.findByRole("link", { name: /^api/ })).toBeTruthy();
    expect(screen.getByText("2 to review")).toBeTruthy();
    // Archived repositories stay folded away.
    expect(screen.queryByRole("link", { name: /old-site/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "1 archived" }));
    expect(screen.getByRole("link", { name: /old-site/ })).toBeTruthy();
    // The repository count and the section's foot both lead to the owner's page.
    expect(screen.getByRole("link", { name: `${REPOS.acme.length} repositories` }).getAttribute("href")).toBe("/acme");
    expect(screen.getByRole("link", { name: "Open acme's page" }).getAttribute("href")).toBe("/acme");
    // The viewer's own section stays collapsed.
    expect(screen.queryByRole("link", { name: /dotfiles/ })).toBeNull();

    await reload("/");
    expect(await screen.findByRole("link", { name: /^api/ })).toBeTruthy();
  });

  it("loads every owner's repositories without expanding them", async () => {
    openApp("/");
    await waitFor(() => expect(github().calls("OwnerRepos").map((c) => c.vars.login).sort()).toEqual(["acme", VIEWER.login].sort()));
    const before = github().calls("OwnerRepos").length;
    fireEvent.click(await ownerToggle("acme"));
    expect(screen.getByRole("link", { name: /^api/ })).toBeTruthy();
    expect(github().calls("OwnerRepos")).toHaveLength(before);
  });

  it("sorts repositories by last push or name", async () => {
    openApp("/");
    fireEvent.click(await ownerToggle("acme"));
    await screen.findByRole("link", { name: /^api/ });
    const names = () => [...document.querySelectorAll(".home-repo-name")].map((n) => n.textContent);
    expect(names()).toEqual(["zeta", "api", "web"]);
    fireEvent.click(screen.getByRole("button", { name: "Name" }));
    expect(names()).toEqual(["api", "web", "zeta"]);
  });

  it("pins a repository into the first empty slot, and unpins it with Delete and Undo", async () => {
    openApp("/");
    fireEvent.click(await ownerToggle("acme"));
    fireEvent.click(await screen.findByRole("button", { name: "Pin acme/api" }));
    fireEvent.click(screen.getByRole("button", { name: "Pin acme/web" }));
    expect(tileNames()).toEqual(["acme/api", "acme/web", null]);
    const tile = within(pinned()).getByRole("link", { name: /^api/ });
    expect(tile.getAttribute("href")).toBe("/acme/api");
    await waitFor(() => expect(within(pinned()).getAllByText("3")).toHaveLength(2));

    act(() => tile.focus());
    fireEvent.keyDown(tile, { key: "Delete" });
    expect(tileNames()).toEqual([null, "acme/web", null]);
    expect(screen.getByText("Unpinned api")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(tileNames()).toEqual(["acme/api", "acme/web", null]);
  });

  it("offers Undo only until the pins change again", async () => {
    updateHomePrefs({ slots: ["acme/api", null, null] });
    openApp("/");
    const tile = within(pinned()).getByRole("link", { name: /^api/ });
    act(() => tile.focus());
    fireEvent.keyDown(tile, { key: "Delete" });
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Add row" }));
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("moves a focused pin with Alt and an arrow key", async () => {
    updateHomePrefs({ slots: ["acme/api", null, "acme/web"] });
    openApp("/");
    const tile = within(pinned()).getByRole("link", { name: /^api/ });
    act(() => tile.focus());
    fireEvent.keyDown(tile, { key: "ArrowRight", altKey: true });
    expect(tileNames()).toEqual([null, "acme/api", "acme/web"]);
    fireEvent.keyDown(tile, { key: "ArrowRight", altKey: true });
    expect(tileNames()).toEqual([null, "acme/web", "acme/api"]);
    expect(document.activeElement?.closest("[data-repo]")?.getAttribute("data-repo")).toBe("acme/api");
  });

  it("adds rows up to the limit and removes empty ones", async () => {
    openApp("/");
    const add = await screen.findByRole("button", { name: "Add row" });
    for (let i = 0; i < 5; i++) fireEvent.click(add);
    expect(tileNames()).toHaveLength(12);
    expect(add.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getAllByRole("button", { name: "Remove row" })[0]);
    expect(tileNames()).toHaveLength(9);
  });

  it("keeps the issue and pull request dashboard at /dashboard", async () => {
    github().gql("DashboardCounts", () => Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`c${i}`, { issueCount: 0 }])));
    openApp("/dashboard");
    expect(await screen.findByRole("navigation", { name: "Filters" })).toBeTruthy();
  });
});
