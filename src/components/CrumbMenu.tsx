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

import { useState, type ReactNode } from "react";
import { TriangleDownIcon } from "@primer/octicons-react";
import { tooltip } from "@/lib/tooltip";

/** Caret that forms a split pill with the crumb before it (see `.crumb-split`). `menu` renders while open. */
export function CrumbMenu({ label, menu }: { label: string; menu: (anchor: HTMLElement, close: () => void) => ReactNode }) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  return (
    <>
      <button
        type="button"
        className="crumb-menu"
        {...tooltip(label, "label")}
        aria-expanded={!!anchor}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}
      >
        <TriangleDownIcon size={16} />
      </button>
      {anchor && menu(anchor, () => setAnchor(null))}
    </>
  );
}
