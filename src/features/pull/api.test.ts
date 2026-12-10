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
import { describe, expect, it, vi } from "vitest";
import { GitHubError } from "@/api/client";
import { deleteBranch, fetchPull, markChanged } from "./api";

const github = vi.hoisted(() => ({ pull: {} as Record<string, unknown>, deleteRef: async () => {} }));
vi.mock("@/api/client", async (actual) => ({
  ...(await actual<object>()),
  gql: async (op: { name: string }) => (op.name === "DeleteRef" ? github.deleteRef() : {
    repository: {
      isPrivate: false,
      mergeCommitAllowed: true,
      squashMergeAllowed: true,
      rebaseMergeAllowed: true,
      deleteBranchOnMerge: false,
      viewerDefaultMergeMethod: "MERGE",
      pullRequest: github.pull,
    },
  }),
}));

const OLD_REF = { id: "REF_kwDOVldZ47NyZWZzL2hlYWRzL3ByLWJvYXJk" };

describe("markChanged", () => {
  it("keeps a deleted branch deleted when a read lags behind the deletion", async () => {
    github.pull = { number: 2, state: "MERGED", headRef: OLD_REF };
    await markChanged("acme", "app", 2, { headRef: OLD_REF }, { headRef: null });
    expect((await fetchPull("acme", "app", 2)).headRef).toBeNull();

    // Restored elsewhere: the read no longer matches the state before the deletion.
    github.pull = { number: 2, state: "MERGED", headRef: { id: "REF_kwDOVldZ47NyZWZzL2hlYWRzL3ByLWJvYXJl" } };
    expect((await fetchPull("acme", "app", 2)).headRef).toEqual({ id: "REF_kwDOVldZ47NyZWZzL2hlYWRzL3ByLWJvYXJl" });
  });

  it("keeps every recent change when a read lags behind all of them", async () => {
    github.pull = { number: 3, state: "OPEN", headRef: OLD_REF };
    await markChanged("acme", "app", 3, { state: "OPEN" }, { state: "MERGED" });
    await markChanged("acme", "app", 3, { headRef: OLD_REF }, { headRef: null });
    const pull = await fetchPull("acme", "app", 3);
    expect(pull.state).toBe("MERGED");
    expect(pull.headRef).toBeNull();
  });
});

describe("deleteBranch", () => {
  it("counts a branch that's already gone as deleted", async () => {
    github.deleteRef = async () => {
      throw new GitHubError("Failed to run GraphQL DeleteRef: Could not resolve to a node", 200, [{ type: "NOT_FOUND" }]);
    };
    await expect(deleteBranch(OLD_REF.id)).resolves.toBeUndefined();
  });

  it("fails when GitHub refuses to delete the branch", async () => {
    github.deleteRef = async () => {
      throw new GitHubError("Failed to run GraphQL DeleteRef: Resource not accessible", 200, [{ type: "FORBIDDEN" }]);
    };
    await expect(deleteBranch(OLD_REF.id)).rejects.toThrow("Resource not accessible");
  });
});
