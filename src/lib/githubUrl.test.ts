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

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { updateSettings } from "./settings";
import { matchRoutes } from "react-router";
import { comparePath, fromBrowserPath, githubAppPath, hasBadName, isValidName, isWebUrl, resolveOnGitHub, toAppPath, toBrowserPath } from "./githubUrl";

vi.stubGlobal("location", { origin: "http://localhost" });

describe("toAppPath", () => {
  beforeEach(() => updateSettings({ repoTab: "all" }));

  it("opens repos on the All tab by default", () => {
    expect(toAppPath("cli/cli")).toBe("/cli/cli");
    expect(toAppPath("https://github.com/cli/cli/")).toBe("/cli/cli");
  });

  it("opens repos on the default tab", () => {
    updateSettings({ repoTab: "pulls" });
    expect(toAppPath("cli/cli")).toBe("/cli/cli/pulls");
    expect(toAppPath("https://github.com/cli/cli")).toBe("/cli/cli/pulls");
    expect(toAppPath("cli/cli#12")).toBe("/cli/cli/issues/12");
    expect(toAppPath("https://github.com/cli/cli/issues")).toBe("/cli/cli/issues");
    expect(toAppPath("/cli/cli?q=is%3Aclosed")).toBe("/cli/cli?q=is%3Aclosed");
  });

  it("rejects names that could change an API path", () => {
    expect(toAppPath("https://github.com/cli/cli%23/issues/1")).toBeNull();
    expect(toAppPath("https://github.com/cli/cli%3Fx%2F/pulls")).toBeNull();
    expect(toAppPath("/cli%2F..%2F..%2Fuser/x/issues")).toBeNull();
    expect(toAppPath("../..")).toBeNull();
    expect(toAppPath("cli/..#1")).toBeNull();
  });

  it("rejects github.com pages that aren't owners", () => {
    expect(toAppPath("settings/foo")).toBeNull();
    expect(toAppPath("orgs/cli")).toBeNull();
  });
});

describe("hasBadName", () => {
  it("accepts settings pages and valid names", () => {
    for (const path of ["/", "/settings", "/settings/", "/settings/organizations", "/cli", "/cli/cli/pull/1/files"]) expect(hasBadName(path)).toBe(false);
  });

  it("rejects names that could change an API path", () => {
    for (const path of ["/settings/..%2F..%2Fuser", "/settings/foo", "/settings/foo/issues/1", "/cli/..", "/cli%2F..%2Fx/cli", "/cli/cli%3Fx"]) {
      expect(hasBadName(path)).toBe(true);
    }
  });
});

describe("githubAppPath", () => {
  beforeEach(() => updateSettings({ repoTab: "all" }));

  it("maps github.com pages GitGud shows", () => {
    expect(githubAppPath("https://github.com/LightSys/centrallix/issues/265")).toBe("/LightSys/centrallix/issues/265");
    expect(githubAppPath("https://github.com/cli/cli/pull/42/files#diff-abc")).toBe("/cli/cli/pull/42/files#diff-abc");
    expect(githubAppPath("https://github.com/octocat")).toBe("/octocat");
  });

  it("rejects other pages and relative links", () => {
    for (const url of ["https://github.com/cli/cli/blob/main/README.md", "https://github.com/orgs/cli/teams/core", "https://example.com/cli/cli/issues/42", "cli/cli", "/cli/cli/issues/1"]) {
      expect(githubAppPath(url)).toBeNull();
    }
  });
});

describe("resolveOnGitHub", () => {
  const page = "/cli/cli/issues/12";

  it("resolves relative links against the page's github.com URL", () => {
    expect(resolveOnGitHub("/cli/cli/issues/7", page)).toBe("https://github.com/cli/cli/issues/7");
    expect(resolveOnGitHub("rel/x", page)).toBe("https://github.com/cli/cli/issues/rel/x");
    expect(resolveOnGitHub("../../../x", page)).toBe("https://github.com/x");
    expect(resolveOnGitHub("//example.com/x", page)).toBe("https://example.com/x");
  });

  it("keeps absolute, fragment, and invalid links as written", () => {
    for (const href of ["https://example.com/a?b#c", "mailto:help@example.com", "#user-content-setup", "#gh-dark-mode-only", "http://%5Bbad", "https://exa%20mple.com/"]) {
      expect(resolveOnGitHub(href, page)).toBe(href);
    }
  });
});

describe("isWebUrl", () => {
  it("accepts http and https URLs", () => {
    for (const url of ["https://example.com/support", "http://forum.example.org", "HTTPS://example.com"]) expect(isWebUrl(url)).toBe(true);
  });

  it("rejects other schemes and relative links", () => {
    for (const url of ["javascript:alert(1)", " JavaScript:alert(1)", "data:text/html,<b>x</b>", "/support", "mailto:help@example.com"]) {
      expect(isWebUrl(url)).toBe(false);
    }
  });
});

describe("comparePath", () => {
  it("encodes branch names that hold URL syntax, keeping their slashes and fork prefix", () => {
    const path = comparePath("acme", "app", "main", "fix/#12?a=100%");
    expect(path).toBe("/acme/app/compare/main...fix/%2312%3Fa%3D100%25");
    expect(matchRoutes([{ path: ":owner/:repo/compare/*" }], path)?.[0].params["*"]).toBe("main...fix/#12?a=100%");
    expect(comparePath("acme", "app", "main", "fork:fix/#12")).toBe("/acme/app/compare/main...fork:fix/%2312");
    expect(comparePath("acme", "app")).toBe("/acme/app/compare");
  });
});

describe("isValidName", () => {
  it("accepts GitHub owner and repo names", () => {
    for (const name of ["cli", "vercel", "next.js", "my_repo-2", ".github"]) expect(isValidName(name)).toBe(true);
  });

  it("rejects other names", () => {
    for (const name of ["", ".", "..", "a%2Fb", "a#b", "a?b", "a b", "a/b"]) expect(isValidName(name)).toBe(false);
  });
});

describe("an app served under a base path", () => {
  beforeEach(() => {
    vi.stubEnv("BASE_URL", "/projects/gitgud/");
    updateSettings({ repoTab: "all" });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("converts between in-app and browser paths", () => {
    expect(toBrowserPath("/cli/cli/pull/1")).toBe("/projects/gitgud/cli/cli/pull/1");
    expect(fromBrowserPath("/projects/gitgud/cli/cli/pull/1")).toBe("/cli/cli/pull/1");
    expect(fromBrowserPath("/projects/gitgud")).toBe("/");
  });

  it("opens links to its own pages", () => {
    expect(toAppPath("/projects/gitgud/cli/cli/pull/1")).toBe("/cli/cli/pull/1");
    expect(toAppPath("http://localhost/projects/gitgud/cli/cli/issues?q=is%3Aopen")).toBe("/cli/cli/issues?q=is%3Aopen");
    expect(toAppPath("/cli/cli/issues/2")).toBe("/cli/cli/issues/2");
  });

  it("keeps github.com paths whole", () => {
    expect(toAppPath("https://github.com/projects/gitgud/issues")).toBe("/projects/gitgud/issues");
  });
});
