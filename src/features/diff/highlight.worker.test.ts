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
import type { WorkerRequest, WorkerResponse } from "./highlight.worker";

const shiki = vi.hoisted(() => ({ startFailures: 1, loadFailures: 1 }));
vi.mock("shiki/core", () => ({
  createHighlighterCore: async () => {
    if (shiki.startFailures-- > 0) throw new Error("Failed to load theme github-light");
    return {
      loadLanguage: async () => {},
      codeToTokensWithThemes: (code: string) => code.split("\n").map((content) => [{ content, variants: { light: { color: "#D73A49" }, dark: { color: "#F97583" } } }]),
    };
  },
}));
vi.mock("shiki/engine/javascript", () => ({ createJavaScriptRegexEngine: () => ({}) }));
vi.mock("shiki/themes", () => ({ bundledThemes: { "github-light": async () => ({}), "github-dark": async () => ({}) } }));
vi.mock("shiki/langs", () => ({
  bundledLanguages: {
    typescript: async () => {
      if (shiki.loadFailures-- > 0) throw new Error("Failed to fetch dynamically imported module: typescript.mjs");
      return { default: [] };
    },
  },
}));

describe("highlight worker", () => {
  it("retries a highlighter or language that failed to load", async () => {
    const posted: WorkerResponse[] = [];
    vi.stubGlobal("self", { postMessage: (m: WorkerResponse) => posted.push(m) });
    await import("./highlight.worker");
    const send = (m: WorkerRequest) => (self as unknown as { onmessage: (e: { data: WorkerRequest }) => void }).onmessage({ data: m });
    const code = "const answer = 42;";
    for (let id = 1; id <= 3; id++) {
      send({ type: "hl", id, lang: "typescript", code, pri: 0 });
      await vi.waitFor(() => expect(posted).toHaveLength(id));
    }
    expect(posted.map((m) => !!m.data)).toEqual([false, false, true]);
    vi.unstubAllGlobals();
  });
});
