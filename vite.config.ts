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

/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim().split("\n");
const [sha, date] = git("log", "-1", "--format=%H%n%cI");
const { version } = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
const release = git("tag", "--points-at", "HEAD").includes(`v${version}`);

export default defineConfig({
  plugins: [react()],
  define: { __GITGUD_BUILD__: JSON.stringify({ version, release, sha, date }) },
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  worker: { format: "es" },
  build: { target: "es2022", sourcemap: true },
  test: { environment: "node", include: ["src/**/*.test.{ts,tsx}", "server/**/*.test.mjs"] },
});
