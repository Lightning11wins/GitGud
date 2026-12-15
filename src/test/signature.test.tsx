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
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { queryClient } from "@/api/queryClient";
import type { PullCommit } from "@/features/pull/api";
import { CommitList } from "@/features/pull/CommitsTab";
import { useFakeGitHub } from "./app";

const github = useFakeGitHub();

const OID = "8f3c2a1b9d4e5f60718293a4b5c6d7e8f9012345";
const ALICE = { __typename: "User", login: "alice", avatarUrl: "https://avatars.githubusercontent.com/u/2", url: "https://github.com/alice" };

const commit = (isValid: boolean): PullCommit => ({
  oid: OID,
  abbreviatedOid: OID.slice(0, 7),
  messageHeadline: "Fix the login redirect.",
  messageBody: "",
  committedDate: "2026-12-10T18:00:00Z",
  authoredDate: "2026-12-10T18:00:00Z",
  url: `https://github.com/acme/app/commit/${OID}`,
  parents: { nodes: [] },
  authors: { nodes: [{ name: "Alice", email: "alice@example.com", user: ALICE }] },
  signature: { isValid },
});

function renderCommits(commits: PullCommit[], number?: number) {
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <CommitList commits={commits} owner="acme" repo="app" number={number} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("commit signatures", () => {
  it("shows who signed a verified commit, with which key", async () => {
    github().gql("CommitSignature", (vars) => {
      expect(vars).toEqual({ owner: "acme", repo: "app", oid: OID });
      return {
        repository: {
          object: {
            committer: { user: { login: "alice" } },
            signature: {
              __typename: "SshSignature",
              isValid: true,
              state: "VALID",
              email: "alice@example.com",
              verifiedAt: "2026-12-10T18:00:05Z",
              wasSignedByGitHub: false,
              signer: ALICE,
              keyFingerprint: "SHA256:nThbg6kXUpJWGl7E1IGOCspRomTxdCARLviKw6E5SY8",
            },
          },
        },
      };
    });
    renderCommits([commit(true)], 1);
    fireEvent.click(screen.getByRole("button", { name: "Verified" }));
    expect(await screen.findByText("This commit was signed with the committer's verified signature.")).toBeTruthy();
    expect(screen.getByText("SHA256:nThbg6kXUpJWGl7E1IGOCspRomTxdCARLviKw6E5SY8")).toBeTruthy();
    expect(screen.getByRole("link", { name: "alice" }).getAttribute("href")).toBe("/alice");
  });

  it("explains why GitHub couldn't verify a signature", async () => {
    github().gql("CommitSignature", () => ({
      repository: {
        object: {
          committer: { user: { login: "alice" } },
          signature: {
            __typename: "GpgSignature",
            isValid: false,
            state: "UNKNOWN_KEY",
            email: "alice@example.com",
            verifiedAt: null,
            wasSignedByGitHub: false,
            signer: null,
            keyId: "4AEE18F83AFDEB23",
          },
        },
      },
    }));
    renderCommits([commit(false)], 1);
    fireEvent.click(screen.getByRole("button", { name: "Unverified" }));
    expect(await screen.findByText("The key that made this signature isn't on any GitHub account.")).toBeTruthy();
    expect(screen.getByText("4AEE18F83AFDEB23")).toBeTruthy();
  });

  it("labels signatures in a commit list outside a pull request", () => {
    renderCommits([commit(true)]);
    expect(screen.getByRole("button", { name: "Verified" })).toBeTruthy();
  });
});
