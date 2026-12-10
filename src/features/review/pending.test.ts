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
import type { ReactionGroup, ReviewThread, SubjectMeta } from "@/api/types";
import { fakeGitHub, type FakeGitHub } from "@/test/fakeGitHub";
import type { PendingState } from "./pending";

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
const { clearCache, queryClient } = await import("@/api/queryClient");
const { subjectKey } = await import("@/features/conversation/mutations");
const { discardPendingReview, ensurePendingReview, submitReview } = await import("./pending");

const OWNER = "acme";
const REPO = "app";
const NUMBER = 42;
const PULL_ID = "PR_kwDOAbc123";
const HEAD = "4f2a9c1e8b7d6a5f4e3d2c1b0a9f8e7d6c5b4a39";

let gh: FakeGitHub;
/** Whether the viewer's 👀 is on the PR description, as the fake GitHub sees it. */
let eyes: boolean;

const groups = (): ReactionGroup[] => [{ content: "EYES", viewerHasReacted: eyes, reactors: { totalCount: eyes ? 1 : 0, nodes: [] } }];
const cachedEyes = () => queryClient.getQueryData<SubjectMeta>(subjectKey("pull", OWNER, REPO, NUMBER))?.reactionGroups.find((g) => g.content === "EYES")?.viewerHasReacted;

beforeEach(() => {
  gh = fakeGitHub();
  vi.stubGlobal("fetch", gh.fetch);
  auth.set({ status: "signed-in", token: "ghp_test", viewer: { login: "octo", name: "Octo", avatarUrl: "", url: "https://github.com/octo" } });
  queryClient.clear();
  eyes = false;
  gh.gql("PendingReview", () => ({ repository: { pullRequest: { id: PULL_ID, headRefOid: HEAD, viewerDidAuthor: false, reviews: { nodes: [] } } } }));
  gh.gql("AddPendingReview", () => ({ addPullRequestReview: { pullRequestReview: { id: "PRR_1", body: "", comments: { totalCount: 0 } } } }));
  gh.gql("SubmitReview", () => ({ submitPullRequestReview: { pullRequestReview: { id: "PRR_1" } } }));
  gh.gql("DiscardReview", () => ({ deletePullRequestReview: { clientMutationId: null } }));
  gh.gql("AddReaction", () => {
    eyes = true;
    return { addReaction: { reactionGroups: groups() } };
  });
  // GitHub rejects removing a reaction the viewer hasn't left.
  gh.gql("RemoveReaction", () => {
    if (!eyes) throw new Error("octo does not have the correct permissions to execute `RemoveReaction`");
    eyes = false;
    return { removeReaction: { reactionGroups: groups() } };
  });
  queryClient.setQueryData(subjectKey("pull", OWNER, REPO, NUMBER), { id: PULL_ID, reactionGroups: groups() });
});

afterEach(async () => {
  await clearCache();
  vi.unstubAllGlobals();
});

describe("👀 on the PR description", () => {
  it("is added when the viewer starts a pending review", async () => {
    await ensurePendingReview(OWNER, REPO, NUMBER, PULL_ID);
    await vi.waitFor(() => expect(eyes).toBe(true));
    await vi.waitFor(() => expect(cachedEyes()).toBe(true));
  });

  it("is re-added when already there, so its time is newer than the viewer's last review", async () => {
    eyes = true;
    await ensurePendingReview(OWNER, REPO, NUMBER, PULL_ID);
    await vi.waitFor(() => expect(gh.calls("AddReaction")).toHaveLength(1));
    expect(gh.calls("RemoveReaction")).toHaveLength(1);
    expect(eyes).toBe(true);
  });

  it("is removed when the review is submitted", async () => {
    eyes = true;
    await submitReview({ owner: OWNER, repo: REPO, number: NUMBER, pullId: PULL_ID, event: "COMMENT", body: "", pendingId: "PRR_1" });
    await vi.waitFor(() => expect(eyes).toBe(false));
    await vi.waitFor(() => expect(cachedEyes()).toBe(false));
  });

  it("is removed when the review is discarded", async () => {
    eyes = true;
    await discardPendingReview(OWNER, REPO, NUMBER, PULL_ID, "PRR_1");
    await vi.waitFor(() => expect(eyes).toBe(false));
  });

  it("failing to change doesn't fail the review", async () => {
    gh.gql("AddReaction", () => {
      throw new Error("Resource not accessible by personal access token");
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await ensurePendingReview(OWNER, REPO, NUMBER, PULL_ID)).toBe("PRR_1");
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    warn.mockRestore();
  });
});

describe("pending review after a lagging read", () => {
  const pendingKey = keys.pendingReview(OWNER, REPO, NUMBER);
  const threadsKey = keys.reviewThreads(OWNER, REPO, NUMBER);
  const review = { id: "PRR_1", body: "", comments: { totalCount: 1 } };
  const comment = (id: string, state: "PENDING" | "SUBMITTED") => ({ id, state, pullRequestReview: { id: state === "PENDING" ? "PRR_1" : "PRR_0", state } });
  const thread = {
    id: "PRRT_kwDOAbc123",
    isResolved: false,
    comments: { totalCount: 2, nodes: [comment("PRRC_1", "SUBMITTED"), comment("PRRC_2", "PENDING")] },
  } as unknown as ReviewThread;
  const answerPending = (r: typeof review | null) =>
    gh.gql("PendingReview", () => ({ repository: { pullRequest: { id: PULL_ID, headRefOid: HEAD, viewerDidAuthor: false, reviews: { nodes: r ? [{ ...r, viewerDidAuthor: true }] : [] } } } }));
  const reread = () =>
    Promise.all([
      queryClient.fetchQuery({ queryKey: pendingKey, queryFn: async () => ({ pullId: PULL_ID, headRefOid: HEAD, viewerDidAuthor: false, review }), staleTime: 0 }),
      queryClient.fetchQuery({ queryKey: threadsKey, queryFn: async () => [thread], staleTime: 0 }),
    ]);

  it("doesn't bring back a discarded review or its comments", async () => {
    await reread();
    await discardPendingReview(OWNER, REPO, NUMBER, PULL_ID, "PRR_1");
    await reread();
    expect(queryClient.getQueryData<PendingState>(pendingKey)!.review).toBeNull();
    expect(queryClient.getQueryData<ReviewThread[]>(threadsKey)![0].comments.nodes.map((c) => c.id)).toEqual(["PRRC_1"]);
  });

  it("shows a submitted review's comments as submitted", async () => {
    await reread();
    await submitReview({ owner: OWNER, repo: REPO, number: NUMBER, pullId: PULL_ID, event: "COMMENT", body: "", pendingId: "PRR_1" });
    await reread();
    expect(queryClient.getQueryData<PendingState>(pendingKey)!.review).toBeNull();
    expect(queryClient.getQueryData<ReviewThread[]>(threadsKey)![0].comments.nodes.map((c) => c.state)).toEqual(["SUBMITTED", "SUBMITTED"]);
  });

  it("doesn't start a second review", async () => {
    answerPending(null);
    await ensurePendingReview(OWNER, REPO, NUMBER, PULL_ID);
    await queryClient.refetchQueries({ queryKey: pendingKey });
    expect(await ensurePendingReview(OWNER, REPO, NUMBER, PULL_ID)).toBe("PRR_1");
    expect(gh.calls("AddPendingReview")).toHaveLength(1);
  });
});
