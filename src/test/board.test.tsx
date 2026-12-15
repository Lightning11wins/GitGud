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
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { updateHomePrefs } from "@/features/dashboard/homePrefs";
import { openApp, useFakeGitHub } from "./app";
import { VIEWER } from "./world";

const github = useFakeGitHub();

const AVATAR = "https://avatars.githubusercontent.com/u/2";
const REPOS: Record<string, string[]> = { [VIEWER.login]: ["dotfiles"], acme: ["api", "web"] };

beforeEach(() => {
  updateHomePrefs({ slots: ["acme/api", "acme/web", null], openOwners: [], sort: "pushed" });
  const gh = github();
  gh.gql("BoardIds", () => ({ search: { issueCount: 0, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } }));
  const counted = (login: string) => ({ login, name: null, avatarUrl: AVATAR, repositories: { totalCount: REPOS[login].length } });
  gh.gql("HomeOwners", () => ({ viewer: { ...counted(VIEWER.login), organizations: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [counted("acme")] } } }));
  gh.gql("OwnerRepos", (vars) => {
    const login = vars.login as string;
    const nodes = REPOS[login].map((name) => ({ name, description: null, visibility: "PUBLIC", isArchived: false, isFork: false, pushedAt: "2026-03-01T00:00:00Z", primaryLanguage: null }));
    const kind = login === VIEWER.login ? { __typename: "User", bio: null } : { __typename: "Organization", description: null };
    return { repositoryOwner: { ...kind, login, avatarUrl: AVATAR, name: null, repositories: { totalCount: nodes.length, pageInfo: { hasNextPage: false, endCursor: null }, nodes } } };
  });
});

/** The repos each board search asked for, sorted. */
const searched = () =>
  [...new Set(github().calls("BoardIds").map((c) => /repo:(\S+)/.exec(c.vars.q)![1]))].sort();
const at = () => decodeURIComponent(location.pathname + location.search);

describe("pull request board", () => {
  it("shows the pinned repositories when the address names none", async () => {
    openApp("/pulls/board");
    await screen.findByRole("button", { name: "Repositories: 2" });
    await waitFor(() => expect(searched()).toEqual(["acme/api", "acme/web"]));
  });

  it("opens an old repo board address on the board for that repo, keeping its search and filter", async () => {
    openApp("/acme/api/pulls?view=board&q=author:bob&waiting=conflicts");
    await waitFor(() => expect(at()).toBe("/pulls/board?repo=acme/api&q=author:bob&waiting=conflicts"));
    expect(screen.getByText("author:bob")).toBeTruthy();
    await waitFor(() => expect(github().calls("BoardIds")[0]?.vars.q).toContain("author:bob"));

    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(at()).toBe("/pulls/board?repo=acme/api&waiting=conflicts");
  });

  it("adds a repository found by name, clears them all, and goes back to the pins", async () => {
    updateHomePrefs({ slots: ["acme/api", null, null] });
    openApp("/pulls/board?repo=acme/api");
    const button = await screen.findByRole("button", { name: "Repositories: acme/api" });
    fireEvent.click(button);
    fireEvent.change(screen.getByPlaceholderText("Search repositories or type owner/name"), { target: { value: "web" } });
    fireEvent.click(await screen.findByRole("option", { name: "acme/web" }));
    fireEvent.click(button);
    expect(at()).toBe("/pulls/board?repo=acme/api&repo=acme/web");
    await waitFor(() => expect(searched()).toEqual(["acme/api", "acme/web"]));

    fireEvent.click(screen.getByRole("button", { name: "Repositories: 2" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(at()).toBe("/pulls/board?repo=");
    expect(screen.getByText(/No repositories chosen/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Repositories: none" }));
    fireEvent.click(screen.getByRole("button", { name: "Only pins" }));
    expect(at()).toBe("/pulls/board");
    expect(screen.getByRole("button", { name: "Repositories: acme/api" })).toBeTruthy();
  });

  it("adds a repository typed as owner/name that isn't among the viewer's", async () => {
    openApp("/pulls/board?repo=acme/api");
    const button = await screen.findByRole("button", { name: "Repositories: acme/api" });
    fireEvent.click(button);
    fireEvent.change(screen.getByPlaceholderText("Search repositories or type owner/name"), { target: { value: "octo/tools" } });
    fireEvent.click(screen.getByRole("option", { name: "octo/tools" }));
    fireEvent.click(button);
    expect(at()).toBe("/pulls/board?repo=acme/api&repo=octo/tools");
  });

  it("refuses names that aren't owner/name and shows the rest", async () => {
    openApp("/pulls/board?repo=acme/api&repo=acme/api%20is:closed&repo=ACME/API");
    expect((await screen.findByRole("alert")).textContent).toBe('Failed to show "acme/api is:closed": repositories are named like owner/name');
    expect(screen.getByRole("button", { name: "Repositories: acme/api" })).toBeTruthy();
  });

  it("links from the home page to the board", async () => {
    openApp("/");
    fireEvent.click(await screen.findByRole("link", { name: "Board" }));
    expect(at()).toBe("/pulls/board");
  });
});
