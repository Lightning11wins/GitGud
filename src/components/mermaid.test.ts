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

import { describe, expect, it, vi } from "vitest";

let online = false;
vi.mock("mermaid", () => {
  if (!online) throw new Error("Failed to fetch dynamically imported module");
  return { default: { initialize: () => {}, render: async (_id: string, source: string) => ({ svg: `<svg>${source}</svg>` }) } };
});

const { renderMermaid } = await import("./mermaid");

describe("renderMermaid", () => {
  it("retries loading Mermaid after a failed load, like a dropped connection", async () => {
    await expect(renderMermaid("graph TD; A-->B", false)).rejects.toThrow();
    online = true;
    await expect(renderMermaid("graph TD; A-->B", false)).resolves.toBe("<svg>graph TD; A-->B</svg>");
  });
});
