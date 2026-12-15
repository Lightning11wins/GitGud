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

import { useMemo, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import { useQueries } from "@tanstack/react-query";
import { RepoIcon, TriangleDownIcon, XIcon } from "@primer/octicons-react";
import { SelectMenu } from "@/components/SelectMenu";
import { Spinner } from "@/components/Spinner";
import { useHomeOwners } from "@/features/dashboard/homeData";
import { homePrefs } from "@/features/dashboard/homePrefs";
import { ownerQueryOptions } from "@/features/owner/ownerData";
import { isValidName } from "@/lib/githubUrl";
import { useStore } from "@/lib/store";
import { tooltip } from "@/lib/tooltip";
import { useTitle } from "@/lib/useTitle";
import { Board } from "./Board";

/** Repositories the menu lists for its filter text, beyond the shown and pinned ones. */
const MAX_MATCHES = 50;

const isRepoName = (s: string) => {
  const parts = s.split("/");
  return parts.length === 2 && parts.every(isValidName);
};

/** `names` without later repeats, ignoring case. */
function unique(names: string[]): string[] {
  const seen = new Set<string>();
  return names.filter((n) => {
    const key = n.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The repos an address asks for: its `repo` params, or `pins` when it has none. Names that aren't `owner/name` are `invalid`. */
function boardRepos(params: URLSearchParams, pins: string[]): { repos: string[]; invalid: string[] } {
  if (!params.has("repo")) return { repos: pins, invalid: [] };
  const asked = params.getAll("repo").filter(Boolean);
  return { repos: unique(asked.filter(isRepoName)), invalid: asked.filter((r) => !isRepoName(r)) };
}

/** The pull request board for the repos in the address, or the pinned ones. */
export function BoardPage() {
  useTitle("Pull request board");
  const [params, setParams] = useSearchParams();
  const slots = useStore(homePrefs).slots;
  const pins = useMemo(() => slots.filter((s): s is string => !!s), [slots]);
  const { repos, invalid } = useMemo(() => boardRepos(params, pins), [params, pins]);
  const q = params.get("q") ?? "";
  const update = (change: (params: URLSearchParams) => void) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      change(next);
      return next;
    });
  /** Shows `list`, or the pinned repos for null. */
  const setRepos = (list: string[] | null) =>
    update((next) => {
      next.delete("repo");
      if (list && !list.length) next.set("repo", "");
      for (const r of list ?? []) next.append("repo", r);
    });

  return (
    <div className="board-page">
      <h1 className="sr-only">Pull request board</h1>
      {invalid.length > 0 && (
        <div className="flash error" role="alert">
          Failed to show {invalid.map((r) => `"${r}"`).join(", ")}: repositories are named like owner/name
        </div>
      )}
      <Board
        repos={repos}
        q={q}
        filters={
          <>
            <RepoMenu repos={repos} pins={pins} onChange={setRepos} />
            {q && (
              <span className="board-search">
                <span className="muted">Filtered by:</span>
                <code className="truncate" title={q}>
                  {q}
                </code>
                <button className="btn sm icon invisible" onClick={() => update((next) => next.delete("q"))} {...tooltip("Clear search", "label")}>
                  <XIcon size={14} />
                </button>
              </span>
            )}
          </>
        }
      />
    </div>
  );
}

interface RepoMenuProps {
  repos: string[];
  pins: string[];
  /** Called with the repos to show, or null for the pinned ones. */
  onChange: (repos: string[] | null) => void;
}

/** The Repositories button, which opens a menu to pick the repos the board shows. */
function RepoMenu({ repos, pins, onChange }: RepoMenuProps) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const label = repos.length === 1 ? repos[0] : repos.length ? repos.length.toLocaleString() : "none";
  return (
    <>
      <button className="btn sm" aria-expanded={!!anchor} onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}>
        <RepoIcon size={16} />
        Repositories: {label}
        <TriangleDownIcon size={16} />
      </button>
      {anchor && <RepoPicker anchor={anchor} repos={repos} pins={pins} onChange={onChange} onClose={() => setAnchor(null)} />}
    </>
  );
}

/**
 * Lists the shown repos, the pins, and, for filter text, matching repos of the viewer and their
 * organizations, or the text itself when it's an `owner/name`. Mounted only while open, so those load on first use.
 */
function RepoPicker({ anchor, repos, pins, onChange, onClose }: RepoMenuProps & { anchor: HTMLElement; onClose: () => void }) {
  const [filter, setFilter] = useState("");
  const owners = useHomeOwners();
  const lists = useQueries({ queries: (owners.data ?? []).map((o) => ownerQueryOptions(o.login)) });
  const loading = owners.isPending || lists.some((l) => l.isPending);
  const text = filter.trim();
  const f = text.toLowerCase();
  const matches = f
    ? lists
        .flatMap(({ data }) => (data ? data.repos.map((r) => `${data.owner.login}/${r.name}`) : []))
        .filter((r) => r.toLowerCase().includes(f))
        .slice(0, MAX_MATCHES)
    : [];
  const items = unique([...repos, ...pins, ...matches, ...(isRepoName(text) ? [text] : [])]);
  // Every name listed so far, by key, since a checked repo can drop out of the list as the filter changes.
  const names = useRef(new Map<string, string>()).current;
  for (const r of items) if (!names.has(r.toLowerCase())) names.set(r.toLowerCase(), r);
  const pick = (next: string[] | null) => {
    onChange(next);
    onClose();
  };
  const footer: ReactNode = (
    <div className="board-menu-footer">
      <button className="btn sm" onClick={() => pick(null)}>
        Only pins
      </button>
      <button className="btn sm" onClick={() => pick([])}>
        Clear
      </button>
      <span className="grow" />
      <Spinner label="Loading repositories" show={loading} />
    </div>
  );
  return (
    <SelectMenu
      anchor={anchor}
      title="Show pull requests from"
      placeholder="Search repositories or type owner/name"
      items={items}
      getKey={(r) => r.toLowerCase()}
      getText={(r) => r}
      renderItem={(r) => (
        <>
          <RepoIcon className="muted" />
          <span className="truncate">{r}</span>
        </>
      )}
      initial={repos.map((r) => r.toLowerCase())}
      multiple
      onApply={(keys) => onChange(keys.map((k) => names.get(k) ?? k))}
      onClose={onClose}
      onFilterChange={setFilter}
      footer={footer}
      emptyText="No repositories match"
    />
  );
}
