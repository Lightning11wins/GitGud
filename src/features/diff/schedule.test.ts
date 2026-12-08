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

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type IdleCallback = (deadline: { didTimeout: boolean; timeRemaining: () => number }) => void;

let idle: { cb: IdleCallback; options?: IdleRequestOptions }[];
const requestIdle = vi.fn((cb: IdleCallback, options?: IdleRequestOptions) => idle.push({ cb, options }));

/** Runs the oldest pending idle callback with `ms` of idle time left. */
function runIdle(ms: number, didTimeout = false) {
  const next = idle.shift();
  if (!next) throw new Error("Failed to run an idle callback: none is pending");
  act(() => next.cb({ didTimeout, timeRemaining: () => ms }));
}

/** A chunk far from the viewport, waiting for its idle turn. */
async function farChunk() {
  const { useScheduled } = await import("./schedule");
  const ref = { current: document.createElement("div") };
  return renderHook(() => useScheduled(ref, true, 40));
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  vi.advanceTimersByTime(10_000);
  idle = [];
  requestIdle.mockClear();
  vi.stubGlobal("requestIdleCallback", requestIdle);
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      unobserve() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useScheduled", () => {
  it("grants a far chunk once the main thread is idle", async () => {
    const { result } = await farChunk();
    expect(result.current).toBe(false);
    runIdle(10);
    expect(result.current).toBe(true);
  });

  it("waits out a scroll without asking for idle callbacks", async () => {
    const { result } = await farChunk();
    window.dispatchEvent(new Event("scroll"));
    runIdle(10);
    vi.advanceTimersByTime(149);
    expect(result.current).toBe(false);
    expect(requestIdle).toHaveBeenCalledTimes(1);

    act(() => vi.advanceTimersByTime(1));
    expect(requestIdle).toHaveBeenCalledTimes(2);
    runIdle(10);
    expect(result.current).toBe(true);
  });

  it("works only in idle time, and waits for the next idle period when none is left", async () => {
    const { result } = await farChunk();
    expect(idle[0].options?.timeout).toBeUndefined();
    runIdle(0);
    expect(result.current).toBe(false);
    expect(idle).toHaveLength(1);
    runIdle(10);
    expect(result.current).toBe(true);
  });
});
