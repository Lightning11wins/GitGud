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

import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createHeldChanges, HOLD_MS } from "./heldChanges";
import { syncSubjects } from "./subjects";

const KEY = ["pull", "acme", "app", 2];
const OLD_REF = { id: "REF_kwDOVldZ47NyZWZzL2hlYWRzL3ByLWJvYXJk" };
const bug = { id: "LA_kwDOVldZ488AAAACHTnmXw", name: "bug", color: "d73a4a", description: "Something isn't working" };
const ui = { id: "LA_kwDOVldZ488AAAACHTnmZg", name: "ui", color: "0075ca", description: null };

function setup() {
  const client = new QueryClient();
  const held = createHeldChanges(client, () => {});
  /** Fetches KEY, with GitHub answering `read`. */
  const fetchRead = (read: object) => client.fetchQuery({ queryKey: KEY, queryFn: () => read, staleTime: 0 }).then(() => client.getQueryData<Record<string, unknown>>(KEY));
  return { client, held, fetchRead };
}

afterEach(() => vi.useRealTimers());

describe("holdPatch", () => {
  it("keeps a change when a read lags behind it, and shows reads that moved past it", async () => {
    const { client, held, fetchRead } = setup();
    client.setQueryData(KEY, { state: "MERGED", headRef: OLD_REF });
    held.holdPatch(KEY, { headRef: null });
    expect(client.getQueryData(KEY)).toEqual({ state: "MERGED", headRef: null });
    expect((await fetchRead({ state: "MERGED", headRef: OLD_REF }))!.headRef).toBeNull();
    // Restored elsewhere: a new ref.
    const restored = { id: "REF_kwDOVldZ47NyZWZzL2hlYWRzL3ByLWJvYXJl" };
    expect((await fetchRead({ state: "MERGED", headRef: restored }))!.headRef).toEqual(restored);
  });

  it("keeps a change that setQueryData writes over, like warming rows", () => {
    const { client, held } = setup();
    client.setQueryData(KEY, { state: "OPEN" });
    held.holdPatch(KEY, { state: "CLOSED" });
    client.setQueryData(KEY, { state: "OPEN" });
    expect(client.getQueryData(KEY)).toEqual({ state: "CLOSED" });
  });

  it("shows the latest of several changes to a field whichever one a read lags behind", async () => {
    const { client, held, fetchRead } = setup();
    client.setQueryData(KEY, { labels: { nodes: [bug] } });
    held.holdPatch(KEY, { labels: { nodes: [bug, ui] } });
    held.holdPatch(KEY, { labels: { nodes: [bug] } });
    expect(await fetchRead({ labels: { nodes: [ui, bug] } })).toEqual({ labels: { nodes: [bug] } });
    expect(await fetchRead({ labels: { nodes: [bug] } })).toEqual({ labels: { nodes: [bug] } });
  });

  it("matches GitHub objects by id and lists in any order", async () => {
    const { client, held, fetchRead } = setup();
    client.setQueryData(KEY, { labels: { nodes: [{ id: bug.id, name: bug.name, color: bug.color }] } });
    held.holdPatch(KEY, { labels: { nodes: [{ id: bug.id, name: bug.name, color: bug.color }, { id: ui.id, name: ui.name, color: ui.color }] } });
    held.holdPatch(KEY, { labels: { nodes: [] } });
    expect(await fetchRead({ labels: { nodes: [ui, bug] } })).toEqual({ labels: { nodes: [] } });
  });

  it("stops holding a released change", async () => {
    const { client, held, fetchRead } = setup();
    client.setQueryData(KEY, { title: "Fix crash" });
    const release = held.holdPatch(KEY, { title: "Fix the crash on save" });
    release();
    expect(await fetchRead({ title: "Fix crash" })).toEqual({ title: "Fix crash" });
  });

  it("stops holding a change after HOLD_MS", async () => {
    vi.useFakeTimers();
    const { client, held, fetchRead } = setup();
    client.setQueryData(KEY, { isDraft: true });
    held.holdPatch(KEY, { isDraft: false });
    vi.advanceTimersByTime(HOLD_MS - 1);
    expect(await fetchRead({ isDraft: true })).toEqual({ isDraft: false });
    vi.advanceTimersByTime(1);
    expect(await fetchRead({ isDraft: true })).toEqual({ isDraft: true });
  });
});

describe("hold", () => {
  it("reapplies a change to list data", async () => {
    const { client, held } = setup();
    const key = ["timeline", "acme", "app", 2];
    client.setQueryData(key, { items: [{ id: "IC_kwDOA1" }, { id: "IC_kwDOA2" }] });
    held.hold<{ items: { id: string }[] }>(key, (d) => (d.items.some((i) => i.id === "IC_kwDOA2") ? { items: d.items.filter((i) => i.id !== "IC_kwDOA2") } : d));
    await client.fetchQuery({ queryKey: key, queryFn: () => ({ items: [{ id: "IC_kwDOA1" }, { id: "IC_kwDOA2" }] }), staleTime: 0 });
    expect(client.getQueryData(key)).toEqual({ items: [{ id: "IC_kwDOA1" }] });
  });
});

describe("with subject sync", () => {
  it("keeps a lagging read of a page from spreading to list rows", async () => {
    const client = new QueryClient();
    const held = createHeldChanges(client, () => {});
    syncSubjects(client);
    const issue = { __typename: "Issue", id: "I_kwDOA1", number: 2, title: "Crash on save", url: "https://github.com/acme/app/issues/2", state: "OPEN", stateReason: null, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z", repository: { nameWithOwner: "acme/app" }, labels: { nodes: [] }, assignees: { nodes: [] } };
    const key = ["issue", "acme", "app", 2];
    const list = ["repo-list", "acme", "app", "is:open"];
    client.setQueryData(key, issue);
    client.setQueryData(list, { items: [issue] });
    held.holdPatch(key, { state: "CLOSED", stateReason: "COMPLETED" });
    await client.fetchQuery({ queryKey: key, queryFn: () => issue, staleTime: 0 });
    expect(client.getQueryData<typeof issue>(key)!.state).toBe("CLOSED");
    expect(client.getQueryData<{ items: (typeof issue)[] }>(list)!.items[0].state).toBe("CLOSED");
  });
});
