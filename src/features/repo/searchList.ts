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

import { useCallback, useEffect, useRef, useState } from "react";
import { hashKey, useQuery, useQueryClient, type QueryClient, type QueryKey } from "@tanstack/react-query";
import { GitHubError, gql, gqlPartial, nextCursor } from "@/api/client";
import { gqlQuery } from "@/api/operation";
import { keys } from "@/api/keys";
import { ISSUE_HEADER_FIELDS, PULL_HEADER_FIELDS, SUBJECT_HEADER_FIELDS, type SubjectHeader } from "@/api/types";
import { persistedData, queryClient } from "@/api/queryClient";
import { reviewersOf, type Eye, type ReviewStamp } from "@/features/review/reviewing";
import { labelNames, narrowList, PULL_STATE_FORMS } from "./localSearch";
import { warmRows } from "./warmRows";

/** A search result row: the shared header plus what only lists show. */
export interface ListItem extends SubjectHeader {
  reviewDecision?: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null;
  author: { login: string; avatarUrl: string } | null;
  comments: { totalCount: number };
  /** Pull requests only: comments including review comments. */
  totalCommentsCount?: number;
  /** Issues only: pull requests that close the issue, open or not. */
  linkedPrs?: { totalCount: number; nodes: { state: string; isDraft: boolean }[] };
}

/** Head commit checks: the rollup state and how many of `total` passed. */
export interface CheckSummary {
  state: string;
  passed: number;
  total: number;
}

/** A check run or a commit status, as `EXTRAS_QUERY` selects them. */
type RawContext = { name: string; conclusion: string | null; databaseId: number } | { context: string; state: string; createdAt: string };

type RawRollup = { state: string; contexts: { nodes: (RawContext | null)[] } } | null;

const PASSED = new Set(["SUCCESS", "NEUTRAL", "SKIPPED"]);

/** Counts each check name once, by its newest run, as github.com does for re-runs and duplicate workflow runs. */
export function summarizeChecks(rollup: RawRollup | undefined): CheckSummary | null {
  if (!rollup) return null;
  // Check run ids and status times both grow with each new run.
  const newest = new Map<string, { order: number | string; result: string | null }>();
  for (const c of rollup.contexts.nodes) {
    if (!c) continue;
    const run = "context" in c ? { key: `status:${c.context}`, order: c.createdAt, result: c.state } : { key: `run:${c.name}`, order: c.databaseId, result: c.conclusion };
    const seen = newest.get(run.key);
    if (!seen || run.order > seen.order) newest.set(run.key, run);
  }
  let passed = 0;
  for (const { result } of newest.values()) if (result && PASSED.has(result)) passed++;
  return { state: rollup.state, passed, total: newest.size };
}

interface Page<T> {
  items: T[];
  hasNextPage: boolean;
  endCursor: string | null;
}

export interface ListData extends Page<ListItem> {
  total: number;
}

/** A pull request row's fields that load after the row, from `EXTRAS_QUERY`. */
export interface RowExtras {
  /** Undefined when the token can't read the check runs; null when the PR has none. */
  checks?: CheckSummary | null;
  /** Logins of everyone reviewing the PR (see `reviewersOf`). */
  reviewing: string[];
}

/** The extras of a list's pull requests, keyed by node id. */
export type ListExtras = Record<string, RowExtras>;

/** Fields lists show besides the header. */
const ROW_FIELDS = `
  author { login avatarUrl(size: 40) }
  comments { totalCount }
`;

/** A pull request's list row. */
export const PULL_ROW_FIELDS = `${SUBJECT_HEADER_FIELDS} ${PULL_HEADER_FIELDS} ${ROW_FIELDS} reviewDecision totalCommentsCount`;

