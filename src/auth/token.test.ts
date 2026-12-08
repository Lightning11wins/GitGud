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

let failClear = false;
const stores = new Map<string, Map<string, unknown>>();
const store = (name: string) => stores.get(name) ?? stores.set(name, new Map()).get(name)!;
vi.mock("idb-keyval", () => ({
  createStore: (db: string) => db,
  get: async (key: string, s: string) => store(s).get(key),
  set: async (key: string, value: unknown, s: string) => void store(s).set(key, value),
  del: async (key: string, s: string) => void store(s).delete(key),
  update: async (key: string, fn: (v: unknown) => unknown, s: string) => void store(s).set(key, fn(store(s).get(key))),
  clear: async (s: string) => {
    if (failClear) throw new Error("storage blocked");
    store(s).clear();
  },
  entries: async (s: string) => [...store(s).entries()],
}));

const { auth, loadAuth, onEraseLocalData, signIn, signOut, tokenRejected } = await import("./token");
const { drafts } = await import("@/lib/drafts");

const viewer = (login: string) => ({ login, name: null, avatarUrl: "", url: "" });
function mockViewer(login: string) {
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ data: { viewer: viewer(login) } }), { status: 200 }));
}

describe("token rejection", () => {
  beforeEach(async () => {
    stores.clear();
    mockViewer("alice");
    await signIn("t1");
    await drafts.set("k", "draft");
  });
  afterEach(() => {
    failClear = false;
    vi.unstubAllGlobals();
  });

  it("signs out and remembers who was rejected", () => {
    tokenRejected(auth.get());
    expect(auth.get()).toMatchObject({ status: "signed-out", token: null, rejected: { login: "alice" } });
  });

  it("ignores a 401 from a session that was already replaced", async () => {
    const old = auth.get();
    tokenRejected(old);
    await signIn("t2");
    tokenRejected(old);
    expect(auth.get()).toMatchObject({ status: "signed-in", token: "t2" });
  });

  it("keeps drafts when the same user signs in again", async () => {
    tokenRejected(auth.get());
    await signIn("t2");
    expect(await drafts.get("k")).toBe("draft");
  });

  it("clears drafts when a different user signs in", async () => {
    tokenRejected(auth.get());
    mockViewer("bob");
    await signIn("t3");
    expect(auth.get().viewer?.login).toBe("bob");
    expect(await drafts.get("k")).toBeUndefined();
  });

  it("refuses a different user when the previous user's drafts can't be erased", async () => {
    tokenRejected(auth.get());
    mockViewer("bob");
    failClear = true;
    await expect(signIn("t3")).rejects.toThrow(/^Failed to sign in: .*storage blocked/);
    expect(auth.get().status).toBe("signed-out");
  });

  it("says so on the sign-in screen when signing out can't erase local data", async () => {
    failClear = true;
    await signOut();
    expect(auth.get()).toMatchObject({ status: "signed-out", token: null, eraseError: expect.stringMatching(/^Failed to erase .*storage blocked/) });
  });
});

describe("token storage", () => {
  beforeEach(() => {
    stores.clear();
    mockViewer("alice");
  });
  afterEach(() => vi.unstubAllGlobals());

  it("stores the token encrypted and reads it back", async () => {
    await signIn("ghp_secret");
    const stored = store("gitgud-auth").get("token");
    expect(typeof stored).not.toBe("string");
    expect(new TextDecoder().decode((stored as { data: ArrayBuffer }).data)).not.toContain("ghp_secret");
    await loadAuth();
    expect(auth.get()).toMatchObject({ status: "signed-in", token: "ghp_secret" });
  });

  it("encrypts a plain-text token from an older version", async () => {
    store("gitgud-auth").set("token", "ghp_old").set("viewer", viewer("alice"));
    await loadAuth();
    expect(auth.get()).toMatchObject({ status: "signed-in", token: "ghp_old" });
    expect(typeof store("gitgud-auth").get("token")).not.toBe("string");
  });

  it("signs out, keeping the cache, when the key is gone", async () => {
    await signIn("ghp_secret");
    store("gitgud-auth").delete("key");
    await loadAuth();
    expect(auth.get()).toMatchObject({ status: "signed-out", rejected: { login: "alice" } });
  });
});

describe("signing out", () => {
  const erased = vi.fn();
  onEraseLocalData(erased);

  beforeEach(async () => {
    stores.clear();
    mockViewer("alice");
    await signIn("t1");
    await drafts.set("k", "draft");
    erased.mockClear();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("erases drafts and every registered module's data by default", async () => {
    await signOut();
    expect(auth.get()).toMatchObject({ status: "signed-out", token: null });
    expect(await drafts.get("k")).toBeUndefined();
    expect(erased).toHaveBeenCalled();
    expect([...store("gitgud-auth").keys()]).toEqual([]);
  });

  it("can keep local data for the same user, without saying GitHub rejected the token", async () => {
    await signOut({ eraseData: false });
    expect(auth.get().rejected).toBeFalsy();
    expect(store("gitgud-auth").has("token")).toBe(false);
    await loadAuth();
    expect(auth.get()).toMatchObject({ status: "signed-out", token: null, rejected: null });
    await signIn("t2");
    expect(await drafts.get("k")).toBe("draft");
    expect(erased).not.toHaveBeenCalled();
  });

  it("erases kept data when another user signs in", async () => {
    await signOut({ eraseData: false });
    mockViewer("bob");
    await signIn("t3");
    expect(await drafts.get("k")).toBeUndefined();
    expect(erased).toHaveBeenCalled();
  });

  it("never stores a request's result in the cache after another user signs in", async () => {
    const { queryClient } = await import("@/api/queryClient");
    let finish!: (data: string) => void;
    const loading = queryClient.fetchQuery({ queryKey: ["issue", "alice", "secret", 1], queryFn: () => new Promise<string>((resolve) => (finish = resolve)) }).catch(() => {});
    await signOut({ eraseData: false });
    mockViewer("bob");
    await signIn("t3");
    finish("alice's private issue");
    await loading;
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(queryClient.getQueryData(["issue", "alice", "secret", 1])).toBeUndefined();
    expect([...store("gitgud-cache").values()]).toEqual([]);
  });
});

