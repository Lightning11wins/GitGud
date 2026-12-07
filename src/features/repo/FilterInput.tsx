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

import { useEffect, useRef, useState } from "react";
import { SearchIcon, XCircleFillIcon } from "@primer/octicons-react";
import { tooltip } from "@/lib/tooltip";

/** Search-syntax input. Applies on Enter; Escape reverts and blurs; the clear button applies an empty search. */
export function FilterInput({ value, onApply, placeholder }: { value: string; onApply: (q: string) => void; placeholder?: string }) {
  const [draft, setDraft] = useState(value);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => setDraft(value), [value]);
  return (
    <div className="lr-filter">
      <SearchIcon size={14} />
      <input
        ref={inputRef}
        className="input"
        value={draft}
        placeholder={placeholder}
        spellCheck={false}
        aria-label="Search all issues and pull requests"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") onApply(draft.trim());
          if (e.key === "Escape") {
            setDraft(value);
            e.currentTarget.blur();
          }
        }}
      />
      {draft && (
        <button
          className="btn invisible sm icon lr-filter-clear"
          {...tooltip("Clear search", "label")}
          onClick={() => {
            setDraft("");
            onApply("");
            inputRef.current?.focus();
          }}
        >
          <XCircleFillIcon size={16} />
        </button>
      )}
    </div>
  );
}
