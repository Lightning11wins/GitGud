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

import "fake-indexeddb/auto";
import { act, cleanup, configure, render } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import { App } from "@/App";
import { clearCache, queryClient, readRecent } from "@/api/queryClient";
import { auth } from "@/auth/token";
import { drafts } from "@/lib/drafts";
import { fakeGitHub, type FakeGitHub } from "./fakeGitHub";
import { VIEWER } from "./world";

// Rendering a long timeline can take over the default second on a busy machine.
configure({ asyncUtilTimeout: 5000 });

/**
 * Runs each test against a fresh fake GitHub, signed in, with empty caches. Call at the top of a
 * test file; the returned getter gives the current test's fake.
 */
export function useFakeGitHub(): () => FakeGitHub {
  let gh: FakeGitHub;
  beforeEach(() => {
    gh = fakeGitHub();
    vi.stubGlobal("fetch", gh.fetch);
    auth.set({ status: "signed-in", token: "test-token", viewer: VIEWER });
  });
  afterEach(async () => {
    cleanup();
    await clearCache();
    await drafts.clearAll();
    vi.unstubAllGlobals();
  });
  return () => gh;
}

/** Renders the app at `path`. */
export function openApp(path: string) {
  window.history.pushState({}, "", path);
  return render(<App />);
}

/** Moves to `path` in the running app, like clicking an in-app link. */
export async function navigate(path: string) {
  await act(async () => {
    window.history.pushState({}, "", path);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
}

/** Waits for pending IndexedDB writes, such as persisted queries, to land. */
export async function settle() {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 10));
}

/**
 * Simulates reloading the tab at `path`: the in-memory cache is dropped and the app starts again from
 * what IndexedDB holds, as `main.tsx` does.
 */
export async function reload(path: string) {
  await settle();
  cleanup();
  queryClient.clear();
  const recent = await readRecent();
  recent.apply();
  return openApp(path);
}
