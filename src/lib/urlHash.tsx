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

import { createContext, useContext, type ReactNode } from "react";
import { useLocation } from "react-router";

const UrlHash = createContext<string | null>(null);

/** Provides the URL's hash to `useUrlHash`. Render it once inside the router. */
export function UrlHashProvider({ children }: { children: ReactNode }) {
  return <UrlHash.Provider value={useLocation().hash}>{children}</UrlHash.Provider>;
}

/** The URL's hash, like `#r123`. Unlike `useLocation`, re-renders only when the hash changes. */
export function useUrlHash(): string {
  const hash = useContext(UrlHash);
  if (hash === null) throw new Error("Failed to read the URL hash: no UrlHashProvider above this component");
  return hash;
}
