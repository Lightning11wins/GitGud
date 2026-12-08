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

import { describe, expect, it, vi } from "vitest";
import type { Operation } from "@/api/operation";
import type { ReviewThread } from "@/api/types";
import { fetchReviewThreads } from "./threads";

const github = vi.hoisted(() => ({ gql: async (_op: Operation, _vars: Record<string, unknown>): Promise<unknown> => undefined }));
vi.mock("@/api/client", async (original) => ({ ...(await original<object>()), gql: (op: Operation, vars: Record<string, unknown>) => github.gql(op, vars) }));
vi.mock("@/api/queryClient", () => ({ queryClient: {} }));

const thread = (id: string, totalCount: number) =>
  ({ id, path: "src/app.ts", isResolved: false, comments: { totalCount, nodes: [{ id: `${id}_c1`, body: "Rename this?" }] } }) as unknown as ReviewThread;
const done = { hasNextPage: false, endCursor: null };

describe("fetchReviewThreads", () => {
  it("skips threads deleted while loading", async () => {
    github.gql = async (op, vars) => {
      if (op.name === "ReviewThreadComments") return { node: vars.id === "PRRT_gone" ? null : { comments: { pageInfo: done, nodes: [] } } };
      return { repository: { pullRequest: { reviewThreads: { pageInfo: done, nodes: [thread("PRRT_kept", 1), null, thread("PRRT_gone", 12)] } } } };
    };
    expect((await fetchReviewThreads("acme", "app", 7)).map((t) => t.id)).toEqual(["PRRT_kept"]);
  });

  it("loads at most 4 long threads' comments at once", async () => {
    const threads = Array.from({ length: 12 }, (_, i) => thread(`PRRT_${i}`, 15));
    let active = 0;
    let peak = 0;
    github.gql = async (op, vars) => {
      if (op.name === "ReviewThreads") return { repository: { pullRequest: { reviewThreads: { pageInfo: done, nodes: threads } } } };
      peak = Math.max(peak, ++active);
      await new Promise((r) => setTimeout(r, 1));
      active--;
      return { node: { comments: { pageInfo: done, nodes: [{ id: `${vars.id}_c1` }] } } };
    };
    expect(await fetchReviewThreads("acme", "app", 7)).toHaveLength(12);
    expect(peak).toBe(4);
  });
});
