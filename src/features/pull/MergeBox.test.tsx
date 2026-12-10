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

import "fake-indexeddb/auto";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { keys } from "@/api/keys";
import { clearCache, queryClient } from "@/api/queryClient";
import type { CheckContext, PullMeta } from "./api";
import { MergeBox } from "./MergeBox";

vi.mock("@/api/client", async (actual) => ({ ...(await actual<object>()), rest: async () => ({ message: "Updating pull request branch." }) }));

const pull = (over: Partial<PullMeta> = {}) =>
  ({
    id: "PR_kwDOAbc123",
    number: 7,
    url: "https://github.com/acme/app/pull/7",
    state: "OPEN",
    isDraft: false,
    headRefOid: "4f2a9c1e8b7d6a5f4e3d2c1b0a9f8e7d6c5b4a39",
    headRefName: "fix-crash",
    mergeable: "MERGEABLE",
    mergeStateStatus: "CLEAN",
    reviewDecision: null,
    viewerCanMergeAsAdmin: true,
    viewerCanUpdate: true,
    autoMergeRequest: null,
    latestOpinionatedReviews: { nodes: [] },
    reviewRequests: { nodes: [] },
    commits: { totalCount: 1 },
    repository: { viewerPermission: "ADMIN" },
    mergeSettings: { mergeCommitAllowed: true, squashMergeAllowed: true, rebaseMergeAllowed: true, deleteBranchOnMerge: false, viewerDefaultMergeMethod: "MERGE" },
    baseRef: null,
    rollup: null,
    checksForbidden: false,
    checkRunsHidden: false,
    ...over,
  }) as PullMeta;

const box = (p: PullMeta, refetch = () => {}) => (
  <MemoryRouter>
    <MergeBox pull={p} owner="acme" repo="app" fetchedFresh refetch={refetch} />
  </MemoryRouter>
);

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  await clearCache();
});

describe("MergeBox", () => {
  it("drops the rule bypass once nothing blocks the merge", () => {
    const view = render(box(pull({ mergeStateStatus: "BLOCKED" })));
    fireEvent.click(screen.getByRole("checkbox"));
    expect(screen.getByRole("button", { name: "Bypass rules and merge" })).toBeTruthy();
    view.rerender(box(pull({ mergeStateStatus: "CLEAN" })));
    expect(screen.getByRole("button", { name: "Merge pull request" })).toBeTruthy();
    view.rerender(box(pull({ mergeStateStatus: "BLOCKED" })));
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
  });

  it("waits for required checks that haven't reported alongside ones that have", () => {
    const build = { __typename: "CheckRun", id: "CR_kwDOD1jqbs8AAAAfRUXXUQ", name: "build", status: "COMPLETED", conclusion: "SUCCESS" } as CheckContext;
    const rollup = { state: "SUCCESS" as const, totalCount: 1, hasNextPage: false, endCursor: null, contexts: [build] };
    render(box(pull({ rollup, baseRef: { refUpdateRule: { requiredStatusCheckContexts: ["build", "deploy"] } } })));
    expect(screen.getByText("Some checks haven't completed yet")).toBeTruthy();
    expect(screen.getByText("1 expected, 1 successful checks")).toBeTruthy();
  });

  it("keeps rechecking unknown mergeability, then offers to check again", () => {
    vi.useFakeTimers();
    const refetch = vi.fn();
    render(box(pull({ mergeable: "UNKNOWN" }), refetch));
    for (const wait of [3000, 6000, 12000, 24000, 48000]) {
      const calls = refetch.mock.calls.length;
      act(() => vi.advanceTimersByTime(wait));
      expect(refetch).toHaveBeenCalledTimes(calls + 1);
    }
    act(() => vi.advanceTimersByTime(600_000));
    expect(refetch).toHaveBeenCalledTimes(5);
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    expect(refetch).toHaveBeenCalledTimes(6);
  });

  it("shows a branch update as in progress until GitHub moves the head", async () => {
    const key = keys.pull("acme", "app", 7);
    // GitHub updates the branch in the background, so reads still show it behind at first.
    let read = pull({ mergeStateStatus: "BEHIND" });
    const Live = () => box(useQuery({ queryKey: key, queryFn: async () => read, initialData: read }).data);
    render(
      <QueryClientProvider client={queryClient}>
        <Live />
      </QueryClientProvider>,
    );
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Update branch" })));
    expect(await screen.findByText("Checking for the ability to merge automatically...")).toBeTruthy();
    expect(screen.queryByText("This branch is out-of-date with the base branch")).toBeNull();

    read = pull({ headRefOid: "9c3e1b7a5d2f4e6c8a0b1d3f5e7a9c2b4d6f8e1a", mergeStateStatus: "CLEAN" });
    await act(() => queryClient.invalidateQueries({ queryKey: key }));
    expect(await screen.findByText("No conflicts with base branch")).toBeTruthy();
    expect(screen.queryByText("Checking for the ability to merge automatically...")).toBeNull();
  });
});