export const LIST_QUERY = gqlQuery("SearchList", "$q: String!, $first: Int!, $after: String", `
  search(type: ISSUE_ADVANCED, query: $q, first: $first, after: $after) {
    issueCount
    pageInfo { hasNextPage endCursor }
    nodes {
      __typename
      ... on Issue {
        ${SUBJECT_HEADER_FIELDS} ${ISSUE_HEADER_FIELDS} ${ROW_FIELDS}
        linkedPrs: closedByPullRequestsReferences(first: 5, includeClosedPrs: true) { totalCount nodes { state isDraft } }
      }
      ... on PullRequest { ${PULL_ROW_FIELDS} }
    }
  }
`);

/** The same search as `LIST_QUERY`, selecting check runs and who is reviewing. It runs alongside it with the same cursor. */
export const EXTRAS_QUERY = gqlQuery("SearchExtras", "$q: String!, $first: Int!, $after: String", `
  search(type: ISSUE_ADVANCED, query: $q, first: $first, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      ... on Issue { id }
      ... on PullRequest {
        id
        author { login }
        eyes: reactions(content: EYES, first: 20) { nodes { user { login } createdAt } }
        latestReviews(first: 20) { nodes { author { login } state submittedAt } }
        statusCheckRollup {
          state
          contexts(first: 100) {
            nodes { ... on CheckRun { name conclusion databaseId } ... on StatusContext { context state createdAt } }
          }
        }
      }
    }
  }
`);

const FIRST_PAGE = 50;
const NEXT_PAGE = 100;
const ISSUE_TOKEN = /(^|\s)(is|type):issue(?=\s|$)/i;
const PR_TOKEN = /(is|type):(pr|pull-request)\b/i;

type PageInfo = { hasNextPage: boolean; endCursor: string | null };

async function fetchPage(search: string, after: string | null): Promise<ListData> {
  const data = await gql<{ search: { issueCount: number; pageInfo: PageInfo; nodes: (ListItem | null)[] } }>(LIST_QUERY, {
    q: search,
    first: after ? NEXT_PAGE : FIRST_PAGE,
    after,
  });
  const { search: s } = data;
  return {
    items: s.nodes.filter((n): n is ListItem => !!n && !!n.id),
    total: s.issueCount,
    hasNextPage: s.pageInfo.hasNextPage,
    endCursor: s.pageInfo.endCursor,
  };
}

/** A search result's extras: undefined for issues. */
type ExtrasItem = { id: string; extras?: RowExtras };

type RawExtras = {
  id?: string;
  author?: { login: string } | null;
  eyes?: { nodes: Eye<{ login: string }>[] };
  latestReviews?: { nodes: ReviewStamp[] };
  statusCheckRollup?: RawRollup;
};

async function fetchExtrasPage(search: string, after: string | null): Promise<Page<ExtrasItem>> {
  const { data, errors } = await gqlPartial<{ search: { pageInfo: PageInfo; nodes: (RawExtras | null)[] } }>(
    EXTRAS_QUERY,
    { q: search, first: after ? NEXT_PAGE : FIRST_PAGE, after },
  );
  // Fine-grained tokens can't read check runs in repos outside their grant.
  const hidden = new Set<unknown>();
  for (const e of errors) {
    if (e.path?.[0] !== "search" || e.path[1] !== "nodes") throw new GitHubError(`Failed to run GraphQL SearchExtras: ${e.message}`, 200, errors);
    hidden.add(e.path[2]);
  }
  const { search: s } = data;
  return {
    items: s.nodes.flatMap((n, i) => {
      if (!n?.id) return [];
      if (!n.eyes || !n.latestReviews) return [{ id: n.id }];
      const extras: RowExtras = { reviewing: reviewersOf(n.eyes.nodes, n.latestReviews.nodes, n.author?.login).map((r) => r.user.login) };
      if (!hidden.has(i) && n.statusCheckRollup !== undefined) extras.checks = summarizeChecks(n.statusCheckRollup);
      return [{ id: n.id, extras }];
    }),
    hasNextPage: s.pageInfo.hasNextPage,
    endCursor: s.pageInfo.endCursor,
  };
}

function toExtras(items: ExtrasItem[]): ListExtras {
  return Object.fromEntries(items.flatMap((i) => (i.extras ? [[i.id, i.extras]] : [])));
}

