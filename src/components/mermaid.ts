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
import { parseMermaidSvg } from "@/lib/trustedTypes";

type Mermaid = (typeof import("mermaid"))["default"];

/** A rendered diagram as an image, so its styles and markup can't reach the page: an SVG data URL and its size in CSS pixels. */
export interface MermaidImage {
  src: string;
  width: number;
  height: number;
}

/**
 * Mermaid CSS that reverts the page's styles on the HTML in a diagram's labels, so Mermaid measures text
 * as the image draws it. Mermaid nests it under the diagram's id, which outranks the page's selectors.
 */
const ISOLATION_CSS = ":where(foreignObject *) { all: revert; }";

/** How many rendered diagrams to keep; the least recently used goes first. */
const DONE_MAX = 50;

let lib: Promise<Mermaid> | undefined;
let queue: Promise<unknown> = Promise.resolve();
let nextId = 0;
const pending = new Map<string, Promise<MermaidImage>>();
/** Rendered diagrams by theme and source, least recently used first. */
const done = new Map<string, MermaidImage>();
/** Counts erasures, so a render started before one doesn't fill the cache after it. */
let generation = 0;
onEraseLocalData(() => {
  generation++;
  pending.clear();
  done.clear();
});

const cacheKey = (source: string, dark: boolean) => `${dark ? "dark" : "light"}\n${source}`;

/**
 * Mermaid's SVG as a standalone image. Its size comes from the viewBox, since Mermaid sizes the SVG to its
 * container. The image needs XML, so HTML in labels is serialized again.
 */
function toImage(svg: string): MermaidImage {
  const root = parseMermaidSvg(svg).querySelector("svg");
  const [width, height] = (root?.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).slice(2).map(Number);
  if (!root || !(width > 0 && height > 0)) throw new Error(`Failed to size Mermaid's SVG: no viewBox in ${svg.slice(0, 200)}`);
  root.setAttribute("width", String(width));
  root.setAttribute("height", String(height));
  return { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(root))}`, width, height };
}

/** A Mermaid diagram already rendered in this theme. */
export function cachedMermaid(source: string, dark: boolean): MermaidImage | undefined {
  const key = cacheKey(source, dark);
  const image = done.get(key);
  if (image !== undefined) {
    done.delete(key);
    done.set(key, image);
  }
  return image;
}

/** Renders a Mermaid diagram to an image, once per source and theme while it stays cached. Loads Mermaid on first use. */
export function renderMermaid(source: string, dark: boolean): Promise<MermaidImage> {
  const cached = cachedMermaid(source, dark);
  if (cached !== undefined) return Promise.resolve(cached);
  const key = cacheKey(source, dark);
  const waiting = pending.get(key);
  if (waiting) return waiting;
  const started = generation;
  // Renders run one at a time because `initialize` sets the theme globally.
  const rendering = queue.then(async () => {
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
      themeCSS: ISOLATION_CSS,
      fontFamily: getComputedStyle(document.body).fontFamily,
    });
    // Mermaid measures text in the page; this container inherits none of the page's styles.
    const scratch = document.createElement("div");
    scratch.style.cssText = "all: initial; display: block; position: absolute; top: 0; left: 0; visibility: hidden";
    document.body.append(scratch);
    let svg: string;
    try {
      ({ svg } = await mermaid.render(`gitgud-mermaid-${nextId++}`, source, scratch));
    } finally {
      scratch.remove();
    }
    const image = toImage(svg);
    if (started === generation) {
      done.set(key, image);
      if (done.size > DONE_MAX) done.delete(done.keys().next().value!);
    }
    return image;
  });
  const forget = () => {
    if (pending.get(key) === rendering) pending.delete(key);
  };
  queue = rendering.then(forget, forget);
  pending.set(key, rendering);
  return rendering;
}
