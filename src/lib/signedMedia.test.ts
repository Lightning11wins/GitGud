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
import { attachmentUrl, isSignedMedia, signedExpiry } from "./signedMedia";

const jwt = (payload: object) => `eyJ0eXAiOiJKV1QifQ.${btoa(JSON.stringify(payload)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_")}.sig`;
const signed = (payload: object) =>
  `https://private-user-images.githubusercontent.com/42805582/696698705-ce5dda1d-4fce-4d92-8256-ab729dd8d60a.png?jwt=${jwt(payload)}`;

describe("signedMedia", () => {
  it("reads the expiry from the JWT", () => {
    expect(signedExpiry(signed({ exp: 1794003201, path: "/x?y=1" }))).toBe(1794003201000);
  });

  it("returns 0 for other URLs and bad tokens", () => {
    expect(signedExpiry("https://user-images.githubusercontent.com/1/abc.png")).toBe(0);
    expect(signedExpiry("https://private-user-images.githubusercontent.com/1/2-ce5dda1d-4fce-4d92-8256-ab729dd8d60a.png?jwt=bad")).toBe(0);
  });

  it("maps a signed URL to its permanent attachment URL", () => {
    expect(isSignedMedia(signed({ exp: 1 }))).toBe(true);
    expect(attachmentUrl(signed({ exp: 1 }))).toBe("https://github.com/user-attachments/assets/ce5dda1d-4fce-4d92-8256-ab729dd8d60a");
    expect(attachmentUrl("https://example.com/a.png")).toBeUndefined();
  });
});
