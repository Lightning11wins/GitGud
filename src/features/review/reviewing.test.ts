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
import { reviewerNames, reviewersOf } from "./reviewing";

const alice = { login: "alice" };
const bob = { login: "bob" };
const review = (login: string, submittedAt: string, state = "COMMENTED") => ({ author: { login }, state, submittedAt });

describe("reviewersOf", () => {
  it("counts a 👀 newer than its reactor's last review", () => {
    const eyes = [{ user: alice, createdAt: "2026-11-02T00:00:00Z" }];
    expect(reviewersOf(eyes, [review("alice", "2026-11-01T00:00:00Z")], "carol")).toEqual([{ user: alice, since: "2026-11-02T00:00:00Z" }]);
    expect(reviewersOf(eyes, [], "carol")).toEqual([{ user: alice, since: "2026-11-02T00:00:00Z" }]);
  });

  it("drops a 👀 the reactor has since reviewed after", () => {
    const eyes = [{ user: alice, createdAt: "2026-11-02T00:00:00Z" }];
    expect(reviewersOf(eyes, [review("alice", "2026-11-03T00:00:00Z", "APPROVED")], "carol")).toEqual([]);
  });

  it("ignores pending reviews, the author's 👀, and deleted accounts", () => {
    const eyes = [
      { user: alice, createdAt: "2026-11-02T00:00:00Z" },
      { user: bob, createdAt: "2026-11-02T00:00:00Z" },
      { user: null, createdAt: "2026-11-02T00:00:00Z" },
    ];
    expect(reviewersOf(eyes, [review("alice", "2026-11-03T00:00:00Z", "PENDING")], "bob")).toEqual([{ user: alice, since: "2026-11-02T00:00:00Z" }]);
  });
});

describe("reviewerNames", () => {
  it("names up to two reviewers and counts the rest", () => {
    expect(reviewerNames(["alice"])).toBe("alice");
    expect(reviewerNames(["alice", "bob"])).toBe("alice and bob");
    expect(reviewerNames(["alice", "bob", "carol"])).toBe("alice and 2 others");
  });
});
