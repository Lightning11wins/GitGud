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

import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CheckContext, CheckRollup, PullMeta } from "./api";
import { checkSources, checksPending, matchesRollup, useCheckPolling } from "./checkPolling";

const fake = vi.hoisted(() => ({
  pull: undefined as unknown,
  restRaw: (() => {}) as (path: string, opts: { etag?: string }) => unknown,
  fetchRollup: (() => {}) as () => unknown,
  GitHubError: class extends Error {
    constructor(
      message: string,
      public status: number,
    ) {
      super(message);
    }
  },
}));
vi.mock("@/api/queryClient", () => ({
  queryClient: {
    getQueryData: () => fake.pull,
    setQueryData: (_key: unknown, pull: unknown) => (fake.pull = pull),
    invalidateQueries: () => Promise.resolve(),
  },
  persistQueryData: () => {},
}));
vi.mock("@/api/client", async (actual) => ({
  GitHubError: fake.GitHubError,
  repoRestPath: (await actual<typeof import("@/api/client")>()).repoRestPath,
  restRaw: (path: string, opts: { etag?: string }) => fake.restRaw(path, opts),
}));
vi.mock("@/api/rateLimit", () => ({ isRateLimitLow: () => false }));
vi.mock("./api", async (original) => ({ ...(await original<object>()), fetchRollup: () => fake.fetchRollup() }));

const RUNS = "/repos/o/r/commits/abc/check-runs?per_page=100";
const STATUS = "/repos/o/r/commits/abc/status?per_page=100";

const run = (status: string, conclusion: string | null = null, id = "CR_kwDOD1jqbs8AAAAfRUXXUQ") =>
  ({ __typename: "CheckRun", id, name: "build", status, conclusion }) as CheckContext;
const status = (state: string, id = "SC_kwDNIULPAAAADcfObqM") => ({ __typename: "StatusContext", id, context: "ci", state }) as CheckContext;
const rollup = (state: CheckRollup["state"], contexts: CheckContext[]): CheckRollup => ({ state, totalCount: contexts.length, hasNextPage: false, endCursor: null, contexts });
const pull = (over: Partial<PullMeta> = {}) =>
  ({ state: "OPEN", headRefOid: "abc", checksForbidden: false, checkRunsHidden: false, rollup: null, baseRef: null, ...over }) as PullMeta;
const finished = rollup("SUCCESS", [run("COMPLETED", "SUCCESS"), status("SUCCESS")]);

describe("checksPending", () => {
  it("is true while a check runs or a required check hasn't reported", () => {
    expect(checksPending(pull({ rollup: rollup("PENDING", [run("IN_PROGRESS"), status("SUCCESS")]) }))).toBe(true);
    expect(checksPending(pull({ rollup: rollup("PENDING", [run("COMPLETED", "SUCCESS"), status("PENDING")]) }))).toBe(true);
    expect(checksPending(pull({ rollup: rollup("EXPECTED", [run("COMPLETED", "SUCCESS")]) }))).toBe(true);
    expect(checksPending(pull({ baseRef: { refUpdateRule: { requiredStatusCheckContexts: ["ci"] } } }))).toBe(true);
  });

  it("is false when every check has finished or there are none", () => {
    expect(checksPending(pull({ rollup: finished }))).toBe(false);
    expect(checksPending(pull())).toBe(false);
  });
});

describe("checkSources", () => {
  it("watches an open PR's checks even when none are pending, since workflows can add more", () => {
    expect(checkSources("o", "r", pull({ rollup: finished }))).toEqual([RUNS, STATUS]);
    expect(checkSources("o", "r", pull())).toEqual([RUNS, STATUS]);
  });

  it("watches a closed PR only while its checks are pending", () => {
    expect(checkSources("o", "r", pull({ state: "MERGED", rollup: finished }))).toEqual([]);
    expect(checkSources("o", "r", pull({ state: "MERGED", rollup: rollup("PENDING", [run("IN_PROGRESS")]) }))).toEqual([RUNS, STATUS]);
  });

  it("skips check runs the token can't read", () => {
    expect(checkSources("o", "r", pull({ checkRunsHidden: true }))).toEqual([STATUS]);
    expect(checkSources("o", "r", pull({ checksForbidden: true, rollup: rollup("PENDING", [run("IN_PROGRESS")]) }))).toEqual([]);
  });
});

