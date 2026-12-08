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

import { act, cleanup, render, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PRI_VISIBLE, useTokens } from "./highlight";
import type { WorkerRequest, WorkerResponse } from "./highlight.worker";

class FakeWorker {
  static started: FakeWorker[] = [];
  posted: WorkerRequest[] = [];
  terminated = false;
  onmessage: ((e: { data: WorkerResponse }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  constructor() {
    FakeWorker.started.push(this);
  }
  postMessage(m: WorkerRequest) {
    this.posted.push(m);
  }
  terminate() {
    this.terminated = true;
  }
  /** Answers request `id` with one plain token per line. */
  reply(id: number, lines: number) {
    const starts = Uint32Array.from({ length: lines + 1 }, (_, i) => i * 2);
    const data = Uint32Array.from({ length: lines * 2 }, (_, i) => (i % 2 ? 0 : 4));
    act(() => this.onmessage!({ data: { id, palette: [], starts, data } }));
  }
}
vi.stubGlobal("Worker", FakeWorker);
const current = () => FakeWorker.started[FakeWorker.started.length - 1];
const requests = (w: FakeWorker) => w.posted.filter((m) => m.type === "hl");

afterEach(cleanup);

describe("useTokens", () => {
  it("highlights every file of a PR with more files than the cache holds", () => {
    const keys = Array.from({ length: 900 }, (_, i) => `pr-1:src/file${i}.ts:R`);
    const seen = new Map<string, unknown>();
    function File({ k }: { k: string }) {
      seen.set(k, useTokens(k, "typescript", () => "let x = 1;", PRI_VISIBLE));
      return null;
    }
    render(
      <>
        {keys.map((k) => (
          <File key={k} k={k} />
        ))}
      </>,
    );
    const w = current();
    expect(w.posted.filter((m) => m.type === "cancel")).toEqual([]);
    for (const m of requests(w)) w.reply(m.id, 1);
    expect(keys.filter((k) => !seen.get(k))).toEqual([]);
  });

  it("shows plain text when the worker crashes, then highlights with a new worker", () => {
    const code = () => "const a = 1;\nconst b = 2;";
    const first = renderHook(() => useTokens("pr-2:src/a.ts:R", "typescript", code, PRI_VISIBLE));
    const crashed = current();
    expect(first.result.current).toBe(undefined);
    act(() => crashed.onerror!());
    expect(first.result.current).toBe(null);
    expect(crashed.terminated).toBe(true);
    const second = renderHook(() => useTokens("pr-2:src/b.ts:R", "typescript", code, PRI_VISIBLE));
    const restarted = current();
    expect(restarted).not.toBe(crashed);
    restarted.reply(requests(restarted)[0].id, 2);
    expect(second.result.current?.starts).toHaveLength(3);
  });
});
