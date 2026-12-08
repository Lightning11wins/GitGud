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

import { afterEach, describe, expect, it, vi } from "vitest";
import { HOVER_DELAY_MS, installLinkPrefetch, registerPrefetcher, speculate } from "./prefetch";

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

describe("installLinkPrefetch", () => {
  afterEach(() => vi.useRealTimers());

  it("prefetches a link hovered again after the pointer left the page", async () => {
    vi.useFakeTimers();
    const load = vi.fn(async () => {});
    registerPrefetcher("issue", load);
    installLinkPrefetch();
    const link = document.createElement("a");
    link.href = "/acme/app/issues/7";
    document.body.append(link);
    const hover = () => link.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));

    hover();
    await vi.advanceTimersByTimeAsync(HOVER_DELAY_MS);
    expect(load).toHaveBeenCalledTimes(1);
    document.documentElement.dispatchEvent(new PointerEvent("pointerleave"));
    await vi.advanceTimersByTimeAsync(60_000);
    hover();
    await vi.advanceTimersByTimeAsync(HOVER_DELAY_MS);
    expect(load).toHaveBeenCalledTimes(2);
  });
});