function appendUnique<T extends { id: string }>(base: T[], more: T[]): T[] {
  const seen = new Set(base.map((i) => i.id));
  return [...base, ...more.filter((i) => !seen.has(i.id))];
}

/** Fetches pages until at least `count` items (or every result) are loaded. */
export async function fetchAtLeast<P extends Page<{ id: string }>>(fetch: (after: string | null) => Promise<P>, count: number): Promise<P> {
  let after: string | null = null;
  let data = await fetch(after);
  while (data.hasNextPage && data.items.length < count) {
    after = nextCursor(data, after);
    const page = await fetch(after);
    data = { ...page, items: appendUnique(data.items, page.items) };
  }
  return data;
}

/** Whether a search can include pull requests, so `EXTRAS_QUERY` runs alongside it. */
function hasPulls(search: string): boolean {
  return !ISSUE_TOKEN.test(search) || PR_TOKEN.test(search);
}

/** Refetches as many items as the list at `queryKey` holds. */
function listQueryFn(queryKey: QueryKey, search: string) {
  return () => fetchAtLeast((after) => fetchPage(search, after), queryClient.getQueryData<ListData>(queryKey)?.items.length ?? 0);
}

function extrasQueryFn(queryKey: QueryKey, search: string) {
  return async () => {
    const extrasKey = keys.listExtras(queryKey);
    const list = queryClient.getQueryData<ListData>(queryKey) ?? (await persistedData<ListData>(queryKey));
    const pages = await fetchAtLeast((after) => fetchExtrasPage(search, after), list?.items.length ?? 0);
    const fetched = toExtras(pages.items);
    // Keep extras that `loadMore` added meanwhile for rows still listed.
    const listed = new Set(queryClient.getQueryData<ListData>(queryKey)?.items.map((i) => i.id));
    for (const [id, c] of Object.entries(queryClient.getQueryData<ListExtras>(extrasKey) ?? {})) {
      if (!(id in fetched) && listed.has(id)) fetched[id] = c;
    }
    return fetched;
  };
}

/** Warms a search list and its extras, as `useSearchList` loads them. */
export function prefetchSearchList(queryKey: QueryKey, search: string) {
  return Promise.all([
    queryClient.prefetchQuery({ queryKey, queryFn: listQueryFn(queryKey, search), staleTime: 60_000 }),
    hasPulls(search) && queryClient.prefetchQuery({ queryKey: keys.listExtras(queryKey), queryFn: extrasQueryFn(queryKey, search), staleTime: 60_000 }),
  ]);
}

/**
 * The issues or pull requests in a mixed list. With the same filters and sort, they are the top of
 * the kind-specific list, so they can stand in while it loads.
 */
export function kindSubset(data: ListData | undefined, kind: "issue" | "pr"): ListData | undefined {
  if (!data) return undefined;
  const typename = kind === "issue" ? "Issue" : "PullRequest";
  const items = data.items.filter((i) => i.__typename === typename);
  if (!items.length && data.hasNextPage) return undefined;
  return { items, total: items.length, hasNextPage: data.hasNextPage, endCursor: null };
}

/** List order as ascending numbers, for the sorts rows carry enough to reproduce: created and updated. */
export function sortKey(sort: string | null): ((i: ListItem) => number) | undefined {
  const m = /^(created|updated)(?:-(asc|desc))?$/.exec(sort ?? "");
  if (!m) return undefined;
  const field = m[1] === "created" ? "createdAt" : "updatedAt";
  const sign = m[2] === "asc" ? 1 : -1;
  return (i) => sign * Date.parse(i[field]);
}

/**
 * A mixed list built from its issue and PR lists, through the last row both cover. With the same
 * filters and sort, that is the top of the mixed list.
 */
