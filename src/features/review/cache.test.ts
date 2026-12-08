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

import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import { keys } from "@/api/keys";
import { clearCache, queryClient } from "@/api/queryClient";
import type { ReviewThread } from "@/api/types";
import { auth } from "@/auth/token";
import { VIEWER } from "@/test/world";
import { patchThread } from "./cache";

const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 10));
};

const thread = {
  id: "PRRT_kwDOAbc123",
  path: "src/app.ts",
  line: 12,
  isResolved: false,
  viewerCanResolve: true,
  viewerCanUnresolve: false,
  resolvedBy: null,
  comments: { totalCount: 0, nodes: [] },
} as unknown as ReviewThread;

afterEach(clearCache);

describe("patchThread", () => {
  it("keeps the patch after a reload", async () => {
    auth.set({ status: "signed-in", token: "test-token", viewer: VIEWER });
    const pr = { owner: "acme", repo: "app", number: 7 };
    const key = keys.reviewThreads(pr.owner, pr.repo, pr.number);
    await queryClient.fetchQuery({ queryKey: key, queryFn: async () => [thread] });
    await settle();
    await patchThread(pr, thread.id, (t) => ({ ...t, isResolved: true }));
    await settle();
    queryClient.clear();
    const restored = await queryClient.fetchQuery<ReviewThread[]>({ queryKey: key, queryFn: () => new Promise(() => {}) });
    expect(restored[0].isResolved).toBe(true);
  });
});
