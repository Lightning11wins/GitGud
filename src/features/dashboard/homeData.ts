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

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { gql, gqlAll, gqlPartial, type PageInfo } from "@/api/client";
import { gqlQuery } from "@/api/operation";
import { keys } from "@/api/keys";
import { buildSearch } from "../repo/searchList";

/** A user or organization whose repositories the home page lists. */
export interface HomeOwner {
  login: string;
  name: string | null;
  avatarUrl: string;
  isOrg: boolean;
  /** Repositories it owns that the viewer can see. */
  total: number;
}

const OWNERS_QUERY = gqlQuery("HomeOwners", "$after: String", `
  viewer {
    login name avatarUrl(size: 40)
    repositories(first: 0, ownerAffiliations: [OWNER]) { totalCount }
    organizations(first: 100, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes { login name avatarUrl(size: 40) repositories(first: 0, ownerAffiliations: [OWNER]) { totalCount } }
    }
  }
`);

type Counted = { login: string; name: string | null; avatarUrl: string; repositories: { totalCount: number } };
type OwnersResponse = { viewer: Counted & { organizations: { pageInfo: PageInfo; nodes: (Counted | null)[] } } };

/** The viewer, then their organizations by login. */
async function fetchOwners(): Promise<HomeOwner[]> {
  let viewer: Counted | undefined;
  const orgs = await gqlAll(async (after) => {
    const { organizations, ...v } = (await gql<OwnersResponse>(OWNERS_QUERY, { after })).viewer;
    viewer = v;
    return organizations;
  });
  const owner = (o: Counted, isOrg: boolean): HomeOwner => ({ login: o.login, name: o.name, avatarUrl: o.avatarUrl, isOrg, total: o.repositories.totalCount });
  const sorted = orgs.filter((o): o is Counted => !!o).sort((a, b) => a.login.localeCompare(b.login, undefined, { sensitivity: "base" }));
  return [owner(viewer!, false), ...sorted.map((o) => owner(o, true))];
}

export function useHomeOwners() {
  return useQuery({ queryKey: keys.dashboard("owners"), queryFn: fetchOwners });
}

/** The viewer's work queues, each a search the dashboard lists. */
export const QUEUES = [
  { label: "reviews requested", q: "is:open is:pr review-requested:@me archived:false" },
  { label: "open pull requests by you", q: "is:open is:pr author:@me" },
  { label: "assigned to you", q: "is:open assignee:@me" },
  { label: "mentions", q: "is:open mentions:@me" },
];
const SCOPE = { defaultSort: "updated-desc" };

const WORK_QUERY = gqlQuery("HomeWork", QUEUES.map((_, i) => `$q${i}: String!`).join(", "), `
  reviews: search(type: ISSUE_ADVANCED, query: $q0, first: 100) {
    issueCount
    nodes { ... on PullRequest { repository { nameWithOwner } } }
  }
  ${QUEUES.slice(1).map((_, i) => `c${i + 1}: search(type: ISSUE_ADVANCED, query: $q${i + 1}, first: 0) { issueCount }`).join("\n  ")}
`);

type WorkResponse = {
  reviews: { issueCount: number; nodes: ({ repository?: { nameWithOwner: string } } | null)[] };
} & Record<string, { issueCount: number }>;

export interface HomeWork {
  /** Result counts, in `QUEUES` order. */
  counts: number[];
  /** Open pull requests awaiting the viewer's review, by `owner/name`, from the newest 100. */
  reviews: Record<string, number>;
}

async function fetchWork(): Promise<HomeWork> {
  const vars = Object.fromEntries(QUEUES.map((f, i) => [`q${i}`, buildSearch(f.q, SCOPE)]));
  const data = await gql<WorkResponse>(WORK_QUERY, vars);
  const reviews: Record<string, number> = {};
  for (const n of data.reviews.nodes) {
    const repo = n?.repository?.nameWithOwner;
    if (repo) reviews[repo] = (reviews[repo] ?? 0) + 1;
  }
  return { counts: [data.reviews.issueCount, ...QUEUES.slice(1).map((_, i) => data[`c${i + 1}`].issueCount)], reviews };
}

export function useHomeWork() {
  return useQuery({ queryKey: keys.dashboard("work"), queryFn: fetchWork });
}

/** Open pull request counts of `repos` (`owner/name`). Repos that fail to load, like deleted ones, are left out. */
async function fetchPinStats(repos: string[]): Promise<Record<string, number>> {
  if (!repos.length) return {};
  const params = repos.map((_, i) => `$o${i}: String!, $n${i}: String!`).join(", ");
  const parts = repos.map((_, i) => `p${i}: repository(owner: $o${i}, name: $n${i}) { pullRequests(states: OPEN) { totalCount } }`);
  const vars = Object.fromEntries(repos.flatMap((r, i) => {
    const [o, n] = r.split("/");
    return [[`o${i}`, o], [`n${i}`, n]];
  }));
  const { data } = await gqlPartial<Record<string, { pullRequests: { totalCount: number } } | null>>(gqlQuery("HomePins", params, parts.join("\n")), vars);
  return Object.fromEntries(repos.flatMap((r, i) => {
    const p = data[`p${i}`];
    return p ? [[r, p.pullRequests.totalCount]] : [];
  }));
}

/** Open pull request counts of the pinned repos. */
export function usePinStats(repos: string[]) {
  const sorted = [...repos].sort();
  return useQuery({ queryKey: keys.dashboard(`pins:${sorted.join(",")}`), queryFn: () => fetchPinStats(sorted), placeholderData: keepPreviousData });
}
