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
import { leave, sample, shouldDrop, SHIFT_GRACE_MS, type ShiftState } from "./clickGuard";

const control = () => {
  const el = { closest: () => el, isConnected: true };
  return el as unknown as Element & { isConnected: boolean };
};
const a = control();
const b = control();

function state(under: Element | null): ShiftState {
  return { x: 10, y: 10, under, shiftedAt: 0, arrived: null, inputAt: 0, movedAt: 0 };
}

describe("click guard", () => {
  it("drops a click on a control that just slid under a still pointer", () => {
    const s = state(a);
    sample(s, b, 1000);
    expect(shouldDrop(s, b, 1100, false)).toBe(true);
  });

  it("keeps clicks once the user has had time to see the change", () => {
    const s = state(a);
    sample(s, b, 1000);
    expect(shouldDrop(s, b, 1000 + SHIFT_GRACE_MS + 1, false)).toBe(false);
  });

  it("keeps clicks on the control the user aimed at", () => {
    const s = state(a);
    sample(s, a, 1000);
    expect(shouldDrop(s, a, 1100, false)).toBe(false);
  });

  it("keeps keyboard clicks", () => {
    const s = state(a);
    sample(s, b, 1000);
    expect(shouldDrop(s, b, 1100, true)).toBe(false);
  });

  it("ignores changes caused by the user's own input or pointer movement", () => {
    const clicked = { ...state(a), inputAt: 900 };
    sample(clicked, b, 1000);
    expect(shouldDrop(clicked, b, 1100, false)).toBe(false);
    const moved = { ...state(a), movedAt: 950 };
    sample(moved, b, 1000);
    expect(shouldDrop(moved, b, 1100, false)).toBe(false);
  });

  it("forgets a control that arrived once it's removed", () => {
    const s = state(a);
    const removed = control();
    sample(s, removed, 1000);
    // A click removed it and put `a` back under the pointer.
    removed.isConnected = false;
    s.inputAt = 1050;
    sample(s, a, 1100);
    expect(s.arrived).toBeNull();
  });

  it("forgets the controls once the pointer leaves the page", () => {
    const s = state(a);
    sample(s, b, 1000);
    leave(s);
    expect(s.under).toBeNull();
    expect(s.arrived).toBeNull();
  });
});
