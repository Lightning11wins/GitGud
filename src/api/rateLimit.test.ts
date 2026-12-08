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

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("idb-keyval", () => ({ createStore: () => undefined, get: async () => undefined, set: async () => {}, del: async () => {}, clear: async () => {} }));

const { auth, signOut } = await import("@/auth/token");
const { clearRateLimits, mergeRateLimits, rateLimits, recordRateLimit } = await import("./rateLimit");

const now = 1_700_000_000_000;
const reset = now / 1000 + 600;
const viewer = (login: string) => ({ login, name: null, avatarUrl: "", url: "" });

beforeEach(() => {
  vi.useFakeTimers({ now });
  clearRateLimits();
});
afterEach(() => vi.useRealTimers());

describe("mergeRateLimits", () => {
  it("keeps the lowest remaining within a window", () => {
    mergeRateLimits({ graphql: { remaining: 4000, limit: 5000, reset } });
    mergeRateLimits({ graphql: { remaining: 4100, limit: 5000, reset } });
    expect(rateLimits.get().graphql?.remaining).toBe(4000);
    mergeRateLimits({ graphql: { remaining: 3900, limit: 5000, reset } });
    expect(rateLimits.get().graphql?.remaining).toBe(3900);
  });

  it("shows the most spent of several running windows", () => {
    mergeRateLimits({ graphql: { remaining: 4900, limit: 5000, reset: reset + 1800 } });
    mergeRateLimits({ graphql: { remaining: 4950, limit: 5000, reset } });
    expect(rateLimits.get().graphql?.remaining).toBe(4900);
    mergeRateLimits({ graphql: { remaining: 4800, limit: 5000, reset } });
    expect(rateLimits.get().graphql?.remaining).toBe(4800);
    mergeRateLimits({ graphql: { remaining: 4899, limit: 5000, reset: reset + 1800 } });
    expect(rateLimits.get().graphql?.remaining).toBe(4800);
  });

  it("shows the other window when the most spent one resets", () => {
    mergeRateLimits({ graphql: [{ remaining: 10, limit: 5000, reset }, { remaining: 4000, limit: 5000, reset: reset + 1800 }] });
    expect(rateLimits.get().graphql?.remaining).toBe(10);
    vi.advanceTimersByTime(600_000);
    expect(rateLimits.get().graphql).toEqual({ remaining: 4000, limit: 5000, reset: reset + 1800 });
  });

  it("ignores readings whose window already reset", () => {
    mergeRateLimits({ core: { remaining: 10, limit: 5000, reset: now / 1000 - 1 } });
    expect(rateLimits.get().core).toBeUndefined();
  });

  it("drops each window when it resets", () => {
    mergeRateLimits({ search: { remaining: 20, limit: 30, reset: now / 1000 + 60 }, core: { remaining: 10, limit: 5000, reset } });
    vi.advanceTimersByTime(60_000);
    expect(rateLimits.get()).toEqual({ core: { remaining: 10, limit: 5000, reset } });
    vi.advanceTimersByTime(540_000);
    expect(rateLimits.get()).toEqual({});
  });
});

describe("recordRateLimit", () => {
  it("merges the response's rate limit headers", () => {
    const headers = (remaining: number) =>
      new Headers({ "x-ratelimit-resource": "graphql", "x-ratelimit-remaining": String(remaining), "x-ratelimit-limit": "5000", "x-ratelimit-reset": String(reset) });
    recordRateLimit(headers(4000));
    recordRateLimit(headers(4002));
    expect(rateLimits.get().graphql).toEqual({ remaining: 4000, limit: 5000, reset });
  });

  it("ignores empty and non-numeric headers", () => {
    const headers = (remaining: string, limit = "5000") =>
      new Headers({ "x-ratelimit-resource": "core", "x-ratelimit-remaining": remaining, "x-ratelimit-limit": limit, "x-ratelimit-reset": String(reset) });
    recordRateLimit(headers(""));
    recordRateLimit(headers("many"));
    recordRateLimit(headers("10", ""));
    expect(rateLimits.get().core).toBeUndefined();
  });
});

describe("account changes", () => {
  it("clears the limits when another account signs in", () => {
    auth.set({ status: "signed-in", token: "a", viewer: viewer("alice") });
    mergeRateLimits({ core: { remaining: 10, limit: 5000, reset } });
    auth.set({ status: "signed-out", token: null, viewer: null, rejected: viewer("alice") });
    auth.set({ status: "signed-in", token: "a2", viewer: viewer("alice") });
    expect(rateLimits.get().core?.remaining).toBe(10);
    auth.set({ status: "signed-in", token: "b", viewer: viewer("bob") });
    expect(rateLimits.get()).toEqual({});
  });

  it("forgets every reading on sign-out", async () => {
    auth.set({ status: "signed-in", token: "a", viewer: viewer("alice") });
    mergeRateLimits({ core: { remaining: 10, limit: 5000, reset } });
    await signOut();
    expect(rateLimits.get()).toEqual({});
  });
});
