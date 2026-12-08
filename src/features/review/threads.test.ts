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
import { keys } from "@/api/keys";
import type { ReactionGroup, ReviewComment, ReviewThread } from "@/api/types";
import { fakeGitHub, type FakeGitHub } from "@/test/fakeGitHub";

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
const { fetchReviewThreads } = await import("./threads");
const { addSingleComment } = await import("./pending");

const OWNER = "acme";
const REPO = "app";
const NUMBER = 42;

let gh: FakeGitHub;

function rawComment(id: string, groups: { content: ReactionGroup["content"]; viewerHasReacted: boolean; totalCount: number }[] = []): ReviewComment {
  return {
    id,
    databaseId: Number(id.replace(/\D/g, "")) || 1,
    author: { __typename: "User", login: "alice", avatarUrl: "https://avatars.githubusercontent.com/u/2", url: "https://github.com/alice" },
    authorAssociation: "MEMBER",
    body: `Comment ${id}`,
    bodyHTML: `<p>Comment ${id}</p>`,
    createdAt: "2026-01-01T00:00:00Z",
    lastEditedAt: null,
    url: `https://github.com/${OWNER}/${REPO}/pull/${NUMBER}#discussion_r1`,
    diffHunk: "@@ -1 +1 @@",
    state: "SUBMITTED",
    isMinimized: false,
    minimizedReason: null,
    viewerCanUpdate: false,
    viewerCanDelete: false,
    viewerCanReact: true,
    // Matches REACTION_COUNT_FIELDS: reactors has only totalCount until hydrated.
    reactionGroups: groups.map((g) => ({
      content: g.content,
      viewerHasReacted: g.viewerHasReacted,
      reactors: { totalCount: g.totalCount } as ReactionGroup["reactors"],
    })),
    pullRequestReview: { id: "PRR_1", state: "COMMENTED" },
    replyTo: null,
  };
}

function rawThread(id: string, comments: ReviewComment[], totalCount = comments.length): ReviewThread {
  return {
    id,
    path: "src/app.ts",
    line: 10,
    originalLine: 10,
    startLine: null,
    originalStartLine: null,
    diffSide: "RIGHT",
    startDiffSide: null,
    isResolved: false,
    isOutdated: false,
    isCollapsed: false,
    subjectType: "LINE",
    viewerCanResolve: true,
    viewerCanUnresolve: false,
    viewerCanReply: true,
    resolvedBy: null,
    comments: { totalCount, nodes: comments },
  };
}

function answerThreads(threads: (ReviewThread | null)[]) {
  gh.gql("ReviewThreads", () => ({
    repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: threads } } },
  }));
}

beforeEach(() => {
  gh = fakeGitHub();
  vi.stubGlobal("fetch", gh.fetch);
  auth.set({ status: "signed-in", token: "ghp_test", viewer: { login: "octo", name: "Octo", avatarUrl: "", url: "https://github.com/octo" } });
  queryClient.clear();
});

afterEach(() => {
  queryClient.clear();
  vi.unstubAllGlobals();
});

