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

import { onEraseLocalData } from "@/auth/token";

type Mermaid = (typeof import("mermaid"))["default"];

let lib: Promise<Mermaid> | undefined;
let queue: Promise<unknown> = Promise.resolve();
let nextId = 0;
const pending = new Map<string, Promise<string>>();
const done = new Map<string, string>();
onEraseLocalData(() => {
  pending.clear();
  done.clear();
});

const cacheKey = (source: string, dark: boolean) => `${dark ? "dark" : "light"}\n${source}`;

/** SVG already rendered for a Mermaid diagram in this theme. */
export function cachedMermaid(source: string, dark: boolean): string | undefined {
  return done.get(cacheKey(source, dark));
}

/** Renders a Mermaid diagram to SVG, once per source and theme. Loads Mermaid on first use. */
export function renderMermaid(source: string, dark: boolean): Promise<string> {
  const key = cacheKey(source, dark);
  let svg = pending.get(key);
  if (svg) return svg;
  // Renders run one at a time because `initialize` sets the theme globally.
  svg = queue.then(async () => {
    const mermaid = await (lib ??= import("mermaid").then(
      (m) => m.default,
      (e) => {
        lib = undefined;
        throw e;
      },
    ));
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      suppressErrorRendering: true,
      theme: dark ? "dark" : "default",
      fontFamily: getComputedStyle(document.body).fontFamily,
    });
    const { svg } = await mermaid.render(`gitgud-mermaid-${nextId++}`, source);
    done.set(key, svg);
    return svg;
  });
  queue = svg.catch(() => pending.delete(key));
  pending.set(key, svg);
  return svg;
}
