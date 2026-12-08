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

import { afterEach, describe, expect, it, vi } from "vitest";
import { gqlQuery } from "./operation";

vi.mock("idb-keyval", () => ({ createStore: () => undefined, get: async () => undefined, set: async () => {}, del: async () => {}, clear: async () => {} }));

const { auth } = await import("@/auth/token");
const { gql, gqlAll, mapLimit, repoRestPath, rest, tokenScopes } = await import("./client");
const { clearRateLimits, rateLimits } = await import("./rateLimit");

const signIn = (token: string) => auth.set({ status: "signed-in", token, viewer: null });

function respond(headers: Record<string, string>, status = 200) {
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify(status === 200 ? { data: {} } : { message: "Server Error" }), { status, headers }));
}

afterEach(() => vi.unstubAllGlobals());

describe("tokenScopes", () => {
  it("reads a classic token's scopes from its responses", async () => {
    signIn("ghp_a");
    respond({ "X-OAuth-Scopes": "repo, read:org" });
    await gql(gqlQuery("A", "", "viewer { login }"));
    expect(tokenScopes()).toEqual(["repo", "read:org"]);
  });

  it("is null for tokens whose responses carry no scopes", async () => {
    signIn("github_pat_b");
    respond({});
    await gql(gqlQuery("B", "", "viewer { login }"));
    expect(tokenScopes()).toBeNull();
  });

  it("keeps a classic token's scopes through errors that carry none", async () => {
    signIn("ghp_e");
    respond({ "X-OAuth-Scopes": "repo" });
    await gql(gqlQuery("E", "", "viewer { login }"));
    respond({}, 502);
    await expect(gql(gqlQuery("E", "", "viewer { login }"))).rejects.toThrow("Server Error");
    respond({}, 429);
    await expect(rest("/user")).rejects.toThrow("Server Error");
    expect(tokenScopes()).toEqual(["repo"]);
  });

  it("is unknown for a token that hasn't made a request", async () => {
    signIn("ghp_c");
    respond({ "X-OAuth-Scopes": "repo" });
    await gql(gqlQuery("C", "", "viewer { login }"));
    signIn("ghp_d");
    expect(tokenScopes()).toBeUndefined();
  });
});

describe("rest", () => {
  it("refuses URLs that would reach another endpoint or host", async () => {
    signIn("ghp_e");
    const fetch = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetch);
    for (const path of ["/repos/a/../../user", "/repos/a/%2e%2E/b", "/repos/a\\..\\..\\user", "https://api.github.com.evil.example/user", "https://evil.example/user"]) {
      await expect(rest(path), path).rejects.toThrow(/^Failed to GET /);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps crafted owner and repo names inside the repo's path", async () => {
    signIn("ghp_f");
    const fetch = vi.fn(async (_url: string) => new Response("{}"));
    vi.stubGlobal("fetch", fetch);
    await rest(`${repoRestPath("cli", "x?y#z")}/pulls/1`);
    expect(fetch.mock.calls[0][0]).toBe("https://api.github.com/repos/cli/x%3Fy%23z/pulls/1");
    await expect(rest(`${repoRestPath("..", "..")}/user`)).rejects.toThrow(/not an api.github.com endpoint URL/);
  });
});

describe("gqlAll", () => {
  it("fails when GitHub claims another page without a new cursor", async () => {
    const stuck = async () => ({ nodes: [1], pageInfo: { hasNextPage: true, endCursor: null } });
    await expect(gqlAll(stuck)).rejects.toThrow("null");
    const repeating = async () => ({ nodes: [1], pageInfo: { hasNextPage: true, endCursor: "Y3Vyc29yOjE=" } });
    await expect(gqlAll(repeating)).rejects.toThrow('"Y3Vyc29yOjE="');
  });
});

describe("rate limits", () => {
  it("ignores the unauthenticated limit on a rejected token's response", async () => {
    clearRateLimits();
    signIn("ghp_f");
    const reset = String(Math.floor(Date.now() / 1000) + 3600);
    respond({ "x-ratelimit-resource": "core", "x-ratelimit-remaining": "59", "x-ratelimit-limit": "60", "x-ratelimit-reset": reset }, 401);
    await expect(rest("/user")).rejects.toThrow();
    expect(rateLimits.get().core).toBeUndefined();
  });
});

describe("mapLimit", () => {
  it("starts no more inputs once one fails", async () => {
    const started: number[] = [];
    const pages = Array.from({ length: 10 }, (_, i) => i + 2);
    const fetchPage = async (page: number) => {
      started.push(page);
      await new Promise((r) => setTimeout(r, 1));
      if (page === 2) throw new Error("Failed to GET page 2: Bad credentials");
      return page;
    };
    await expect(mapLimit(pages, 2, fetchPage)).rejects.toThrow("page 2");
    await new Promise((r) => setTimeout(r, 20));
    expect(started).toEqual([2, 3]);
  });
});
