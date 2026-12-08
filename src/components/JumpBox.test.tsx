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

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { keys } from "@/api/keys";
import type { OwnerData } from "@/features/owner/ownerData";
import { JumpBox } from "./JumpBox";
import { cachedHits } from "./jumpResults";

vi.mock("./jumpResults", async (load) => {
  const actual = await load<typeof import("./jumpResults")>();
  // GitHub's search never answers, so only cached hits show.
  return { ...actual, cachedHits: vi.fn(actual.cachedHits), searchJump: () => new Promise(() => {}) };
});

afterEach(cleanup);

describe("JumpBox", () => {
  it("moves the highlight without scanning the cache again", () => {
    const client = new QueryClient();
    const owner: OwnerData = {
      owner: { __typename: "Organization", login: "LightSys", name: "LightSys", avatarUrl: "https://avatars.githubusercontent.com/u/1" },
      repos: [{ name: "kardia", description: null, visibility: "PUBLIC", isArchived: false, isFork: false, pushedAt: null, primaryLanguage: null }],
      total: 1,
      complete: true,
      fullAt: 0,
    };
    client.setQueryData(keys.owner("LightSys"), owner);
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <JumpBox repo={null} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const input = screen.getByRole("combobox");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "light" } });
    const options = screen.getAllByRole("option");
    expect(options.length).toBeGreaterThan(1);
    const scans = vi.mocked(cachedHits).mock.calls.length;

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[1].getAttribute("aria-selected")).toBe("true");
    fireEvent.mouseEnter(screen.getAllByRole("option")[0]);
    expect(screen.getAllByRole("option")[0].getAttribute("aria-selected")).toBe("true");
    expect(vi.mocked(cachedHits).mock.calls.length).toBe(scans);
  });
});
