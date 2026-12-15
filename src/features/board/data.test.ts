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
import { fakeGitHub, type FakeGitHub } from "@/test/fakeGitHub";
import type { PullFacts } from "./rules";

vi.mock("idb-keyval", () => ({
  createStore: () => undefined,
  get: async () => undefined,
  getMany: async () => [],
  set: async () => {},
  del: async () => {},
  clear: async () => {},
  entries: async () => [],
  keys: async () => [],
  promisifyRequest: async () => undefined,
}));

const { auth } = await import("@/auth/token");
const { queryClient } = await import("@/api/queryClient");
const { keys } = await import("@/api/keys");
const { boardQuery } = await import("./data");
type BoardData = import("./data").BoardData;

const OWNER = "acme";
const REPO = "app";
const UPDATED = "2026-12-01T10:00:00Z";
const alice = { login: "alice", avatarUrl: "https://avatars.githubusercontent.com/u/2" };
const bob = { login: "bob", avatarUrl: "https://avatars.githubusercontent.com/u/3" };

const row = {
  __typename: "PullRequest",
  id: "PR_kwDOAbc042",
  number: 42,
  title: "Add retry to the uploader",
  url: `https://github.com/${OWNER}/${REPO}/pull/42`,
  state: "OPEN",
  createdAt: "2026-11-30T09:00:00Z",
  updatedAt: UPDATED,
  labels: { nodes: [] },
  assignees: { nodes: [] },
  repository: { nameWithOwner: `${OWNER}/${REPO}` },
  isDraft: false,
  author: alice,
  comments: { totalCount: 0 },
  reviewDecision: "REVIEW_REQUIRED",
  totalCommentsCount: 1,
};

const node = {
  ...row,
  mergeable: "MERGEABLE",
  statusCheckRollup: null,
  reviewRequests: { nodes: [] },
  latestReviews: { nodes: [{ author: { __typename: "User", ...bob }, state: "COMMENTED", submittedAt: "2026-12-01T09:00:00Z" }] },
  latestOpinionatedReviews: { nodes: [] },
  pendingReviews: { nodes: [] },
  eyes: { nodes: [] },
  reviewThreads: { totalCount: 1 },
  timelineItems: { nodes: [] },
  commits: { nodes: [{ commit: { committedDate: "2026-11-30T09:00:00Z" } }] },
  recentComments: { nodes: [] },
};

/** Bob's thread on the PR, still unresolved when the board last read it. */
const openThread: PullFacts["threads"] = [{ opener: bob, last: { author: bob, createdAt: "2026-12-01T09:00:00Z", pending: false, thumbsUp: [] } }];

function cachedBoard(readAt: number): BoardData {
  return {
    items: [row] as unknown as BoardData["items"],
    total: 1,
    hasNextPage: false,
    endCursor: null,
    facts: { [row.id]: { threads: openThread } as PullFacts },
    threadsRead: { [row.id]: { updatedAt: UPDATED, at: readAt } },
    teams: {},
    stamp: `1:${UPDATED}`,
    loadedAt: readAt,
  };
}

let gh: FakeGitHub;

type Node = Omit<typeof node, "statusCheckRollup"> & { statusCheckRollup: { state: string; contexts?: unknown } | null };

/** Answers the board's search with `pulls`, 100 per page, and returns check details only for PRs the board asks for them. */
function serve(pulls: Node[]) {
  gh.gql("BoardIds", (vars) => {
    const start = vars.after ? 100 : 0;
    const page = pulls.slice(start, start + 100);
    const hasNextPage = start + 100 < pulls.length;
    return {
      search: {
        issueCount: pulls.length,
        pageInfo: { hasNextPage, endCursor: hasNextPage ? "Y3Vyc29yOjEwMA==" : null },
        nodes: page.map((p) => ({ id: p.id, statusCheckRollup: p.statusCheckRollup && { state: p.statusCheckRollup.state } })),
      },
    };
  });
  const find = (id: string) => pulls.find((p) => p.id === id);
  gh.gql("BoardPulls", (vars) => ({
    pulls: (vars.ids as string[]).map((id) => {
      const p = find(id)!;
      return { ...p, statusCheckRollup: p.statusCheckRollup && { state: p.statusCheckRollup.state } };
    }),
    failing: (vars.failing as string[]).map(find),
  }));
}

beforeEach(() => {
  gh = fakeGitHub();
  vi.stubGlobal("fetch", gh.fetch);
  auth.set({ status: "signed-in", token: "ghp_test", viewer: { login: "alice", name: "Alice", avatarUrl: "", url: "https://github.com/alice" } });
  queryClient.clear();
  gh.gql("BoardStamp", () => ({ search: { issueCount: 1, nodes: [{ updatedAt: UPDATED }] } }));
  serve([node]);
  // Bob resolved the thread, which leaves the PR's updatedAt alone.
  gh.gql("BoardThreads", () => ({ p0: { reviewThreads: { pageInfo: { hasNextPage: false }, nodes: [] } } }));
});

