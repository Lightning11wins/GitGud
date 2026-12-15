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

import { settings } from "./settings";

/** The browser path the app is served under, without a trailing slash: "" at the site root. */
function basePath(): string {
  return import.meta.env.BASE_URL.replace(/\/$/, "");
}

/** The browser path for an in-app path. */
export function toBrowserPath(appPath: string): string {
  return basePath() + appPath;
}

/** The in-app path for a browser path under the app's base path. Other paths pass through unchanged. */
export function fromBrowserPath(path: string): string {
  const base = basePath();
  if (path === base) return "/";
  return path.startsWith(`${base}/`) ? path.slice(base.length) : path;
}

/** Path to a repo's default tab. */
export function repoPath(owner: string, repo: string): string {
  const tab = settings.get().repoTab;
  return tab === "issues" || tab === "pulls" ? `/${owner}/${repo}/${tab}` : `/${owner}/${repo}`;
}

/** The pull request board's path. Without `repo` params, it shows the pinned repositories. */
export const BOARD_PATH = "/pulls/board";

/** Path to the board for `repos` (each `owner/name`), filtered by the user's search text `q`. */
export function boardPath(repos: string[], q = ""): string {
  const params = new URLSearchParams(repos.length ? repos.map((r) => ["repo", r]) : [["repo", ""]]);
  if (q) params.set("q", q);
  return `${BOARD_PATH}?${params}`;
}

/** Path to a repo's compare page for `refs`, each a branch name or `owner:branch`, joined by `...`. */
export function comparePath(owner: string, repo: string, ...refs: string[]): string {
  const encodeRef = (ref: string) => ref.split(":").map((part) => part.split("/").map(encodeURIComponent).join("/")).join(":");
  const spec = refs.map(encodeRef).join("...");
  return `/${owner}/${repo}/compare${spec ? `/${spec}` : ""}`;
}

/** True for a name GitHub allows for an owner or repo: letters, digits, `_`, `.`, and `-`, but not only dots. */
export function isValidName(name: string): boolean {
  return /^[\w.-]+$/.test(name) && !/^\.+$/.test(name);
}

/** In-app paths under `/settings`, which isn't an owner here. */
const SETTINGS_PATHS = new Set(["/settings", "/settings/organizations"]);

/**
 * True when an in-app path's owner or repo segment isn't a valid name, so a crafted link can't
 * send API requests outside the repo it names. `settings` is an owner only on its own pages.
 */
export function hasBadName(pathname: string): boolean {
  const segments = pathname.split("/").filter(Boolean);
  if (SETTINGS_PATHS.has(`/${segments.join("/")}`)) return false;
  return segments[0] === "settings" || !segments.slice(0, 2).every(isValidName);
}

/** Routes this app handles, mirroring github.com paths. */
const SUPPORTED = [
  /^\/[^/]+\/?$/,
  /^\/[^/]+\/[^/]+\/?$/,
  /^\/[^/]+\/[^/]+\/(issues|pulls)\/?$/,
  /^\/[^/]+\/[^/]+\/issues\/(\d+|new)\/?$/,
  /^\/[^/]+\/[^/]+\/pull\/\d+(\/(files|commits|checks)(\/[0-9a-f]+)?)?\/?$/,
  /^\/[^/]+\/[^/]+\/compare(\/.*)?$/,
];

/** github.com top-level paths that look like `/:owner` or `/:owner/:repo` but aren't. */
export const RESERVED_OWNERS = new Set([
  "about", "account", "apps", "codespaces", "collections", "copilot", "customer-stories", "dashboard", "enterprise",
  "enterprises", "explore", "features", "join", "login", "logout", "marketplace", "new", "notifications", "orgs",
  "organizations", "pricing", "pulls", "issues", "readme", "search", "security", "settings", "signup", "site", "sponsors",
  "stars", "team", "topics", "trending", "users", "watching",
]);

/**
 * Converts user input into an in-app path. Accepts github.com URLs, `owner/repo`,
 * `owner/repo#123`, and in-app paths. Returns null when the target isn't handled here.
 */
export function toAppPath(input: string): string | null {
  const text = input.trim();
  const short = /^([\w.-]+)\/([\w.-]+)(?:#(\d+))?$/.exec(text);
  if (short) {
    const [, owner, repo, number] = short;
    if (RESERVED_OWNERS.has(owner.toLowerCase()) || !isValidName(owner) || !isValidName(repo)) return null;
    return number ? `/${owner}/${repo}/issues/${number}` : repoPath(owner, repo);
  }
  let url: URL;
  try {
    url = new URL(text, location.origin);
  } catch {
    return null;
  }
  const isGitHub = url.hostname === "github.com" || url.hostname === "www.github.com";
  if (!isGitHub && url.origin !== location.origin) return null;
  const path = (isGitHub ? url.pathname : fromBrowserPath(url.pathname)).replace(/\/$/, "") || "/";
  if (!SUPPORTED.some((re) => re.test(path)) || RESERVED_OWNERS.has(path.split("/")[1].toLowerCase())) return null;
  if (!path.split("/").slice(1, 3).every(isValidName)) return null;
  const repo = /^\/([^/]+)\/([^/]+)$/.exec(path);
  if (repo && !url.search) return repoPath(repo[1], repo[2]) + url.hash;
  return path + url.search + url.hash;
}

/** The in-app path for a github.com URL whose page GitGud shows, or null for any other link. */
export function githubAppPath(url: string): string | null {
  return /^https?:\/\/(www\.)?github\.com\//.test(url) ? toAppPath(url) : null;
}

/** True for an absolute http or https URL, the only kinds safe to link from text a repository controls. */
export function isWebUrl(url: string): boolean {
  return URL.canParse(url) && ["http:", "https:"].includes(new URL(url).protocol);
}

/** The github.com URL for an in-app path. */
export function toGitHubUrl(appPath: string): string {
  return `https://github.com${appPath}`;
}

/** Where a link on the GitHub page for an in-app path goes: relative hrefs resolve against that page; absolute, fragment-only, and invalid ones return unchanged. */
export function resolveOnGitHub(href: string, appPath: string): string {
  const page = toGitHubUrl(appPath);
  return href.startsWith("#") || URL.canParse(href) || !URL.canParse(href, page) ? href : new URL(href, page).href;
}
