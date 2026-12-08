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
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { queryClient } from "@/api/queryClient";
import { useFakeGitHub } from "@/test/app";
import { useRefSuggestions } from "./autocomplete";

const github = useFakeGitHub();

const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;

describe("useRefSuggestions", () => {
  it("drops search results for an earlier query once the search for the current one starts", async () => {
    let releaseLater!: () => void;
    const later = new Promise<void>((r) => (releaseLater = r));
    github().gql("RefCandidates", async ({ q }) => {
      if (q === "repo:acme/app crash") return { search: { nodes: [{ __typename: "Issue", number: 5, title: "Crash on start", state: "OPEN", stateReason: null }] } };
      if (q === "repo:acme/app crashes") await later;
      return { search: { nodes: [] } };
    });
    const { result, rerender } = renderHook(({ query }) => useRefSuggestions("acme", "app", query), { wrapper, initialProps: { query: "crash" } });
    await waitFor(() => expect(result.current?.map((r) => r.number)).toEqual([5]));

    rerender({ query: "crashes" });
    await waitFor(() => expect(github().calls("RefCandidates").some((c) => c.vars.q === "repo:acme/app crashes")).toBe(true));
    expect(result.current).toEqual([]);
    releaseLater();
  });
});
