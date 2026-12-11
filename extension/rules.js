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

// Redirect rules for declarativeNetRequest, kept free of extension APIs so they can be unit tested.

/** GitHub pages GitGud shows: repo issue and pull request lists, issues, pull requests, and compare views. */
export const GITHUB_PAGE =
  "^https://github\\.com(/[^/?#]+/[^/?#]+/(issues|pulls|issues/([0-9]+|new)|pull/[0-9]+(/(files|commits|checks)(/[0-9a-f]+)?)?|compare(/[^?#]*)?)/?([?#].*)?)$";

/** github.com top-level paths that look like `/:owner` but aren't. Mirrors `RESERVED_OWNERS` in src/lib/githubUrl.ts. */
export const RESERVED_OWNERS = [
  "about", "account", "apps", "codespaces", "collections", "copilot", "customer-stories", "dashboard", "enterprise",
  "enterprises", "explore", "features", "join", "login", "logout", "marketplace", "new", "notifications", "orgs",
  "organizations", "pricing", "pulls", "issues", "readme", "search", "security", "settings", "signup", "site", "sponsors",
  "stars", "team", "topics", "trending", "users", "watching",
];

export const REDIRECT_RULE_ID = 1;
export const RESERVED_RULE_ID = 2;

/**
 * Rules that send top-level github.com navigations to the same page under GitGud's `baseUrl` (e.g.
 * `https://gitgud.example:4483` or `https://www.example.org/projects/gitgud`), except navigations started from github.com or GitGud.
 */
export function buildRules(baseUrl) {
  const condition = {
    resourceTypes: ["main_frame"],
    excludedInitiatorDomains: ["github.com", new URL(baseUrl).hostname],
  };
  return [
    {
      id: REDIRECT_RULE_ID,
      priority: 1,
      action: { type: "redirect", redirect: { regexSubstitution: baseUrl + "\\1" } },
      condition: { ...condition, regexFilter: GITHUB_PAGE },
    },
    {
      id: RESERVED_RULE_ID,
      priority: 2,
      action: { type: "allow" },
      condition: { ...condition, regexFilter: `^https://github\\.com/(${RESERVED_OWNERS.join("|")})/` },
    },
  ];
}

/** The GitGud base URL from a saved redirect rule, or null when none is saved. */
export function baseUrlFromRules(rules) {
  const rule = rules.find((r) => r.id === REDIRECT_RULE_ID);
  return rule ? rule.action.redirect.regexSubstitution.replace(/\\1$/, "") : null;
}

/**
 * The base URL of a GitGud URL typed by the user: its origin and path without a trailing slash. Null when it isn't an
 * http(s) URL or is GitHub's, which would redirect to itself. The URL parser turns `\` into `/`, so `regexSubstitution` sees no escapes.
 */
export function parseBaseUrl(input) {
  try {
    const url = new URL(input.trim());
    if (/(^|\.)github\.com\.?$/.test(url.hostname)) return null;
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin + url.pathname.replace(/\/+$/, "") : null;
  } catch {
    return null;
  }
}
