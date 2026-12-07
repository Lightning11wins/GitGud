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
import { dependencyNumbers } from "./dependencies";

describe("dependencyNumbers", () => {
  it("finds every PR a body depends on, in order, once each", () => {
    const body = "Adds the export button.\n\nDepends on #12\ndepends on #9 and Depends on #12.\n\nFixes #30";
    expect(dependencyNumbers(body)).toEqual([12, 9]);
  });

  it("finds none without the phrase", () => {
    expect(dependencyNumbers("Follow-up to #12. Dependson #4, depends on 5")).toEqual([]);
  });
});
