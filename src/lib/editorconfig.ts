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

/** Sections of an `.editorconfig` in file order: which paths each applies to and its properties, with lowercase names. */
export type EditorConfig = { matches: (path: string) => boolean; props: Record<string, string> }[];

/** Parses an `.editorconfig` at the repository root. Lines it can't read are skipped, as editors do. */
export function parseEditorConfig(text: string): EditorConfig {
  const sections: EditorConfig = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line[0] === "#" || line[0] === ";") continue;
    if (line[0] === "[" && line.endsWith("]")) {
      sections.push({ matches: globMatcher(line.slice(1, -1)), props: {} });
      continue;
    }
    const eq = line.indexOf("=");
    if (eq < 0 || !sections.length) continue;
    sections[sections.length - 1].props[line.slice(0, eq).trim().toLowerCase()] = line.slice(eq + 1).trim().toLowerCase();
  }
  return sections;
}

/** The tab width `config` sets for the repo-relative `path`, if any. */
export function tabWidth(config: EditorConfig, path: string): number | undefined {
  const props: Record<string, string> = {};
  for (const s of config) {
    if (!s.matches(path)) continue;
    for (const [k, v] of Object.entries(s.props)) {
      if (v === "unset") delete props[k];
      else props[k] = v;
    }
  }
  const width = Number(props.tab_width ?? props.indent_size);
  return Number.isInteger(width) && width > 0 ? width : undefined;
}

/**
 * One step of a compiled glob: a literal character, `?`, a `[...]` set, `*` (within a segment),
 * `**` (across segments), `**` before a slash (any leading directories), a `{lo..hi}` number, or `{a,b}` alternatives.
 */
type Part =
  | { kind: "char"; char: string }
  | { kind: "one" }
  | { kind: "set"; negated: boolean; ranges: [string, string][] }
  | { kind: "star" }
  | { kind: "globstar" }
  | { kind: "dirs" }
  | { kind: "number"; lo: number; hi: number }
  | { kind: "alts"; alts: Part[][] };

/**
 * Tests repo-relative paths against an EditorConfig glob. Matching tracks every position a path
 * could reach after each part, so its time is the glob's length times the path's, whatever the glob.
 */
function globMatcher(glob: string): (path: string) => boolean {
  const anchored = /\//.test(glob.replace(/\[[^\]]*\]/g, ""));
  const parts = compile(glob.replace(/^\//, ""));
  if (!anchored) parts.unshift({ kind: "dirs" });
  return (path) => {
    const start = new Array<boolean>(path.length + 1).fill(false);
    start[0] = true;
    return advance(parts, path, start)[path.length];
  };
}

/** The parts `glob` compiles to. */
function compile(glob: string): Part[] {
  const parts: Part[] = [];
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "\\" && i + 1 < glob.length) {
      parts.push({ kind: "char", char: glob[++i] });
    } else if (c === "*") {
      if (glob.startsWith("**/", i)) {
        parts.push({ kind: "dirs" });
        i += 2;
      } else if (glob[i + 1] === "*") {
        parts.push({ kind: "globstar" });
        i++;
      } else parts.push({ kind: "star" });
    } else if (c === "?") {
      parts.push({ kind: "one" });
    } else if (c === "[" && glob.indexOf("]", i + 2) > 0) {
      const end = glob.indexOf("]", i + 2);
      const set = glob.slice(i + 1, end);
      const negated = set[0] === "!";
      parts.push({ kind: "set", negated, ranges: setRanges(negated ? set.slice(1) : set) });
      i = end;
    } else if (c === "{" && closingBrace(glob, i) > 0) {
      const end = closingBrace(glob, i);
      const inner = glob.slice(i + 1, end);
      const range = /^([+-]?\d+)\.\.([+-]?\d+)$/.exec(inner);
      const alts = splitTop(inner);
      if (range) parts.push({ kind: "number", lo: Math.min(+range[1], +range[2]), hi: Math.max(+range[1], +range[2]) });
      else if (alts.length > 1) parts.push({ kind: "alts", alts: alts.map(compile) });
      else parts.push({ kind: "char", char: "{" }, ...compile(inner), { kind: "char", char: "}" });
      i = end;
    } else {
      parts.push({ kind: "char", char: c });
    }
  }
  return parts;
}

/** Character ranges in the contents of a `[...]` set, with single characters as one-character ranges. */
function setRanges(set: string): [string, string][] {
  const ranges: [string, string][] = [];
  for (let i = 0; i < set.length; i++) {
    if (set[i + 1] === "-" && i + 2 < set.length) {
      ranges.push([set[i], set[i + 2]]);
      i += 2;
    } else ranges.push([set[i], set[i]]);
  }
  return ranges;
}

/** Positions in `path` reachable after matching `parts` from any position marked in `from`. */
function advance(parts: Part[], path: string, from: boolean[]): boolean[] {
  let at = from;
  for (const part of parts) {
    if (!at.includes(true)) return at;
    const next = new Array<boolean>(path.length + 1).fill(false);
    if (part.kind === "alts") {
      for (const alt of part.alts) advance(alt, path, at).forEach((ok, i) => ok && (next[i] = true));
    } else if (part.kind === "star" || part.kind === "globstar") {
      let run = false;
      for (let i = 0; i <= path.length; i++) {
        run ||= at[i];
        next[i] = run;
        if (part.kind === "star" && path[i] === "/") run = false;
      }
    } else if (part.kind === "dirs") {
      let seen = false;
      for (let i = 0; i <= path.length; i++) {
        next[i] = at[i] || (seen && path[i - 1] === "/");
        seen ||= at[i];
      }
    } else if (part.kind === "number") {
      for (let i = 0; i < path.length; i++) {
        if (!at[i]) continue;
        let end = /[+-]/.test(path[i]) ? i + 1 : i;
        while (end < path.length && /\d/.test(path[end])) {
          end++;
          const n = Number(path.slice(i, end));
          if (n >= part.lo && n <= part.hi) next[end] = true;
        }
      }
    } else {
      for (let i = 0; i < path.length; i++) if (at[i] && matchesChar(part, path[i])) next[i + 1] = true;
    }
    at = next;
  }
  return at;
}

function matchesChar(part: Extract<Part, { kind: "char" | "one" | "set" }>, c: string): boolean {
  if (part.kind === "char") return c === part.char;
  if (part.kind === "one") return c !== "/";
  return part.ranges.some(([lo, hi]) => c >= lo && c <= hi) !== part.negated;
}

/** Index of the `}` closing the `{` at `start`, or -1. */
function closingBrace(glob: string, start: number): number {
  let depth = 0;
  for (let i = start; i < glob.length; i++) {
    if (glob[i] === "\\") i++;
    else if (glob[i] === "{") depth++;
    else if (glob[i] === "}" && --depth === 0) return i;
  }
  return -1;
}

/** Splits brace contents at commas outside nested braces. */
function splitTop(inner: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < inner.length; i++) {
    if (inner[i] === "\\") i++;
    else if (inner[i] === "{") depth++;
    else if (inner[i] === "}") depth--;
    else if (inner[i] === "," && depth === 0) {
      parts.push(inner.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(inner.slice(start));
  return parts;
}
