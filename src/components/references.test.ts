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
import { fetchReference, parseReference } from "./references";

const gqlPartial = vi.hoisted(() => vi.fn());
vi.mock("@/api/client", async (load) => ({ ...(await load<typeof import("@/api/client")>()), gqlPartial }));

describe("parseReference", () => {
  it("reads issue and pull request paths", () => {
    expect(parseReference("/LightSys/centrallix/pull/170")).toEqual({ owner: "LightSys", repo: "centrallix", number: 170 });
    expect(parseReference("/cli/cli/issues/42")).toEqual({ owner: "cli", repo: "cli", number: 42 });
  });

  it("rejects links to comments and other pages", () => {
    expect(parseReference("/cli/cli/issues/42#issuecomment-1")).toBeNull();
    expect(parseReference("/cli/cli/pull/42/files")).toBeNull();
    expect(parseReference("https://example.com/cli/cli/issues/42")).toBeNull();
  });

  it("rejects numbers no issue can have, which GraphQL's Int can't hold", () => {
    expect(parseReference("/cli/cli/issues/2147483647")).toEqual({ owner: "cli", repo: "cli", number: 2147483647 });
    expect(parseReference("/cli/cli/issues/99999999999")).toBeNull();
    expect(parseReference("/cli/cli/pull/0")).toBeNull();
  });
});

describe("fetchReference", () => {
  it("keeps two requests in flight for a long list, and a failed one fails only its own references", async () => {
    type Vars = Record<string, unknown>;
    const requests: { vars: Vars; resolve: (r: { data: unknown }) => void; reject: (e: unknown) => void }[] = [];
    gqlPartial.mockImplementation((_query: string, vars: Vars) => new Promise((resolve, reject) => requests.push({ vars, resolve, reject })));
    const tick = () => new Promise((resolve) => setTimeout(resolve));
    const results = Promise.allSettled(Array.from({ length: 494 }, (_, i) => fetchReference({ owner: "cli", repo: "cli", number: 1000 + i })));
    await tick();
    for (let answered = 0; requests.length; answered++) {
      expect(requests).toHaveLength(answered < 8 ? 2 : 10 - answered);
      const { vars, resolve, reject } = requests.shift()!;
      if (answered === 2) reject(new Error("Failed to fetch https://api.github.com/graphql: 502"));
      else {
        const nodes = Object.keys(vars).filter((k) => k.startsWith("n"));
        resolve({ data: Object.fromEntries(nodes.map((k) => [`i${k.slice(1)}`, { issueOrPullRequest: { __typename: "Issue", number: vars[k], title: `Issue ${vars[k]}`, url: `https://github.com/cli/cli/issues/${vars[k]}`, state: "OPEN" } }])) });
      }
      await tick();
    }
    const settled = await results;
    expect(gqlPartial).toHaveBeenCalledTimes(10);
    expect(settled.filter((r) => r.status === "rejected")).toHaveLength(50);
    expect(settled.at(-1)).toMatchObject({ status: "fulfilled", value: { number: 1493 } });
  });
});
