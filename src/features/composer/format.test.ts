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
import { pasteLink, prefixLines } from "./format";

describe("pasteLink", () => {
  const value = "See the docs for details.";
  const start = value.indexOf("the docs");
  const end = start + "the docs".length;

  it("links the selected text to a pasted URL", () => {
    const edit = pasteLink(value, start, end, "https://docs.github.com/en/rest\n")!;
    const result = value.slice(0, edit.start) + edit.text + value.slice(edit.end);
    expect(result).toBe("See [the docs](https://docs.github.com/en/rest) for details.");
    expect(edit.selStart).toBe(edit.selEnd);
    expect(edit.selEnd).toBe(start + edit.text.length);
  });

  it("leaves plain pastes alone", () => {
    expect(pasteLink(value, start, start, "https://github.com")).toBeNull();
    expect(pasteLink(value, start, end, "the manual")).toBeNull();
    expect(pasteLink(value, start, end, "see https://github.com")).toBeNull();
  });

  it("lets a URL pasted over a URL replace it", () => {
    const v = "Go to https://example.com now";
    const s = v.indexOf("https");
    expect(pasteLink(v, s, s + "https://example.com".length, "https://github.com")).toBeNull();
  });
});

describe("prefixLines", () => {
  it("quotes the empty first line of text that starts with a newline", () => {
    const value = "\nSecond paragraph";
    const edit = prefixLines(value, 0, 0, () => "> ", /^> ?/);
    expect(value.slice(0, edit.start) + edit.text + value.slice(edit.end)).toBe("> \nSecond paragraph");
  });
});
