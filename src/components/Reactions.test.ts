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

import { describe, expect, it } from "vitest";
import type { ReactionGroup } from "@/api/types";
import { reactorsLabel } from "./Reactions";

const group = (logins: string[], totalCount: number, viewerHasReacted = false): ReactionGroup => ({
  content: "THUMBS_UP",
  viewerHasReacted,
  reactors: { totalCount, nodes: logins.map((login) => ({ login })) },
});

describe("reactorsLabel", () => {
  it("skips reactors GitHub returns as null or without a login", () => {
    const g: ReactionGroup = { content: "HEART", viewerHasReacted: false, reactors: { totalCount: 3, nodes: [null, {}, { login: "alice" }] } };
    expect(reactorsLabel(g, "me")).toBe("alice and 2 more reacted with heart emoji");
  });

  it("names a single reactor", () => {
    expect(reactorsLabel({ ...group(["greptile-apps[bot]"], 1), content: "EYES" }, "me")).toBe("greptile-apps[bot] reacted with eyes emoji");
  });

  it("counts reactors beyond the fetched names", () => {
    expect(reactorsLabel(group(["alice", "bob"], 5), "me")).toBe("alice, bob, and 3 more reacted with thumbs up emoji");
  });

  it("puts the viewer first as You", () => {
    expect(reactorsLabel(group(["alice", "me"], 2, true), "me")).toBe("You and alice reacted with thumbs up emoji");
  });

  it("follows an optimistic toggle before the server's names arrive", () => {
    expect(reactorsLabel(group(["alice"], 2, true), "me")).toBe("You and alice reacted with thumbs up emoji");
    expect(reactorsLabel(group(["alice", "me"], 1, false), "me")).toBe("alice reacted with thumbs up emoji");
  });
});
