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

import { memo } from "react";
import "./title-text.css";

/** An issue or PR title split at its `backtick` spans: odd indexes are code. An unpaired backtick stays literal. */
export function titleParts(text: string): string[] {
  const parts = text.split("`");
  if (parts.length < 3) return [text];
  return parts.length % 2 === 1 ? parts : [...parts.slice(0, -2), `${parts[parts.length - 2]}\`${parts[parts.length - 1]}`];
}

/** An issue or pull request title with `backtick` spans shown as code, like GitHub. */
export const TitleText = memo(function TitleText({ text }: { text: string }) {
  const parts = titleParts(text);
  if (parts.length === 1) return <>{text}</>;
  return (
    <>
      {parts.map((p, i) =>
        i % 2 ? (
          <code key={i} className="title-code">
            {p}
          </code>
        ) : (
          p
        ),
      )}
    </>
  );
});