export function mergeKinds(issues: ListData, pulls: ListData, key: (i: ListItem) => number): ListData | undefined {
  const ends = [issues, pulls].filter((d) => d.hasNextPage).map((d) => (d.items.length ? key(d.items[d.items.length - 1]) : -Infinity));
  const bound = Math.min(Infinity, ...ends);
  const items = [...issues.items, ...pulls.items].filter((i) => key(i) <= bound).sort((a, b) => key(a) - key(b));
  const hasNextPage = issues.hasNextPage || pulls.hasNextPage;
  if (!items.length && hasNextPage) return undefined;
  return { items, total: issues.total + pulls.total, hasNextPage, endCursor: null };
}

/**
 * A cached list with a fresher stand-in over its top: the stand-in's rows, then the cached rows past
 * them. Without a known sort, the cached list.
 */
export function overlay(fresh: ListData, cached: ListData, key: ((i: ListItem) => number) | undefined): ListData {
  if (!fresh.hasNextPage) return fresh;
  if (!key || !fresh.items.length) return cached;
  const bound = key(fresh.items[fresh.items.length - 1]);
  const ids = new Set(fresh.items.map((i) => i.id));
  return { ...cached, items: [...fresh.items, ...cached.items.filter((i) => !ids.has(i.id) && key(i) > bound)] };
}

/**
 * Lists whose rows can show while a list loads: the mixed list for a kind list, both kind lists for a
 * mixed one, or the cached list under the `family` key prefix whose rows best stand in for a narrower
 * search (`narrowList`). `searchOf` reads a list's search from its key.
 */
export type StandIn =
  | { kind: "issue" | "pr"; all: QueryKey }
  | { issues: QueryKey; pulls: QueryKey }
  | { family: QueryKey; searchOf: (key: QueryKey) => string | undefined };

type Borrowed = { data: ListData; updatedAt: number; extras: ListExtras | undefined };

/** The cached list under `family` whose rows narrowed to `search` keep the most rows. */
function narrowCached(qc: QueryClient, s: Extract<StandIn, { family: QueryKey }>, queryKey: QueryKey, search: string) {
  let best: Borrowed | undefined;
  for (const q of qc.getQueryCache().findAll({ queryKey: s.family })) {
    const data = q.state.data as ListData | undefined;
    const source = s.searchOf(q.queryKey);
    if (!data || source === undefined || q.queryHash === hashKey(queryKey)) continue;
    const narrowed = narrowList(data, source, search);
    if (narrowed && narrowed.items.length >= (best?.data.items.length ?? 0)) {
      best = { data: narrowed, updatedAt: q.state.dataUpdatedAt, extras: qc.getQueryData<ListExtras>(keys.listExtras(q.queryKey)) };
    }
  }
  return best;
}

function resolveStandIn(qc: QueryClient, s: StandIn, key: ((i: ListItem) => number) | undefined, queryKey: QueryKey, search: string): Borrowed | undefined {
  if ("family" in s) return narrowCached(qc, s, queryKey, search);
  if ("all" in s) {
    const all = qc.getQueryState<ListData>(s.all);
    const data = kindSubset(all?.data, s.kind);
    return data && { data, updatedAt: all!.dataUpdatedAt, extras: qc.getQueryData<ListExtras>(keys.listExtras(s.all)) };
  }
  const issues = qc.getQueryState<ListData>(s.issues);
  const pulls = qc.getQueryState<ListData>(s.pulls);
  if (!key || !issues?.data || !pulls?.data) return undefined;
  const data = mergeKinds(issues.data, pulls.data, key);
  const extras = { ...qc.getQueryData<ListExtras>(keys.listExtras(s.issues)), ...qc.getQueryData<ListExtras>(keys.listExtras(s.pulls)) };
  return data && { data, updatedAt: Math.min(issues.dataUpdatedAt, pulls.dataUpdatedAt), extras };
}

/**
 * Pages of a GitHub search as one cached list. Revalidation refetches as many items as were
 * loaded, so stale rows (e.g. closed issues in an is:open list) drop out; `loadMore` appends the next page.
 * `extras` holds the pull requests' `RowExtras`, fetched in parallel by `EXTRAS_QUERY`.
 * `standIns` names lists whose rows show until the first fetch lands, and over older cached rows while it
 * runs; the first that has rows wins. Nothing loads while `enabled` is false.
 */
