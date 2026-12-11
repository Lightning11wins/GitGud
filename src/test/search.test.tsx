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

import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, renderHook, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { queryClient } from "@/api/queryClient";
import { useSearchList } from "@/features/repo/searchList";
import { navigate, openApp, useFakeGitHub } from "./app";
import { fakeRepo } from "./world";

const github = useFakeGitHub();

describe("repo list search", () => {
  it("hides the previous search's counts until the new ones arrive", async () => {
    const repo = fakeRepo(github());
    repo.addIssue({ title: "Crash on start" });
    repo.addIssue({ title: "Typo in docs" });
    openApp("/acme/app");
    const tab = () => screen.getByRole("link", { name: /^Issues/ });
    await within(tab()).findByText("2");
    const release = github().hold("RepoCounts");
    await navigate("/acme/app?q=is%3Aopen+label%3Abug");
    expect(within(tab()).queryByText("2")).toBeNull();
    expect(within(tab()).getByRole("status", { name: "Loading count" })).toBeTruthy();
    await act(async () => release());
    expect(await within(tab()).findByText("2")).toBeTruthy();
  });

  it("shows cached rows matching a narrower search before GitHub answers", async () => {
    const repo = fakeRepo(github());
    const bug = { id: "L_1", name: "bug", color: "d73a4a", description: null };
    repo.addIssue({ title: "Crash on start", labels: [bug] });
    repo.addIssue({ title: "Typo in docs" });
    openApp("/acme/app");
    await screen.findByText("Typo in docs");
    github().hold("SearchList");
    await navigate("/acme/app?q=is%3Aopen+label%3Abug");
    expect(screen.getByText("Crash on start")).toBeTruthy();
    expect(screen.queryByText("Typo in docs")).toBeNull();
  });

  it("hides the previous repository's description until the new one's arrives", async () => {
    fakeRepo(github());
    openApp("/acme/app");
    await screen.findByText("A fake repository");
    github().hold("RepoCounts");
    await navigate("/acme/other");
    expect(screen.queryByText("A fake repository")).toBeNull();
  });

  it("clears the keyboard selection when the search changes", async () => {
    const repo = fakeRepo(github());
    repo.addIssue({ title: "Crash on start" });
    repo.addIssue({ title: "Typo in docs" });
    openApp("/acme/app");
    await screen.findByText("Typo in docs");
    fireEvent.keyDown(window, { key: "j" });
    expect(document.querySelector('[data-active="true"]')).toBeTruthy();
    await navigate("/acme/app?q=is%3Aopen+sort%3Acreated-asc");
    await screen.findByText("Typo in docs");
    expect(document.querySelector('[data-active="true"]')).toBeNull();
  });
});

describe("useSearchList", () => {
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;

  it("loads who is reviewing each pull request alongside the rows", async () => {
    const pr = { __typename: "PullRequest", id: "PR_1", number: 1, title: "Add caching", url: "", state: "OPEN", isDraft: false, createdAt: "2026-11-01T00:00:00Z", updatedAt: "2026-11-01T00:00:00Z", labels: { nodes: [] }, assignees: { nodes: [] }, repository: { nameWithOwner: "acme/app" }, author: { login: "carol", avatarUrl: "" }, comments: { totalCount: 0 }, reviewDecision: "REVIEW_REQUIRED", totalCommentsCount: 0 };
    const page = (nodes: unknown[]) => ({ issueCount: nodes.length, pageInfo: { hasNextPage: false, endCursor: null }, nodes });
    github().gql("SearchList", () => ({ search: page([pr]) }));
    github().gql("SearchExtras", () => ({
      search: page([
        {
          id: "PR_1",
          author: { login: "carol" },
          eyes: { nodes: [{ user: { login: "alice" }, createdAt: "2026-11-03T00:00:00Z" }, { user: { login: "bob" }, createdAt: "2026-11-02T00:00:00Z" }] },
          latestReviews: { nodes: [{ author: { login: "bob" }, state: "COMMENTED", submittedAt: "2026-11-02T12:00:00Z" }] },
          statusCheckRollup: null,
        },
      ]),
    }));
    const q = "repo:acme/app is:pr is:open";
    const { result } = renderHook(() => useSearchList(["repo-list", "acme", "app", q], q), { wrapper });
    await waitFor(() => expect(result.current.extras).toEqual({ PR_1: { reviewing: ["alice"], checks: null } }));
  });

  it("loads more of a new search while the previous one is still loading more", async () => {
    const repo = fakeRepo(github());
    for (let i = 0; i < 60; i++) repo.addIssue({ title: `Issue ${i}` });
    const all = "repo:acme/app is:open";
    const issues = "repo:acme/app is:open is:issue";
    const { result, rerender } = renderHook(({ q }) => useSearchList(["repo-list", "acme", "app", q], q), { wrapper, initialProps: { q: all } });
    await waitFor(() => expect(result.current.data?.hasNextPage).toBe(true));
    rerender({ q: issues });
    await waitFor(() => expect(result.current.data?.hasNextPage).toBe(true));
    rerender({ q: all });
    const release = github().hold("SearchList");
    act(() => void result.current.loadMore());
    expect(result.current.loadingMore).toBe(true);
    rerender({ q: issues });
    expect(result.current.loadingMore).toBe(false);
    act(() => void result.current.loadMore());
    expect(github().calls("SearchList").filter((c) => c.vars.after).map((c) => c.vars.q)).toEqual([all, issues]);
    await act(async () => release());
  });
});

describe("list filters", () => {
  it("says when a filter's options fail to load", async () => {
    fakeRepo(github());
    github().gql("RepoLabels", () => {
      throw new Error("Resource not accessible by integration");
    });
    openApp("/acme/app");
    fireEvent.click(await screen.findByRole("button", { name: "Labels" }));
    expect(await screen.findByText("Failed to load labels")).toBeTruthy();
  });

  it("says when a picked label can't be searched for", async () => {
    fakeRepo(github()).addLabel('say "hi"');
    openApp("/acme/app");
    const button = await screen.findByRole("button", { name: "Labels" });
    fireEvent.click(button);
    fireEvent.click(await screen.findByRole("option", { name: /say "hi"/ }));
    fireEvent.click(button);
    expect((await screen.findByRole("alert")).textContent).toMatch(/can't quote a value with a double quote/);
  });
});
