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

import { CheckIcon, SearchIcon } from "@primer/octicons-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Popover } from "./Popover";
import { Spinner } from "./Spinner";
import "./select-menu.css";

export interface SelectMenuProps<T> {
  anchor: HTMLElement;
  title: string;
  /** Undefined while loading or after `error`. */
  items: T[] | undefined;
  /** Shown in place of the items when they failed to load, like "Failed to load labels". */
  error?: string;
  getKey: (item: T) => string;
  getText: (item: T) => string;
  renderItem: (item: T) => ReactNode;
  /** Keys selected now. While the menu is open, updates to this keep the user's changes on top. */
  initial: string[];
  multiple?: boolean;
  /** Called on close with `initial` plus the user's changes, if they differ from `initial`. Single-select applies on click. */
  onApply: (keys: string[]) => void;
  onClose: () => void;
  /** For server-side filtering; called with the filter text as it changes. */
  onFilterChange?: (text: string) => void;
  footer?: ReactNode;
  /** Show the filter input. Defaults to true. */
  filterable?: boolean;
  /** Shown when there are no items to match. */
  emptyText?: string;
  /** Filter input placeholder. Defaults to "Filter". */
  placeholder?: string;
}

/** GitHub-style filterable picker used for labels, assignees, reviewers, milestones, etc. */
export function SelectMenu<T>(props: SelectMenuProps<T>) {
  const { anchor, title, items, error, getKey, getText, renderItem, initial, multiple, onApply, onClose, onFilterChange, footer, filterable = true, emptyText = "No matches", placeholder = "Filter" } = props;
  const [filter, setFilter] = useState("");
  // The user's changes: each toggled key's chosen state, kept on top of `initial` as it updates.
  const [changes, setChanges] = useState<ReadonlyMap<string, boolean>>(new Map());
  const isSelected = (key: string) => changes.get(key) ?? initial.includes(key);
  // Nothing is highlighted until the user types or moves, like GitHub; then Enter picks the highlighted row.
  const [active, setActive] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => (inputRef.current ?? listRef.current)?.focus(), []);
  useEffect(() => onFilterChange?.(filter), [filter, onFilterChange]);

  const shown = useMemo(() => {
    if (!items) return [];
    const f = filter.trim().toLowerCase();
    const list = f ? items.filter((i) => getText(i).toLowerCase().includes(f)) : items;
    // Selected items first, like GitHub.
    return [...list.filter((i) => initial.includes(getKey(i))), ...list.filter((i) => !initial.includes(getKey(i)))];
  }, [items, filter, getText, getKey, initial]);

  const close = () => {
    const keys = [...new Set([...initial, ...changes.keys()])].filter(isSelected);
    const changed = keys.length !== initial.length || keys.some((k) => !initial.includes(k));
    if (multiple && changed) onApply(keys);
    onClose();
  };

  // Clicking the anchor again closes the menu, applying changes.
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      e.stopPropagation();
      closeRef.current();
    };
    anchor.addEventListener("click", onClick, true);
    return () => anchor.removeEventListener("click", onClick, true);
  }, [anchor]);

  const toggle = (item: T) => {
    const key = getKey(item);
    if (!multiple) {
      if (!initial.includes(key) || initial.length !== 1) onApply([key]);
      else onApply([]);
      onClose();
      return;
    }
    setChanges((prev) => new Map(prev).set(key, !(prev.get(key) ?? initial.includes(key))));
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, shown.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (shown[active]) toggle(shown[active]);
    }
  };

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  return (
    <Popover anchor={anchor} onClose={close} width={300}>
      <div className="select-menu-head">
        <div className="select-menu-title">{title}</div>
        {filterable && (
          <div className="select-menu-filter">
            <SearchIcon />
            <input
              ref={inputRef}
              className="input"
              placeholder={placeholder}
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                setActive(0);
              }}
              onKeyDown={onKeyDown}
            />
          </div>
        )}
      </div>
      <div
        className="select-menu-list"
        ref={listRef}
        role="listbox"
        aria-label={title}
        aria-multiselectable={multiple}
        tabIndex={filterable ? undefined : -1}
        onKeyDown={filterable ? undefined : onKeyDown}
      >
        {!items && error && <div className="blankslate" role="alert">{error}</div>}
        {!items && !error && (
          <div className="blankslate">
            <Spinner label="Loading options" />
          </div>
        )}
        {items && shown.length === 0 && <div className="blankslate">{emptyText}</div>}
        {shown.map((item, i) => {
          const key = getKey(item);
          return (
            <button
              key={key}
              className="select-menu-item"
              data-index={i}
              data-active={i === active}
              role="option"
              aria-selected={isSelected(key)}
              onMouseEnter={() => setActive(i)}
              onClick={() => toggle(item)}
            >
              {multiple ? (
                <span className="select-menu-checkbox" data-checked={isSelected(key)}>
                  {isSelected(key) && <CheckIcon size={12} />}
                </span>
              ) : (
                <span className="check">{isSelected(key) && <CheckIcon />}</span>
              )}
              {renderItem(item)}
            </button>
          );
        })}
      </div>
      {footer}
    </Popover>
  );
}