export function useSearchList(queryKey: QueryKey, search: string, standIns: StandIn[] = [], enabled = true) {
  const qc = useQueryClient();
  const keyRef = useRef(queryKey);
  keyRef.current = queryKey;
  const id = hashKey(queryKey);
  // The last `loadMore`'s list and state. Other lists show it neither as loading nor as failed.
  const [more, setMore] = useState<{ id: string; loading: boolean; error: unknown }>({ id, loading: false, error: null });
  const inFlight = useRef(new Set<string>());
  const withExtras = hasPulls(search);
  const order = sortKey(getSort(search));
  const borrow = () => {
    for (const s of standIns) {
      const found = resolveStandIn(qc, s, order, queryKey, search);
      if (found) return found;
    }
  };

  const query = useQuery({
    queryKey,
    queryFn: listQueryFn(queryKey, search),
    placeholderData: () => borrow()?.data,
    enabled,
  });

  const extras = useQuery({
    queryKey: keys.listExtras(queryKey),
    queryFn: extrasQueryFn(queryKey, search),
    enabled: enabled && withExtras,
    placeholderData: () => borrow()?.extras,
  });

  const loadMore = useCallback(async () => {
    const data = qc.getQueryData<ListData>(queryKey);
    if (!data || !data.hasNextPage || inFlight.current.has(id)) return;
    inFlight.current.add(id);
    setMore({ id, loading: true, error: null });
    if (withExtras) {
      fetchExtrasPage(search, data.endCursor).then(
        (page) => qc.setQueryData<ListExtras>(keys.listExtras(queryKey), (cur) => ({ ...cur, ...toExtras(page.items) })),
        () => {},
      );
    }
    try {
      const page = await fetchPage(search, data.endCursor);
      qc.setQueryData<ListData>(queryKey, (cur) =>
        cur ? { ...page, items: appendUnique(cur.items, page.items) } : cur,
      );
      setMore((m) => (m.id === id ? { id, loading: false, error: null } : m));
    } catch (e) {
      setMore((m) => (m.id === id ? { id, loading: false, error: e } : m));
    } finally {
      inFlight.current.delete(id);
    }
  }, [qc, id, search, withExtras]);

  const fetchedAt = query.isFetchedAfterMount && !query.isFetching && !query.isPlaceholderData ? query.dataUpdatedAt : 0;
  useEffect(() => {
    const items = qc.getQueryData<ListData>(keyRef.current)?.items;
    if (fetchedAt && items) warmRows(items);
  }, [qc, fetchedAt]);

  let data = query.data;
  if (data && query.isFetching && !query.isPlaceholderData) {
    const fresher = borrow();
    if (fresher && fresher.updatedAt > query.dataUpdatedAt) data = overlay(fresher.data, data, order);
  }

  const loadingMore = more.id === id && more.loading;
  const moreError = more.id === id ? more.error : null;
  return { ...query, data, extras: extras.data, loadMore, loadingMore, moreError };
}

const KIND_TOKEN = /(^|\s)(is:(issue|pr|pull-request)|type:(issue|pr))(?=\s|$)/i;

export interface SearchScope {
  repo?: string;
  kind?: "issue" | "pr";
  defaultSort: string;
}

/** The search string sent to GitHub: scope, issue/PR kind and default sort added to the user's text. */
export function buildSearch(q: string, { repo, kind, defaultSort }: SearchScope): string {
  const parts = [repo ? `repo:${repo}` : "", searchGroup(q)];
  if (kind) parts.push(`is:${kind}`);
  else if (!KIND_TOKEN.test(q)) parts.push("(is:issue OR is:pr)");
  if (!/(^|\s)sort:/i.test(q)) parts.push(`sort:${defaultSort}`);
  return parts.filter(Boolean).join(" ");
}

