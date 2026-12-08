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

import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ReactionContent, ReactionGroup } from "@/api/types";
import { useReactions } from "./useReactions";

const github = vi.hoisted(() => ({ gql: async (_doc: string, _vars: { content: string }): Promise<unknown> => undefined }));
vi.mock("@/api/client", () => ({ gql: (doc: string, vars: { content: string }) => github.gql(doc, vars) }));

const group = (content: ReactionContent, totalCount: number, viewerHasReacted: boolean): ReactionGroup => ({ content, viewerHasReacted, reactors: { totalCount, nodes: [] } });
const reacted = (groups: ReactionGroup[]) => groups.filter((g) => g.viewerHasReacted).map((g) => g.content);

describe("useReactions", () => {
  it("keeps a reaction that landed when a later one fails", async () => {
    const serverGroups = [group("THUMBS_UP", 1, true)];
    github.gql = async (_doc, { content }) => {
      if (content === "HEART") throw new Error("Failed to add reaction HEART: rate limited");
      return { addReaction: { reactionGroups: serverGroups } };
    };
    const onChange = vi.fn();
    const none: ReactionGroup[] = [];
    const { result } = renderHook(() => useReactions("PRRC_kwDOAbc123", none, onChange));
    act(() => result.current.toggle("THUMBS_UP"));
    act(() => result.current.toggle("HEART"));
    expect(reacted(result.current.groups)).toEqual(["THUMBS_UP", "HEART"]);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(reacted(result.current.groups)).toEqual(["THUMBS_UP"]);
    expect(onChange).toHaveBeenCalledWith(serverGroups);
    expect(result.current.error).toBe("Failed to add reaction HEART: rate limited");
  });
});
