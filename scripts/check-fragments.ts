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

// Validates shared GraphQL selection sets against the live schema using the gh CLI token.
import { execFileSync } from "node:child_process";
import { ISSUE_ONLY_FIELDS, PULL_HEADER_FIELDS, REVIEW_THREAD_FIELDS, SUBJECT_META_FIELDS } from "../src/api/types.ts";

const query = `query {
  repository(owner: "cli", name: "cli") {
    issue(number: 1) { ${SUBJECT_META_FIELDS} ${ISSUE_ONLY_FIELDS} }
    pullRequest(number: 10000) { ${SUBJECT_META_FIELDS} ${PULL_HEADER_FIELDS} reviewThreads(first: 2) { nodes { ${REVIEW_THREAD_FIELDS} } } }
  }
}`;
const out = execFileSync("gh", ["api", "graphql", "-f", `query=${query}`], { encoding: "utf8" });
const data = JSON.parse(out);
console.log(data.errors ? JSON.stringify(data.errors, null, 2) : "OK: " + data.data.repository.pullRequest.title);
