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

import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { EventRow } from "./Events";
import type { EventItem } from "./types";

const actor = { login: "octocat", avatarUrl: "", url: "https://github.com/octocat" };
const ref = (__typename: string, number: number, title: string, nameWithOwner = "acme/app") =>
  ({ __typename, number, title, url: `https://github.com/${nameWithOwner}/${number}`, state: "OPEN", repository: { nameWithOwner } });

describe("EventRow", () => {
  it("links a same-repo connected pull request, not the issue itself", () => {
    const item = {
      __typename: "ConnectedEvent",
      id: "CE_1",
      actor,
      createdAt: "2026-07-27T12:00:00Z",
      source: ref("Issue", 1, "Crash on start"),
      subject: ref("PullRequest", 2, "Fix the crash"),
    } as unknown as EventItem;
    render(<MemoryRouter><EventRow item={item} repo="acme/app" number={2} /></MemoryRouter>);
    expect(screen.getByRole("link", { name: /Crash on start/ }).getAttribute("href")).toBe("/acme/app/issues/1");
  });
});
