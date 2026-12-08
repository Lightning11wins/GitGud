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
import { describe, expect, it } from "vitest";
import { drafts } from "@/lib/drafts";
import { navigate, openApp, settle, useFakeGitHub } from "./app";

const github = useFakeGitHub();

describe("new issue page", () => {
  it("starts empty in another loaded repo, leaving that repo's title draft alone", async () => {
    github().gql("NewIssueRepo", ({ owner, repo }) => ({
      repository: {
        id: `R_${repo}`,
        nameWithOwner: `${owner}/${repo}`,
        viewerPermission: "ADMIN",
        isBlankIssuesEnabled: true,
        contactLinks: [],
        issueTemplates: [],
      },
    }));
    openApp("/acme/lib/issues/new");
    await screen.findByPlaceholderText("Title");
    await navigate("/acme/app/issues/new");
    await screen.findByRole("link", { name: "acme/app" });
    fireEvent.change(await screen.findByPlaceholderText("Title"), { target: { value: "Crash on start" } });
    await waitFor(async () => expect(await drafts.get("acme/app:new-issue:blank:title")).toBe("Crash on start"));

    await navigate("/acme/lib/issues/new");
    await screen.findByRole("link", { name: "acme/lib" });
    expect((screen.getByPlaceholderText("Title") as HTMLInputElement).value).toBe("");
    await settle();
    await new Promise((r) => setTimeout(r, 300));
    expect(await drafts.get("acme/lib:new-issue:blank:title")).toBeUndefined();
  });
});
