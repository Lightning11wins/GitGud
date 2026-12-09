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

// Validates the PR board's GraphQL queries against the live schema using the gh CLI token, and prints their cost and time.
// Usage: node scripts/check-board-queries.mjs [owner/repo]
import { execFileSync } from "node:child_process";
import { createServer } from "vite";
import { sandbox } from "./sandbox.mjs";

const slug = process.argv[2] ?? `${sandbox().owner}/${sandbox().name}`;
const q = `repo:${slug} is:pr is:open sort:updated-desc`;
const server = await createServer({ server: { middlewareMode: true }, logLevel: "error" });
const { BOARD_QUERY, BOARD_STAMP_QUERY, THREAD_FACT_FIELDS, TEAM_MEMBERS_QUERY } = await server.ssrLoadModule("/src/features/board/data.ts");
const { gqlDocument, gqlQuery } = await server.ssrLoadModule("/src/api/operation.ts");
await server.close();

function run(name, op, variables) {
  const start = Date.now();
  let out;
  try {
    out = execFileSync("gh", ["api", "graphql", "--input", "-"], { encoding: "utf8", input: JSON.stringify({ query: gqlDocument(op), variables }) });
  } catch (e) {
    out = e.stdout;
  }
  const data = JSON.parse(out);
  console.log(name, data.errors ? JSON.stringify(data.errors, null, 1) : "OK", `cost ${data.data?.gitgudCost?.cost}`, `${Date.now() - start}ms`, out.length, "bytes");
  return data.data;
}

const list = run("board", BOARD_QUERY, { q, first: 100 });
run("stamp", BOARD_STAMP_QUERY, { q });
const withThreads = (list?.search.nodes ?? []).filter((n) => n.reviewThreads?.totalCount).slice(0, 25);
if (withThreads.length) {
  const parts = withThreads.map((p, i) => `p${i}: node(id: $id${i}) { ... on PullRequest { reviewThreads(first: ${Math.min(100, p.reviewThreads.totalCount)}) { pageInfo { hasNextPage } nodes { ${THREAD_FACT_FIELDS} } } } }`);
  const op = gqlQuery("BoardThreads", withThreads.map((_, i) => `$id${i}: ID!`).join(", "), parts.join("\n"));
  run(`threads (${withThreads.length} PRs)`, op, Object.fromEntries(withThreads.map((p, i) => [`id${i}`, p.id])));
}
const teams = (list?.search.nodes ?? []).flatMap((n) => n.reviewRequests.nodes.map((r) => r.requestedReviewer).filter((r) => r?.__typename === "Team"));
run("teams", TEAM_MEMBERS_QUERY, { ids: teams.map((t) => t.id) });
