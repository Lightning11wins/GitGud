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
const { gql, tokenScopes } = await import("./client");

const signIn = (token: string) => auth.set({ status: "signed-in", token, viewer: null });

function respond(headers: Record<string, string>) {
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ data: {} }), { headers }));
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

  it("is unknown for a token that hasn't made a request", async () => {
    signIn("ghp_c");
    respond({ "X-OAuth-Scopes": "repo" });
    await gql(gqlQuery("C", "", "viewer { login }"));
    signIn("ghp_d");
    expect(tokenScopes()).toBeUndefined();
  });
});
