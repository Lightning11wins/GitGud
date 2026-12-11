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

import { beforeEach, describe, expect, it, vi } from "vitest";
import { baseUrlFromRules, buildRules, GITHUB_PAGE, parseBaseUrl, RESERVED_OWNERS as EXTENSION_RESERVED } from "../../extension/rules.js";
import { RESERVED_OWNERS, toAppPath } from "./githubUrl";
import { updateSettings } from "./settings";

vi.stubGlobal("location", { origin: "http://localhost" });

const ORIGIN = "https://gitgud.example:4483";

/** Applies the rules like Firefox does for a top-level navigation, returning the redirect target or null. */
function redirect(url: string, initiator?: string, baseUrl = ORIGIN): string | null {
  let best: { priority: number; target: string | null } | null = null;
  for (const rule of buildRules(baseUrl)) {
    const { condition, action } = rule;
    const host = initiator && new URL(initiator).hostname;
    if (host && condition.excludedInitiatorDomains.some((d) => host === d || host.endsWith("." + d))) continue;
    const match = new RegExp(condition.regexFilter).exec(url);
    if (!match || (best && best.priority >= rule.priority)) continue;
    const target = action.type === "redirect" ? action.redirect.regexSubstitution.replace(/\\(\d)/g, (_, i) => match[i]) : null;
    best = { priority: rule.priority, target };
  }
  return best?.target ?? null;
}

const SUPPORTED = [
  "https://github.com/cli/cli/issues",
  "https://github.com/cli/cli/pulls?q=is%3Aopen",
  "https://github.com/cli/cli/issues/12",
  "https://github.com/cli/cli/issues/new",
  "https://github.com/cli/cli/pull/34",
  "https://github.com/cli/cli/pull/34#issuecomment-56",
  "https://github.com/cli/cli/pull/34/files",
  "https://github.com/cli/cli/pull/34/commits/abc123",
  "https://github.com/cli/cli/pull/34/checks/",
  "https://github.com/cli/cli/compare/main...dev",
  "https://github.com/cli/cli/issues/12?notification_referrer_id=NT_1#issuecomment-56",
];

const UNSUPPORTED = [
  "https://github.com/",
  "https://github.com/cli",
  "https://github.com/cli/cli",
  "https://github.com/cli/cli/blob/main/README.md",
  "https://github.com/cli/cli/actions",
  "https://github.com/cli/cli/pull/34/changes",
  "https://github.com/notifications",
  "https://github.com/settings/profile",
  "https://github.com/orgs/cli/issues",
  "https://gist.github.com/cli/cli/issues/1",
  "https://github.com.evil.example/cli/cli/issues/1",
];

describe("extension rules", () => {
  beforeEach(() => updateSettings({ repoTab: "all" }));

  it("redirects pages GitGud shows to the same path", () => {
    for (const url of SUPPORTED) {
      const u = new URL(url);
      expect(redirect(url, "https://mail.google.com/")).toBe(ORIGIN + u.pathname + u.search + u.hash);
      expect(toAppPath(url)).not.toBeNull();
    }
  });

  it("redirects navigations with no initiator", () => {
    expect(redirect(SUPPORTED[2])).toBe(`${ORIGIN}/cli/cli/issues/12`);
  });

  it("leaves other pages on GitHub", () => {
    for (const url of UNSUPPORTED) expect(redirect(url, "https://mail.google.com/"), url).toBeNull();
  });

  it("leaves navigations from GitHub and GitGud on GitHub", () => {
    for (const from of ["https://github.com/cli/cli", "https://gist.github.com/x", ORIGIN + "/cli/cli/pull/34"])
      expect(redirect(SUPPORTED[4], from)).toBeNull();
  });

  it("skips the same reserved paths as the app", () => {
    expect(new Set(EXTENSION_RESERVED)).toEqual(RESERVED_OWNERS);
  });

  it("redirects to GitGud served under a folder", () => {
    const base = parseBaseUrl("https://www.example.org/projects/gitgud/?tab=issues#top")!;
    expect(base).toBe("https://www.example.org/projects/gitgud");
    expect(redirect("https://github.com/cli/cli/issues/12", "https://mail.google.com/", base)).toBe("https://www.example.org/projects/gitgud/cli/cli/issues/12");
    expect(redirect(SUPPORTED[4], "https://www.example.org/projects/gitgud/cli/cli", base)).toBeNull();
  });

  it("round-trips the saved base URL", () => {
    expect(baseUrlFromRules(buildRules(ORIGIN))).toBe(ORIGIN);
    expect(baseUrlFromRules(buildRules("https://www.example.org/projects/gitgud"))).toBe("https://www.example.org/projects/gitgud");
    expect(baseUrlFromRules([])).toBeNull();
    expect(parseBaseUrl(" https://gitgud.example:4483/ ")).toBe(ORIGIN);
    expect(parseBaseUrl("https://gitgud.example:4483")).toBe(ORIGIN);
    expect(parseBaseUrl("javascript:alert(1)")).toBeNull();
    expect(parseBaseUrl("gitgud.example")).toBeNull();
  });

  it("reads rules saved with only an origin", () => {
    const saved = {
      id: 1,
      priority: 1,
      action: { type: "redirect" as const, redirect: { regexSubstitution: "https://gitgud.example:4483\\1" } },
      condition: { resourceTypes: ["main_frame"], excludedInitiatorDomains: ["github.com", "gitgud.example"], regexFilter: GITHUB_PAGE },
    };
    expect(baseUrlFromRules([saved])).toBe(ORIGIN);
  });

  it("keeps backslashes out of the substitution, where they're escapes", () => {
    expect(parseBaseUrl("https://www.example.org/projects\\1\\gitgud\\")).toBe("https://www.example.org/projects/1/gitgud");
  });

  it("refuses GitHub as the GitGud base URL, which would redirect to itself", () => {
    for (const input of ["https://github.com", "http://github.com/cli/cli", "https://www.github.com", "https://GitHub.com."]) expect(parseBaseUrl(input), input).toBeNull();
  });
});
