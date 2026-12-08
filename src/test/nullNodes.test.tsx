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

import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { openApp, useFakeGitHub } from "./app";

const github = useFakeGitHub();

const repo = (name: string) => ({
  name,
  description: null,
  visibility: "PUBLIC",
  isArchived: false,
  isFork: false,
  pushedAt: "2026-01-01T00:00:00Z",
  primaryLanguage: null,
});

describe("lists where GitHub returns null for items the token can't see", () => {
  it("lists an owner's other repositories", async () => {
    github().gql("OwnerRepos", () => ({
      repositoryOwner: {
        __typename: "Organization",
        login: "acme",
        avatarUrl: "https://avatars.githubusercontent.com/u/2",
        name: "Acme",
        description: null,
        repositories: { totalCount: 3, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [repo("app"), null, repo("docs")] },
      },
    }));
    openApp("/acme");
    expect(await screen.findByRole("link", { name: "docs" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "app" })).toBeTruthy();
  });

  it("lists the viewer's other organizations", async () => {
    const org = (login: string) => ({ login, name: null, description: null, avatarUrl: "https://avatars.githubusercontent.com/u/2" });
    github().gql("ViewerOrganizations", () => ({
      viewer: { organizations: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [org("acme"), null, org("globex")] } },
    }));
    openApp("/settings/organizations");
    expect(await screen.findByRole("link", { name: "globex" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "acme" })).toBeTruthy();
  });
});