/**
 * The user's search text as one term of a larger search, with qualifiers GitHub mishandles in their
 * `PULL_STATE_FORMS`. Text that joins terms with OR is parenthesized, so the OR can't take the other
 * terms with it; its `sort:` stays outside.
 */
export function searchGroup(text: string): string {
  const q = text.replace(/(^|[\s(])(-?)(is:\w+)(?=[\s)]|$)/gi, (m, start: string, not: string, token: string) => {
    const form = PULL_STATE_FORMS[token.toLowerCase()];
    return form ? start + not + form : m;
  });
  if (!/(^|[\s)])OR(?=[\s(]|$)/i.test(q)) return q.trim();
  const sort = /(?:^|\s)(sort:\S+)/i.exec(q)?.[1];
  return [`(${stripToken(q, SORT_TOKEN)})`, sort].filter(Boolean).join(" ");
}

/** Removes every whitespace-delimited token of `q` matching the regex source `pattern`. */
export function stripToken(q: string, pattern: string): string {
  return q.replace(new RegExp(`(^|\\s)(?:${pattern})(?=\\s|$)`, "gi"), " ").replace(/\s+/g, " ").trim();
}

export type StateFilter = "open" | "closed";
/** `is:open` or GitHub's `state:open`, and the same for closed; `is:merged` narrows closed. */
const STATE_TOKEN = "(?:is|state):(?:open|closed)|is:merged";
const SORT_TOKEN = "sort:\\S+";

export function getState(q: string): StateFilter | null {
  const m = /(?:^|\s)(?:is|state):(open|closed)(?=\s|$)/i.exec(q);
  return m ? (m[1].toLowerCase() as StateFilter) : null;
}

export function setState(q: string, state: StateFilter): string {
  return `is:${state} ${stripToken(q, STATE_TOKEN)}`.trim();
}

export function getSort(q: string): string | null {
  return /(?:^|\s)sort:(\S+)/i.exec(q)?.[1]?.toLowerCase() ?? null;
}

export function setSort(q: string, sort: string | null): string {
  return `${stripToken(q, SORT_TOKEN)} ${sort ? `sort:${sort}` : ""}`.trim();
}

/** `q` without state, kind and sort tokens, for counting across states and kinds. */
export function baseQuery(q: string): string {
  return stripToken(q, `${STATE_TOKEN}|is:(?:issue|pr|pull-request)|type:(?:issue|pr)|${SORT_TOKEN}`);
}

/**
 * A qualifier's value: quoted strings and other text up to whitespace, like `bug,"good first issue"`.
 * `type:issue` and `type:pr` select a kind, not an issue type.
 */
function valuePattern(name: string): string {
  return `${name === "type" ? "(?!(?:issue|pr)(?:\\s|$))" : ""}(?:(?:"[^"]*"|[^\\s"])+|\\S+)`;
}

/** Values of the `name:` qualifiers in `q`, unquoted, with each label of a comma-separated list. Negated qualifiers (`-name:`) are skipped. */
export function getQualifier(q: string, name: string): string[] {
  const re = new RegExp(`(?:^|\\s)${name}:(${valuePattern(name)})(?=\\s|$)`, "gi");
  return [...q.matchAll(re)].flatMap((m) => (name === "label" && labelNames(m[1])) || [m[1].replace(/^"(.*)"$/, "$1")]);
}

/** `q` with its `name:` qualifiers replaced by one per value. Throws for a value GitHub search can't quote. */
export function setQualifier(q: string, name: string, values: string[]): string {
  const rest = stripToken(q, `${name}:${valuePattern(name)}`);
  const added = values.map((v) => {
    if (!/[\s,]/.test(v)) return `${name}:${v}`;
    if (v.includes('"')) throw new Error(`Failed to search for ${name}:${v}: GitHub search can't quote a value with a double quote`);
    return `${name}:"${v}"`;
  });
  return [rest, ...added].filter(Boolean).join(" ");
}
