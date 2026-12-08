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

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { MemoryRouter, useNavigate, type NavigateFunction } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import type { ReviewThread } from "@/api/types";
import { UrlHashProvider } from "@/lib/urlHash";
import { ReviewThreadView } from "./ReviewThread";

const actor = { __typename: "User", login: "octo", avatarUrl: "https://avatars.githubusercontent.com/u/1", url: "https://github.com/octo" } as const;

const thread: ReviewThread = {
  id: "PRRT_kwDOAbc123",
  path: "src/app.ts",
  line: 12,
  originalLine: 12,
  startLine: null,
  originalStartLine: null,
  diffSide: "RIGHT",
  startDiffSide: null,
  isResolved: true,
  isOutdated: false,
  isCollapsed: true,
  subjectType: "LINE",
  viewerCanResolve: true,
  viewerCanUnresolve: true,
  viewerCanReply: true,
  resolvedBy: actor,
  comments: {
    totalCount: 1,
    nodes: [
      {
        id: "PRRC_kwDOAbc456",
        databaseId: 456,
        author: actor,
        authorAssociation: "OWNER",
        body: "Rename this.",
        bodyHTML: "<p>Rename this.</p>",
        createdAt: "2026-01-01T00:00:00Z",
        lastEditedAt: null,
        url: "https://github.com/acme/app/pull/7#discussion_r456",
        diffHunk: "@@ -10,3 +10,3 @@\n a\n-b\n+c",
        state: "SUBMITTED",
        isMinimized: false,
        minimizedReason: null,
        viewerCanUpdate: true,
        viewerCanDelete: true,
        viewerCanReact: true,
        reactionGroups: [],
        pullRequestReview: { id: "PRR_kwDOAbc789", state: "COMMENTED" },
        replyTo: null,
      },
    ],
  },
};

afterEach(cleanup);

describe("ReviewThreadView", () => {
  it("re-renders when the URL hash changes but not other parts of the URL", async () => {
    let navigate!: NavigateFunction;
    const Navigator = () => {
      navigate = useNavigate();
      return null;
    };
    // Every render reads whether the thread is resolved.
    let renders = 0;
    const counted = {
      ...thread,
      get isResolved() {
        renders++;
        return true;
      },
    };
    const view = render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={["/acme/app/pull/7/files"]}>
          <UrlHashProvider>
            <Navigator />
            <ReviewThreadView thread={counted} owner="acme" repo="app" number={7} />
          </UrlHashProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const toggle = () => view.getByRole("button", { name: /(Expand|Collapse) thread/ });
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    const before = renders;
    await act(async () => navigate("/acme/app/pull/7/files?w=1"));
    expect(renders).toBe(before);
    await act(async () => navigate("/acme/app/pull/7/files?w=1#r456"));
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
  });
});
