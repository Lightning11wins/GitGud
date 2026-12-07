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

/** Uploaded attachment links, signed with a short-lived JWT in the `jwt` parameter. */
const SIGNED = /^https:\/\/private-user-images\.githubusercontent\.com\/\d+\/\d+-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.\w+\?/;

export function isSignedMedia(url: string): boolean {
  return SIGNED.test(url);
}

/** When a signed attachment URL expires, in ms since the epoch; 0 for other or unreadable URLs. */
export function signedExpiry(url: string): number {
  if (!isSignedMedia(url)) return 0;
  try {
    const payload = new URL(url).searchParams.get("jwt")?.split(".")[1];
    if (!payload) return 0;
    const exp = (JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/"))) as { exp?: unknown }).exp;
    return typeof exp === "number" ? exp * 1000 : 0;
  } catch {
    return 0;
  }
}

/** The attachment's permanent github.com URL, which signs a fresh link for a signed-in visitor. */
export function attachmentUrl(url: string): string | undefined {
  const uuid = SIGNED.exec(url)?.[1];
  return uuid && `https://github.com/user-attachments/assets/${uuid}`;
}
