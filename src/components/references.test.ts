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
import { parseReference } from "./references";

describe("parseReference", () => {
  it("reads issue and pull request paths", () => {
    expect(parseReference("/LightSys/centrallix/pull/170")).toEqual({ owner: "LightSys", repo: "centrallix", number: 170 });
    expect(parseReference("/cli/cli/issues/42")).toEqual({ owner: "cli", repo: "cli", number: 42 });
  });

  it("rejects links to comments and other pages", () => {
    expect(parseReference("/cli/cli/issues/42#issuecomment-1")).toBeNull();
    expect(parseReference("/cli/cli/pull/42/files")).toBeNull();
    expect(parseReference("https://example.com/cli/cli/issues/42")).toBeNull();
  });

  it("rejects numbers no issue can have, which GraphQL's Int can't hold", () => {
    expect(parseReference("/cli/cli/issues/2147483647")).toEqual({ owner: "cli", repo: "cli", number: 2147483647 });
    expect(parseReference("/cli/cli/issues/99999999999")).toBeNull();
    expect(parseReference("/cli/cli/pull/0")).toBeNull();
  });
});
