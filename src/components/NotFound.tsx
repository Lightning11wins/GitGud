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

import { useLocation } from "react-router";
import { toGitHubUrl } from "@/lib/githubUrl";
import { useTitle } from "@/lib/useTitle";

/** `title` says what's missing; without it, the page is a route GitGud doesn't have. */
export function NotFound({ title = "GitGud doesn't handle this page" }: { title?: string }) {
  const { pathname, search } = useLocation();
  useTitle("Page not found");
  return (
    <div className="blankslate">
      <h2>{title}</h2>
      <p>
        <a href={toGitHubUrl(pathname + search)} target="_blank" rel="noopener noreferrer">
          Open it on GitHub
        </a>
      </p>
    </div>
  );
}
