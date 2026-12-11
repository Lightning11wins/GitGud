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

import DOMPurify, { type Config, type WindowLike } from "dompurify";

// Trusted Types policies. The CSP in server/headers.mjs lets only these and DOMPurify's write HTML or load
// scripts, so no other string reaches `innerHTML` or `new Worker` unchecked.

type PolicyFactory = NonNullable<WindowLike["trustedTypes"]>;
const factory = (globalThis as { trustedTypes?: PolicyFactory }).trustedTypes;

function sameOrigin(url: string): string {
  if (new URL(url, location.href).origin !== location.origin) throw new Error(`Failed to load script ${url}: not from this site`);
  return url;
}

// Catches strings that libraries write to HTML and script URL sinks. Scripts from strings stay blocked.
factory?.createPolicy("default", {
  createHTML: (html) => DOMPurify.sanitize(html),
  createScriptURL: sameOrigin,
});

const mermaidPolicy = factory?.createPolicy("gitgud-mermaid", { createHTML: (svg) => svg });
const markdownPolicy = factory?.createPolicy("gitgud-markdown", { createHTML: (html) => html, createScriptURL: sameOrigin });

/** DOMPurify for GitHub-rendered markdown, apart from the global instance, so hooks added to it run only on markdown. */
export const markdownPurify = DOMPurify();

/** `html` sanitized by `markdownPurify` with `config`, as TrustedHTML where the browser has Trusted Types. */
export function sanitizeMarkdown(html: string, config: Config): TrustedHTML | string {
  return markdownPurify.sanitize(html, { ...config, RETURN_TRUSTED_TYPE: true, TRUSTED_TYPES_POLICY: markdownPolicy as Config["TRUSTED_TYPES_POLICY"] });
}

/**
 * Mermaid's rendered SVG, parsed into an inert document that runs no scripts and loads nothing. Mermaid
 * sanitizes it in strict mode, and another pass with DOMPurify's defaults would strip parts of diagrams.
 */
export function parseMermaidSvg(svg: string): Document {
  return new DOMParser().parseFromString((mermaidPolicy?.createHTML(svg) ?? svg) as string, "text/html");
}
