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

import { createStore } from "./store";

/** The list a repo opens to: the All tab, or the path segment of the Issues or Pull requests tab. */
export type RepoTab = "all" | "issues" | "pulls";

export interface Settings {
  /** Show the API usage meter in the header even when no limit is running low. */
  showApiMeter: boolean;
  /** Send one request to each hourly rate limit as its window resets, so a new window starts right away. */
  warmUpRateLimits: boolean;
  /** Load pages the user is likely to open next, like hovered links, in the background. */
  prefetch: boolean;
  repoTab: RepoTab;
  /** Columns a tab character spans in code, unless the page or repo sets its own. */
  tabSize: number;
  /** On the PR board, show PRs that need the user's review under "Needs your review" even while someone else reviews them. */
  boardShowReviewed: boolean;
  /** PR board card order within each column, by how long each PR has waited. */
  boardSort: "longest" | "shortest";
  /** Ids of the PR board columns the user collapsed. */
  boardCollapsed: string[];
  /** Names of checks that fail only while a PR has unmerged dependencies, which their titles list. */
  boardDependencyChecks: string[];
  /** Debug: show a "View as" picker on the PR board. */
  debugViewAs: boolean;
}

const KEY = "gitgud-settings";
const DEFAULTS: Settings = { showApiMeter: true, warmUpRateLimits: true, prefetch: true, repoTab: "all", tabSize: 4, boardShowReviewed: false, boardSort: "longest", boardCollapsed: [], boardDependencyChecks: ["dpulls"], debugViewAs: false };

function read(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return { ...DEFAULTS, ...(saved && typeof saved === "object" ? saved : {}) };
  } catch {
    return DEFAULTS;
  }
}

export const settings = createStore<Settings>(read());

export function updateSettings(patch: Partial<Settings>) {
  const next = { ...settings.get(), ...patch };
  settings.set(next);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Storage blocked; the choice lasts for this session.
  }
}
