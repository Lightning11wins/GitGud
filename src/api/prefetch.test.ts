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
import { speculate } from "./prefetch";

describe("speculate", () => {
  it("keeps running background loads after one throws before returning a promise", async () => {
    const broken = () => {
      throw new TypeError("Cannot read properties of undefined (reading 'id')");
    };
    try {
      speculate("issue:acme/app#1", broken, { lane: "background" });
    } catch {
      // The lane must recover whether or not the throw reaches the caller.
    }
    const next = vi.fn(async () => {});
    speculate("issue:acme/app#2", next, { lane: "background" });
    await vi.waitFor(() => expect(next).toHaveBeenCalled());
  });
});
