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

import { describe, expect, it } from "vitest";
import { versionNote, type Build } from "./versionStatus";

const release: Build = { version: "0.1.1", release: true, sha: "d0aa8d692df53406cbcddb3066fbc60d8d130617" };
const dev: Build = { version: "0.1.1", release: false, sha: "2201af8e5f0c4a1b9d7e3c6a8b2f4d1e0c9a7b53" };

describe("versionNote", () => {
  it("shows only versions for a release build", () => {
    expect(versionNote(release, { latest: "v0.1.1", published: true }, undefined)).toBe("(latest)");
    expect(versionNote(release, { latest: "v0.1.2", published: true }, undefined)).toBe("(latest: v0.1.2)");
  });

  it("counts commits for a build between releases", () => {
    const latest = { latest: "v0.1.1", published: true };
    expect(versionNote(dev, latest, { status: "AHEAD", aheadBy: 3, behindBy: 0 })).toBe("(3 commits ahead of latest)");
    expect(versionNote(dev, { latest: "v0.1.2", published: true }, { status: "BEHIND", aheadBy: 0, behindBy: 1 })).toBe("(latest: v0.1.2, 1 commit behind)");
    expect(versionNote(dev, { latest: "v0.1.2", published: true }, { status: "DIVERGED", aheadBy: 2, behindBy: 4 })).toBe(
      "(latest: v0.1.2, 4 commits behind, 2 ahead)",
    );
    expect(versionNote(dev, latest, { status: "IDENTICAL", aheadBy: 0, behindBy: 0 })).toBe("(latest)");
  });

  it("marks a build whose commit GitHub doesn't have", () => {
    expect(versionNote(dev, { latest: "v0.1.1", published: false }, undefined)).toBe("(unpublished build)");
  });

  it("shows nothing while loading or without a release", () => {
    expect(versionNote(dev, undefined, undefined)).toBe("");
    expect(versionNote(dev, { latest: "v0.1.1", published: true }, undefined)).toBe("");
    expect(versionNote(release, { latest: null, published: true }, undefined)).toBe("");
  });
});
