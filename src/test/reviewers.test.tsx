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
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { queryClient } from "@/api/queryClient";
import { Reviewers } from "@/features/pull/Reviewers";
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
