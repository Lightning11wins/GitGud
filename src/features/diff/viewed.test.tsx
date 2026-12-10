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

import { QueryClientProvider } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
const { clearCache, queryClient } = await import("@/api/queryClient");
const { useSetViewed, viewedKey } = await import("./data");
type ViewedMap = import("./data").ViewedMap;

const key = viewedKey("acme", "app", 7);
let gh: FakeGitHub;

const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
const setViewed = () => renderHook(() => useSetViewed("acme", "app", 7, "PR_kwDOAbc123"), { wrapper }).result.current;
/** Rereads the viewed states, with GitHub answering `map`. */
const read = (map: ViewedMap) => queryClient.fetchQuery({ queryKey: key, queryFn: async () => map, staleTime: 0 }).then(() => queryClient.getQueryData<ViewedMap>(key)!);

beforeEach(() => {
  gh = fakeGitHub();
  vi.stubGlobal("fetch", gh.fetch);
  auth.set({ status: "signed-in", token: "ghp_test", viewer: { login: "octo", name: "Octo", avatarUrl: "", url: "https://github.com/octo" } });
});

afterEach(async () => {
  await clearCache();
  vi.unstubAllGlobals();
});

describe("useSetViewed", () => {
  it("keeps a file viewed when a read lags behind marking it", async () => {
    gh.gql("MarkFileViewed", () => ({ markFileAsViewed: { clientMutationId: null } }));
    await read({ "src/app.ts": "UNVIEWED", "src/main.ts": "UNVIEWED" });
    await setViewed().mutateAsync({ paths: ["src/app.ts"], viewed: true });
    expect(await read({ "src/app.ts": "UNVIEWED", "src/main.ts": "VIEWED" })).toEqual({ "src/app.ts": "VIEWED", "src/main.ts": "VIEWED" });
  });

  it("shows a file unviewed again when marking it fails", async () => {
    gh.gql("MarkFileViewed", () => {
      throw new Error("Resource not accessible by personal access token");
    });
    await read({ "src/app.ts": "UNVIEWED" });
    await expect(setViewed().mutateAsync({ paths: ["src/app.ts"], viewed: true })).rejects.toThrow("Failed to mark src/app.ts as viewed");
    expect(await read({ "src/app.ts": "UNVIEWED" })).toEqual({ "src/app.ts": "UNVIEWED" });
  });
});
