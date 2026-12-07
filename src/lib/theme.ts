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

import { useSyncExternalStore } from "react";
import { createStore } from "./store";

export type ThemePref = "system" | "light" | "dark";

const KEY = "gitgud-theme";

function read(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

export const themePref = createStore<ThemePref>(read());

function apply(pref: ThemePref) {
  if (pref === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = pref;
}

apply(themePref.get());

export function setTheme(pref: ThemePref) {
  themePref.set(pref);
  apply(pref);
  try {
    localStorage.setItem(KEY, pref);
  } catch {
    // Storage blocked; the choice lasts for this session.
  }
}

/** Whether dark colors are showing right now. */
export function isDark(): boolean {
  const pref = themePref.get();
  if (pref !== "system") return pref === "dark";
  return matchMedia("(prefers-color-scheme: dark)").matches;
}

function subscribeDark(listener: () => void): () => void {
  const query = matchMedia("(prefers-color-scheme: dark)");
  const off = themePref.subscribe(listener);
  query.addEventListener("change", listener);
  return () => {
    off();
    query.removeEventListener("change", listener);
  };
}

/** Whether dark colors are showing, updating when the theme or system setting changes. */
export function useDark(): boolean {
  return useSyncExternalStore(subscribeDark, isDark);
}