describe("fetchReviewThreads", () => {
  it("skips ReviewThreads when fresh PullMeta reports zero threads", async () => {
    answerThreads([]);
    queryClient.setQueryData(keys.pull(OWNER, REPO, NUMBER), { reviewThreads: { totalCount: 0 } });

    expect(await fetchReviewThreads(OWNER, REPO, NUMBER)).toEqual([]);
    expect(gh.calls("ReviewThreads")).toHaveLength(0);
  });

  it("waits for an in-flight PullMeta started in the same tick before skipping", async () => {
    answerThreads([]);
    let resolvePull!: (v: unknown) => void;
    const pullPromise = new Promise((r) => (resolvePull = r));
    const pullFetch = queryClient.fetchQuery({ queryKey: keys.pull(OWNER, REPO, NUMBER), queryFn: () => pullPromise });
    const threadsFetch = fetchReviewThreads(OWNER, REPO, NUMBER);

    resolvePull({ reviewThreads: { totalCount: 0 } });
    await pullFetch;

    expect(await threadsFetch).toEqual([]);
    expect(gh.calls("ReviewThreads")).toHaveLength(0);
  });

  it("fetches ReviewThreads when PullMeta is stale, lacks reviewThreads, or a pending review exists", async () => {
    const thread = rawThread("PRRT_1", [rawComment("PRRC_1")]);
    answerThreads([thread]);

    queryClient.setQueryData(keys.pull(OWNER, REPO, NUMBER), { reviewThreads: { totalCount: 0 } }, { updatedAt: Date.now() - 20_000 });
    expect(await fetchReviewThreads(OWNER, REPO, NUMBER)).toHaveLength(1);
    expect(gh.calls("ReviewThreads")).toHaveLength(1);

    // Older cached PullMeta without reviewThreads.
    queryClient.setQueryData(keys.pull(OWNER, REPO, NUMBER), { updatedAt: "2026-01-01T00:00:00Z" });
    expect(await fetchReviewThreads(OWNER, REPO, NUMBER)).toHaveLength(1);
    expect(gh.calls("ReviewThreads")).toHaveLength(2);

    // Active pending review overrides a fresh zero count.
    queryClient.setQueryData(keys.pull(OWNER, REPO, NUMBER), { reviewThreads: { totalCount: 0 } });
    queryClient.setQueryData(keys.pendingReview(OWNER, REPO, NUMBER), { pullId: "PR_1", headRefOid: "abc", viewerDidAuthor: false, review: { id: "PRR_p", body: "", comments: { totalCount: 1 } } });
    expect(await fetchReviewThreads(OWNER, REPO, NUMBER)).toHaveLength(1);
    expect(gh.calls("ReviewThreads")).toHaveLength(3);
  });

  it("skips ReviewCommentReactions when no comment has reactions from others and normalizes reactor nodes", async () => {
    const cNone = rawComment("PRRC_1", [{ content: "THUMBS_UP", viewerHasReacted: false, totalCount: 0 }]);
    const cSelfOnly = rawComment("PRRC_2", [{ content: "HEART", viewerHasReacted: true, totalCount: 1 }]);
    answerThreads([rawThread("PRRT_1", [cNone, cSelfOnly])]);

    const threads = await fetchReviewThreads(OWNER, REPO, NUMBER);
    expect(gh.calls("ReviewCommentReactions")).toHaveLength(0);
    expect(threads[0].comments.nodes[0].reactionGroups[0].reactors.nodes).toEqual([]);
    expect(threads[0].comments.nodes[1].reactionGroups[0].reactors.nodes).toEqual([]);
  });

  it("hydrates reactor logins only for comments reacted to by others, batched by 100", async () => {
    const reacted = Array.from({ length: 105 }, (_, i) => rawComment(`PRRC_${i + 1}`, [{ content: "THUMBS_UP", viewerHasReacted: false, totalCount: 1 }]));
    const plain = rawComment("PRRC_plain", [{ content: "HEART", viewerHasReacted: true, totalCount: 1 }]);
    answerThreads([rawThread("PRRT_1", [...reacted, plain])]);

    gh.gql("ReviewCommentReactions", ({ ids }) => ({
      nodes: (ids as string[]).map((id) =>
        id === "PRRC_1"
          ? null
          : { id, reactionGroups: [{ content: "THUMBS_UP", viewerHasReacted: false, reactors: { totalCount: 1, nodes: [{ login: "bob" }] } }] },
      ),
    }));

    const threads = await fetchReviewThreads(OWNER, REPO, NUMBER);
    const calls = gh.calls("ReviewCommentReactions");
    expect(calls.map((c) => (c.vars.ids as string[]).length)).toEqual([100, 5]);
    expect(calls.flatMap((c) => c.vars.ids as string[])).not.toContain("PRRC_plain");
    // Deleted/null node keeps normalized empty nodes array; others get logins.
    expect(threads[0].comments.nodes[0].reactionGroups[0].reactors.nodes).toEqual([]);
    expect(threads[0].comments.nodes[1].reactionGroups[0].reactors.nodes).toEqual([{ login: "bob" }]);
    expect(threads[0].comments.nodes[104].reactionGroups[0].reactors.nodes).toEqual([{ login: "bob" }]);
  });

  it("loads long threads through ReviewThreadComments without duplicating them in ReviewCommentReactions", async () => {
    const truncated = rawComment("PRRC_1", [{ content: "EYES", viewerHasReacted: false, totalCount: 2 }]);
    const full = {
      ...truncated,
      reactionGroups: [{ content: "EYES" as const, viewerHasReacted: false, reactors: { totalCount: 2, nodes: [{ login: "bob" }, { login: "carol" }] } }],
    };
    answerThreads([rawThread("PRRT_long", [truncated], 101)]);
    gh.gql("ReviewThreadComments", () => ({
      node: { comments: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [full] } },
    }));

    const threads = await fetchReviewThreads(OWNER, REPO, NUMBER);
    expect(gh.calls("ReviewThreadComments")).toHaveLength(1);
    expect(gh.calls("ReviewCommentReactions")).toHaveLength(0);
    expect(threads[0].comments.nodes[0].reactionGroups[0].reactors.nodes).toEqual([{ login: "bob" }, { login: "carol" }]);
  });

  it("refetches threads after addSingleComment on a PR whose cached PullMeta had zero threads", async () => {
    const created = rawThread("PRRT_new", [rawComment("PRRC_new")]);
    queryClient.setQueryData(keys.pull(OWNER, REPO, NUMBER), { reviewThreads: { totalCount: 0 } });
    queryClient.setQueryData(keys.pendingReview(OWNER, REPO, NUMBER), { pullId: "PR_1", headRefOid: "deadbeef", viewerDidAuthor: false, review: null });
    gh.rest(`POST /repos/${OWNER}/${REPO}/pulls/${NUMBER}/comments`, () => ({ id: 1 }));
    answerThreads([created]);

    await addSingleComment({ owner: OWNER, repo: REPO, number: NUMBER, pullId: "PR_1", path: "src/app.ts", body: "nit", subjectType: "LINE", line: 10 });

    const threads = await fetchReviewThreads(OWNER, REPO, NUMBER);
    expect(gh.calls("ReviewThreads")).toHaveLength(1);
    expect(threads).toHaveLength(1);
  });

  it("skips threads deleted while loading", async () => {
    answerThreads([rawThread("PRRT_kept", [rawComment("PRRC_1")]), null, rawThread("PRRT_gone", [rawComment("PRRC_2")], 12)]);
    gh.gql("ReviewThreadComments", ({ id }) => ({ node: id === "PRRT_gone" ? null : { comments: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } } }));

    expect((await fetchReviewThreads(OWNER, REPO, NUMBER)).map((t) => t.id)).toEqual(["PRRT_kept"]);
  });

  it("loads at most 4 long threads' comments at once", async () => {
    answerThreads(Array.from({ length: 12 }, (_, i) => rawThread(`PRRT_${i}`, [rawComment(`PRRC_${i}`)], 15)));
    let active = 0;
    let peak = 0;
    gh.gql("ReviewThreadComments", async ({ id }) => {
      peak = Math.max(peak, ++active);
      await new Promise((r) => setTimeout(r, 1));
      active--;
      return { node: { comments: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [rawComment(`${id}_c1`)] } } };
    });

    expect(await fetchReviewThreads(OWNER, REPO, NUMBER)).toHaveLength(12);
    expect(peak).toBe(4);
  });
});
