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

export function Avatar({ src, size = 20, login }: { src?: string | null; size?: number; login?: string }) {
  // Without a source, an img shows a broken-image icon and its alt text.
  if (!src) return <span className="avatar" style={{ display: "inline-block", width: size, height: size }} aria-hidden="true" />;
  const url = withSize(src, size * 2);
  return <img className="avatar" src={url} width={size} height={size} alt={login ? `@${login}` : ""} loading="lazy" decoding="async" />;
}

function withSize(src: string, px: number): string {
  if (!src.includes("avatars.githubusercontent.com")) return src;
  try {
    const u = new URL(src);
    u.searchParams.set("s", String(px));
    return u.toString();
  } catch {
    return src;
  }
}
