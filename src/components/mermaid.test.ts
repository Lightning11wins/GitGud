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
/** Renders wait for this before finishing. */
let gate = Promise.resolve();
vi.mock("mermaid", () => {
  if (!online) throw new Error("Failed to fetch dynamically imported module");
  return {
    default: {
      initialize: () => {},
      render: async (id: string, source: string) => {
        await gate;
        return { svg: `<svg id="${id}" width="100%" viewBox="-8 -8 240.5 96"><title>${source}</title></svg>` };
      },
    },
  };
});
const erasers: (() => void)[] = [];
vi.mock("@/auth/token", () => ({ onEraseLocalData: (erase: () => void) => erasers.push(erase) }));
const eraseLocalData = () => erasers.forEach((erase) => erase());

const { cachedMermaid, renderMermaid } = await import("./mermaid");

describe("renderMermaid", () => {
  it("retries loading Mermaid after a failed load, like a dropped connection", async () => {
    await expect(renderMermaid("graph TD; A-->B", false)).rejects.toThrow();
    online = true;
    await expect(renderMermaid("graph TD; A-->B", false)).resolves.toMatchObject({ width: 240.5, height: 96 });
  });

  it("makes an image sized like the diagram", async () => {
    const { src } = await renderMermaid("graph LR; Start-->Stop", false);
    const svg = new DOMParser().parseFromString(decodeURIComponent(src.replace(/^data:image\/svg\+xml;charset=utf-8,/, "")), "image/svg+xml").documentElement;
    expect([svg.getAttribute("width"), svg.getAttribute("height")]).toEqual(["240.5", "96"]);
  });

  it("keeps only the most recently used diagrams", async () => {
    eraseLocalData();
    const sources = Array.from({ length: 51 }, (_, i) => `graph TD; A-->N${i}`);
    for (const source of sources.slice(0, 50)) await renderMermaid(source, false);
    cachedMermaid(sources[0], false);
    await renderMermaid(sources[50], false);
    expect(cachedMermaid(sources[0], false)).toBeDefined();
    expect(cachedMermaid(sources[1], false)).toBeUndefined();
    expect(cachedMermaid(sources[50], false)).toBeDefined();
  });

  it("doesn't cache a diagram whose render finishes after local data is erased", async () => {
    let finish!: () => void;
    gate = new Promise((resolve) => (finish = resolve));
    const svg = renderMermaid("graph TD; A-->Secret", true);
    eraseLocalData();
    finish();
    await svg;
    expect(cachedMermaid("graph TD; A-->Secret", true)).toBeUndefined();
  });
});
