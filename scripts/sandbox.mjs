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

// The sandbox repo that write tests use: GITGUD_SANDBOX (owner/name) from the environment or the repo's .env.
import { existsSync } from "node:fs";

const envFile = new URL("../.env", import.meta.url);
if (!process.env.GITGUD_SANDBOX && existsSync(envFile)) process.loadEnvFile(envFile);

/** Returns the sandbox repo, or exits when GITGUD_SANDBOX isn't set. */
export function sandbox() {
  const repo = process.env.GITGUD_SANDBOX ?? "";
  const [owner, name, extra] = repo.split("/");
  if (!owner || !name || extra !== undefined) {
    console.error(`Failed to find the sandbox repo: GITGUD_SANDBOX must be owner/name (got "${repo}"). See docs/DEVELOPMENT.md.`);
    process.exit(1);
  }
  return { repo, owner, name };
}