describe("matchesRollup", () => {
  const restRun = (status: string, conclusion: string | null = null, node_id = "CR_kwDOD1jqbs8AAAAfRUXXUQ") => ({ node_id, status, conclusion });
  const runs = (...check_runs: ReturnType<typeof restRun>[]) => ({ total_count: check_runs.length, check_runs });

  it("matches listings with the same checks in the same states", () => {
    expect(matchesRollup(runs(restRun("completed", "success")), finished)).toBe(true);
    expect(matchesRollup({ total_count: 1, statuses: [{ node_id: "SC_kwDNIULPAAAADcfObqM", state: "success" }] }, finished)).toBe(true);
    expect(matchesRollup(runs(), null)).toBe(true);
  });

  it("detects checks added or changed since the rollup loaded", () => {
    expect(matchesRollup(runs(restRun("queued")), null)).toBe(false);
    expect(matchesRollup(runs(restRun("completed", "success"), restRun("queued", null, "CR_kwDOD1jqbs8AAAAfRUXlIw")), finished)).toBe(false);
    expect(matchesRollup(runs(restRun("completed", "success")), rollup("PENDING", [run("IN_PROGRESS")]))).toBe(false);
    expect(matchesRollup({ total_count: 1, statuses: [{ node_id: "SC_kwDNIULPAAAADcfObqM", state: "failure" }] }, finished)).toBe(false);
  });

  it("can't match listings past their first page", () => {
    expect(matchesRollup({ ...runs(restRun("completed", "success")), total_count: 101 }, finished)).toBe(false);
  });

  it("compares only the checks both list when the rollup has more than one page", () => {
    const partial = { ...finished, totalCount: 101, hasNextPage: true };
    expect(matchesRollup(runs(restRun("completed", "success")), partial)).toBe(true);
    expect(matchesRollup(runs(restRun("completed", "success"), restRun("completed", "success", "CR_kwDOD1jqbs8AAAAfRUXlIw")), partial)).toBe(true);
    expect(matchesRollup(runs(restRun("in_progress")), partial)).toBe(false);
  });
});

describe("useCheckPolling", () => {
  const reply = (data: unknown, etag?: string) => ({ status: 200, data, headers: new Headers(etag ? { etag } : {}) });
  const listing = (...ids: string[]) => ({ total_count: ids.length, check_runs: ids.map((node_id) => ({ node_id, status: "completed", conclusion: "success" })) });
  const statuses = { total_count: 1, statuses: [{ node_id: "SC_kwDNIULPAAAADcfObqM", state: "success" }] };

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  /** Mounts the hook on an open PR with `finished` checks; `respond` answers each REST request. */
  function poll(respond: (path: string, etag: string | undefined) => unknown) {
    vi.useFakeTimers();
    const p = pull({ rollup: finished, updatedAt: "2026-01-05T10:00:00Z" });
    fake.pull = p;
    const requests: [string, string | undefined][] = [];
    fake.restRaw = async (path, opts) => {
      requests.push([path, opts.etag]);
      return respond(path, opts.etag);
    };
    const reloads = vi.fn(async () => (fake.pull as PullMeta).rollup);
    fake.fetchRollup = reloads;
    renderHook(() => useCheckPolling("o", "r", 7, p));
    return { requests, reloads };
  }

  it("notices changes on a source that sends no ETag", async () => {
    let runs = listing("CR_kwDOD1jqbs8AAAAfRUXXUQ");
    const { reloads } = poll((path) => reply(path === RUNS ? runs : statuses));
    await vi.advanceTimersByTimeAsync(0);
    expect(reloads).not.toHaveBeenCalled();
    runs = listing("CR_kwDOD1jqbs8AAAAfRUXXUQ", "CR_kwDOD1jqbs8AAAAfRUXlIw");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reloads).toHaveBeenCalledOnce();
  });

  it("keeps a change and the working source when the other source is forbidden", async () => {
    const { requests, reloads } = poll((path) => {
      if (path === STATUS) throw new fake.GitHubError(`Failed to GET ${path}: Forbidden`, 403);
      return reply(listing("CR_kwDOD1jqbs8AAAAfRUXlIw"), '"7b2c"');
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(reloads).toHaveBeenCalledOnce();
    requests.length = 0;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(requests).toEqual([[RUNS, '"7b2c"']]);
  });
});
