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

// Runs the conversation/issue/sidebar GraphQL documents against the live schema with the gh CLI token.
// Usage: node scripts/check-conversation-queries.ts
import { execFileSync } from "node:child_process";
import { gqlDocument, type Operation } from "../src/api/operation.ts";
import * as q from "../src/features/conversation/queries.ts";
import { sandbox } from "./sandbox.mjs";

const SB = sandbox();

function run(name: string, op: Operation, vars: Record<string, unknown>) {
  let out: string;
  try {
    out = execFileSync("gh", ["api", "graphql", "--input", "-"], { encoding: "utf8", input: JSON.stringify({ query: gqlDocument(op), variables: vars }), stdio: ["pipe", "pipe", "pipe"] });
  } catch (e) {
    out = (e as { stdout?: string }).stdout ?? String(e);
  }
  const data = JSON.parse(out);
  if (data.errors) console.log(`FAIL ${name}:`, JSON.stringify(data.errors, null, 2));
  else console.log(`OK ${name}:`, JSON.stringify(data.data).slice(0, 300));
  return data.data;
}

const issue = run("issue timeline", q.ISSUE_TIMELINE_QUERY, { owner: SB.owner, repo: SB.name, number: 1, types: q.ISSUE_ITEM_TYPES, withTotal: true });
run("pull timeline", q.PULL_TIMELINE_QUERY, { owner: "microsoft", repo: "vscode", number: 288294, types: q.PULL_ITEM_TYPES, withTotal: true, skip: 50 });
run("stamp", q.SUBJECT_STAMP_QUERY, { owner: SB.owner, repo: SB.name, number: 1 });
const ids = (issue?.repository?.issue?.timelineItems?.nodes ?? [])
  .filter((n: { __typename: string; id?: string }) => n.__typename === "IssueComment" && n.id)
  .map((n: { id: string }) => n.id);
if (ids.length) run("timeline reactions", q.TIMELINE_REACTIONS_QUERY, { ids });