afterEach(() => {
  queryClient.clear();
  vi.unstubAllGlobals();
});

const load = () => queryClient.fetchQuery({ ...boardQuery(OWNER, REPO, ""), staleTime: 0 });

describe("board loads", () => {
  it("reread everything the first time after the page opens, even when the PR's updatedAt is unchanged", async () => {
    const q = boardQuery(OWNER, REPO, "");
    queryClient.setQueryData(q.queryKey, cachedBoard(performance.timeOrigin - 60_000));

    const data = await load();

    expect(gh.calls("BoardPulls")).toHaveLength(1);
    expect(gh.calls("BoardThreads")).toHaveLength(1);
    expect(data.facts[row.id].threads).toEqual([]);
  });

  it("keep data read since the page opened when the stamp is unchanged", async () => {
    const q = boardQuery(OWNER, REPO, "");
    queryClient.setQueryData(q.queryKey, cachedBoard(Date.now()));

    const data = await load();

    expect(gh.calls("BoardStamp")).toHaveLength(1);
    expect(gh.calls("BoardPulls")).toHaveLength(0);
    expect(data.facts[row.id].threads).toEqual(openThread);
  });

  it("read who gave each thread's last comment a 👍", async () => {
    const actor = (p: typeof bob) => ({ __typename: "User", ...p });
    gh.gql("BoardThreads", () => ({
      p0: {
        reviewThreads: {
          pageInfo: { hasNextPage: false },
          nodes: [
            {
              isResolved: false,
              opener: { nodes: [{ author: actor(bob) }] },
              latest: { nodes: [{ author: actor(bob), createdAt: "2026-12-01T09:00:00Z", state: "SUBMITTED", thumbsUp: { nodes: [{ user: { login: "alice" } }, { user: null }] } }] },
            },
          ],
        },
      },
    }));

    const data = await load();

    expect(data.facts[row.id].threads[0].last.thumbsUp).toEqual(["alice"]);
  });

  it("count the viewer's 👍 in threads the PR page cached, whose reactor lists leave the viewer out", async () => {
    const comment = {
      author: bob,
      createdAt: "2026-12-01T09:00:00Z",
      state: "SUBMITTED",
      reactionGroups: [{ content: "THUMBS_UP", viewerHasReacted: true, reactors: { totalCount: 1, nodes: [] } }],
    };
    queryClient.setQueryData(keys.reviewThreads(OWNER, REPO, row.number), [{ isResolved: false, comments: { totalCount: 1, nodes: [comment] } }]);

    const data = await load();

    expect(gh.calls("BoardThreads")).toHaveLength(0);
    expect(data.facts[row.id].threads[0].last.thumbsUp).toEqual(["alice"]);
  });

  it("load every PR the search finds, in search order", async () => {
    const pulls = Array.from({ length: 130 }, (_, i) => ({ ...node, id: `PR_kwDOAbc${1000 + i}`, number: 1000 + i, reviewThreads: { totalCount: 0 } }));
    serve(pulls);

    const data = await load();

    expect(data.items.map((i) => i.number)).toEqual(pulls.map((p) => p.number));
  });

  it("wait out a secondary rate limit for as long as GitHub asks, then finish", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      const pulls = Array.from({ length: 50 }, (_, i) => ({ ...node, id: `PR_kwDOAbc${1000 + i}`, number: 1000 + i, reviewThreads: { totalCount: 0 } }));
      serve(pulls);
      const limit = new Response(JSON.stringify({ message: "You have exceeded a secondary rate limit. Please wait a few minutes before you try again." }), {
        status: 403,
        headers: { "Content-Type": "application/json", "Retry-After": "60" },
      });
      let limited = false;
      vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
        if (limited || !String(init?.body).includes("query BoardPulls")) return gh.fetch(input, init);
        limited = true;
        return limit;
      });

      let done = false;
      const loading = load().then((data) => ((done = true), data));
      await vi.advanceTimersByTimeAsync(59_000);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(1_000);

      expect((await loading).items.map((i) => i.number)).toEqual(pulls.map((p) => p.number));
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("boards loading at once", () => {
  const REPOS = ["app", "api", "web", "docs"];
  const loadAll = () => Promise.all(REPOS.map((repo) => queryClient.fetchQuery({ ...boardQuery(OWNER, repo, ""), staleTime: 0 })));

  /** Each repo's board finds 50 PRs with threads, and their threads are all resolved. */
  beforeEach(() => {
    serve(Array.from({ length: 50 }, (_, i) => ({ ...node, id: `PR_kwDOAbc${1000 + i}`, number: 1000 + i })));
    gh.gql("BoardThreads", (vars) => Object.fromEntries(Object.keys(vars).map((_, i) => [`p${i}`, { reviewThreads: { pageInfo: { hasNextPage: false }, nodes: [] } }])));
  });

  /** Answers every request after `ms`, counting how many are in flight; `respond` may answer one itself. */
  function track(ms: number, respond?: (body: string) => Response | undefined) {
    const counts = { inFlight: 0, peak: 0, startedWith: [] as number[] };
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      counts.startedWith.push(counts.inFlight);
      counts.peak = Math.max(counts.peak, ++counts.inFlight);
      try {
        await new Promise((resolve) => setTimeout(resolve, ms));
        return respond?.(String(init?.body)) ?? (await gh.fetch(input, init));
      } finally {
        counts.inFlight--;
      }
    });
    return counts;
  }

  it("keep at most 3 board requests in flight across every repo", async () => {
    const requests = track(5);

    await loadAll();

    expect(gh.calls("BoardPulls")).toHaveLength(REPOS.length * 3);
    expect(requests.peak).toBeGreaterThan(1);
    expect(requests.peak).toBeLessThanOrEqual(3);
  });

  it("send board requests one at a time across every repo after one hits a secondary rate limit", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      let limitedAt: number | undefined;
      const requests = track(100, (body) => {
        if (limitedAt !== undefined || !body.includes("query BoardPulls")) return undefined;
        limitedAt = requests.startedWith.length;
        return new Response(JSON.stringify({ message: "You have exceeded a secondary rate limit. Please wait a few minutes before you try again." }), {
          status: 403,
          headers: { "Content-Type": "application/json", "Retry-After": "60" },
        });
      });

      const loading = loadAll();
      await vi.advanceTimersByTimeAsync(120_000);
      const boards = await loading;

      expect(boards.map((b) => b.items.length)).toEqual(REPOS.map(() => 50));
      expect(requests.startedWith.slice(limitedAt).every((n) => n === 0)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("hold a board that starts during a secondary rate limit's wait until the wait ends", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      let limitedAt: number | undefined;
      const requests = track(100, (body) => {
        if (limitedAt !== undefined || !body.includes("query BoardPulls")) return undefined;
        limitedAt = requests.startedWith.length;
        return new Response(JSON.stringify({ message: "You have exceeded a secondary rate limit. Please wait a few minutes before you try again." }), {
          status: 403,
          headers: { "Content-Type": "application/json", "Retry-After": "60" },
        });
      });

      const first = queryClient.fetchQuery({ ...boardQuery(OWNER, REPOS[0], ""), staleTime: 0 });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(limitedAt).toBeDefined();
      const second = queryClient.fetchQuery({ ...boardQuery(OWNER, REPOS[1], ""), staleTime: 0 });
      await vi.advanceTimersByTimeAsync(40_000);
      expect(requests.startedWith).toHaveLength(limitedAt!);
      await vi.advanceTimersByTimeAsync(120_000);

      expect((await Promise.all([first, second])).map((b) => b.items.length)).toEqual([50, 50]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("board facts", () => {
  const withChecks = (contexts: unknown[], hasNextPage = false) => serve([{ ...node, statusCheckRollup: { state: "FAILURE", contexts: { pageInfo: { hasNextPage }, nodes: contexts } } }]);

  it("list failing check runs with their titles, and failing statuses", async () => {
    withChecks([
      { name: "dpulls", conclusion: "FAILURE", title: "Depends on  #97 #170" },
      { name: "build", conclusion: "SUCCESS", title: "Build passed" },
      { name: "lint", conclusion: null, title: null },
      { context: "ci/jenkins", state: "ERROR" },
      { context: "ci/docs", state: "SUCCESS" },
    ]);
    const data = await load();
    expect(data.facts[row.id].failingChecks).toEqual([
      { name: "dpulls", title: "Depends on  #97 #170" },
      { name: "ci/jenkins", title: null },
    ]);
  });

  it("leave failing checks unknown when there are too many to list", async () => {
    withChecks([{ name: "build", conclusion: "SUCCESS", title: "Build passed" }], true);
    const data = await load();
    expect(data.facts[row.id].failingChecks).toBeNull();
  });

  it("read checks only for PRs whose checks fail", async () => {
    const checks = (state: string) => ({ state, contexts: { pageInfo: { hasNextPage: false }, nodes: [] } });
    const passing = { ...node, reviewThreads: { totalCount: 0 }, statusCheckRollup: checks("SUCCESS") };
    const failing = { ...passing, id: "PR_kwDOAbc043", number: 43, statusCheckRollup: checks("FAILURE") };
    serve([passing, failing]);
    await load();
    expect(gh.calls("BoardPulls").map((c) => c.vars)).toEqual([{ ids: [node.id], failing: [failing.id] }]);
  });

  it("leave failing checks unknown when checks started failing after the search", async () => {
    serve([{ ...node, statusCheckRollup: { state: "SUCCESS" } }]);
    gh.gql("BoardPulls", () => ({ pulls: [{ ...node, statusCheckRollup: { state: "FAILURE" } }], failing: [] }));
    const data = await load();
    expect(data.facts[row.id]).toMatchObject({ checks: "FAILURE", failingChecks: null });
  });

  it("list no failing checks for PRs whose checks pass", async () => {
    serve([{ ...node, statusCheckRollup: { state: "SUCCESS" } }]);
    const data = await load();
    expect(data.facts[row.id].failingChecks).toEqual([]);
  });
});
