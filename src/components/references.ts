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

import { gqlPartial } from "@/api/client";
import { gqlQuery } from "@/api/operation";
import { ISSUE_HEADER_FIELDS, PULL_HEADER_FIELDS, SUBJECT_HEADER_FIELDS, type SubjectHeader } from "@/api/types";

export interface IssueRef {
  owner: string;
  repo: string;
  number: number;
}

/** The issue or PR a reference shows. `api/subjects.ts` keeps it in sync with other cached copies. */
export type Reference = SubjectHeader;

/** Largest number GraphQL's `Int` holds; a larger one fails the whole batched request. */
const MAX_INT = 2 ** 31 - 1;

/** The issue or PR an in-app path points to, or null for any other link. */
export function parseReference(href: string): IssueRef | null {
  const m = /^\/([\w.-]+)\/([\w.-]+)\/(?:issues|pull)\/(\d+)$/.exec(href);
  const number = Number(m?.[3]);
  return m && number >= 1 && number <= MAX_INT ? { owner: m[1], repo: m[2], number } : null;
}

/** Most references fetched in one request. */
const BATCH_SIZE = 50;

/** Most reference requests in flight at once, so a long list can't trip GitHub's secondary rate limit. */
const MAX_REQUESTS = 2;
let requests = 0;

type Waiter = { ref: IssueRef; resolve: (r: Reference | null) => void; reject: (e: unknown) => void };
const queue: Waiter[] = [];

/**
 * Loads an issue or PR's header, or null when it can't be seen. Calls made in the same
 * task share one request.
 */
export function fetchReference(ref: IssueRef): Promise<Reference | null> {
  return new Promise((resolve, reject) => {
    queue.push({ ref, resolve, reject });
    if (queue.length === 1) setTimeout(flush);
  });
}

function flush() {
  while (requests < MAX_REQUESTS && queue.length) void fetchQueued();
}

/** Fetches queued references a batch at a time until none are left. */
async function fetchQueued() {
  requests++;
  while (queue.length) await fetchBatch(queue.splice(0, BATCH_SIZE));
  requests--;
}

/** Settles every waiter; never rejects. */
async function fetchBatch(waiters: Waiter[]) {
  const params = waiters.map((_, i) => `$o${i}: String!, $r${i}: String!, $n${i}: Int!`).join(", ");
  const parts = waiters.map(
    (_, i) => `i${i}: repository(owner: $o${i}, name: $r${i}) { issueOrPullRequest(number: $n${i}) {
      ... on Issue { ${SUBJECT_HEADER_FIELDS} ${ISSUE_HEADER_FIELDS} }
      ... on PullRequest { ${SUBJECT_HEADER_FIELDS} ${PULL_HEADER_FIELDS} }
    } }`,
  );
  const vars = Object.fromEntries(waiters.flatMap(({ ref }, i) => [[`o${i}`, ref.owner], [`r${i}`, ref.repo], [`n${i}`, ref.number]]));
  try {
    const { data } = await gqlPartial<Record<string, { issueOrPullRequest: Reference | null } | null>>(
      gqlQuery("References", params, parts.join("\n")),
      vars,
    );
    waiters.forEach(({ resolve }, i) => {
      resolve(data[`i${i}`]?.issueOrPullRequest ?? null);
    });
  } catch (e) {
    for (const { reject } of waiters) reject(e);
  }
}
