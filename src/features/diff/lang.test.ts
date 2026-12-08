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
import { languageFor } from "./lang";

describe("languageFor", () => {
  it("names a language by file name or extension", () => {
    expect(languageFor("src/app.ts")).toBe("typescript");
    expect(languageFor("Dockerfile")).toBe("docker");
    expect(languageFor("docs/notes.txt")).toBe("txt");
  });

  it("treats names of object properties as plain file names", () => {
    expect(languageFor("lib/constructor")).toBe(null);
    expect(languageFor("__proto__")).toBe(null);
    expect(languageFor("src/model.constructor")).toBe("constructor");
  });
});
