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
import { addRow, placePin, removeRow } from "./homePrefs";

describe("pin slots", () => {
  it("fills an empty slot", () => {
    expect(placePin([null, "a/x", null], "a/y", 2)).toEqual([null, "a/x", "a/y"]);
  });

  it("replaces a filled slot with a repository from a list", () => {
    expect(placePin(["a/x", null, null], "a/y", 0)).toEqual(["a/y", null, null]);
  });

  it("moves a pinned repository, swapping with what the target held", () => {
    expect(placePin(["a/x", null, "a/y"], "a/x", 1)).toEqual([null, "a/x", "a/y"]);
    expect(placePin(["a/x", null, "a/y"], "a/x", 2)).toEqual(["a/y", null, "a/x"]);
  });

  it("removes only empty rows", () => {
    const slots = addRow(["a/x", null, null]);
    expect(removeRow(slots, 1)).toEqual(["a/x", null, null]);
    expect(() => removeRow(slots, 0)).toThrow(/holds pins/);
  });

  it("stops at 4 rows", () => {
    let slots: (string | null)[] = [];
    for (let i = 0; i < 4; i++) slots = addRow(slots);
    expect(() => addRow(slots)).toThrow(/4 rows/);
  });
});
