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

import { useRef } from "react";
import { useQueries, useQuery, type QueryKey } from "@tanstack/react-query";
import { GitHubError, gql, gqlPartial, mapLimit } from "@/api/client";
import { gqlQuery } from "@/api/operation";
import { keys } from "@/api/keys";
import { persistedData, queryClient } from "@/api/queryClient";
import type { ReviewComment, ReviewThread } from "@/api/types";
import { auth } from "@/auth/token";
import { fetchReviewThreads } from "@/features/review/threads";
import { buildSearch, fetchAtLeast, PULL_ROW_FIELDS, setSort, setState, type ListData, type ListItem } from "@/features/repo/searchList";
import type { FactReview, FactThread, Party, PullFacts } from "./rules";

/** A repo's open pull requests matching a search: list rows, plus what the board's rules need about each. */
export interface BoardData extends ListData {
  /** Each PR's facts, by node id. */
  facts: Record<string, PullFacts>;
  /** The `updatedAt` each PR had when its threads were read, and when that was. */
  threadsRead: Record<string, { updatedAt: string; at: number }>;
  /** Members of each team asked to review, by `org/slug`; null when the token can't read them. */
  teams: Record<string, string[] | null>;
  /** The search's result count and newest `updatedAt`, which change when any PR in it does. */
  stamp: string;
  /** When everything was last reloaded, since reactions and checks change without changing `stamp`. */
  loadedAt: number;
}

const ACTOR = `__typename login avatarUrl(size: 40)`;

/** Check rollup states with failing checks. */
const FAILING_STATES = ["FAILURE", "ERROR"];

/** Each check and status, which the board reads only for PRs whose rollup is failing. */
const CHECK_DETAIL_FIELDS = `
  statusCheckRollup {
    state
    contexts(first: 100) { pageInfo { hasNextPage } nodes { ... on CheckRun { name conclusion title } ... on StatusContext { context state } } }
  }
`;

const BOARD_FIELDS = `
  mergeable
  reviewRequests(first: 30) {
    nodes { requestedReviewer { __typename ... on User { login avatarUrl(size: 40) } ... on Bot { login avatarUrl(size: 40) } ... on Mannequin { login avatarUrl(size: 40) } ... on Team { id combinedSlug avatarUrl(size: 40) } } }
  }
  latestReviews(first: 50) { nodes { author { ${ACTOR} } state submittedAt } }
  latestOpinionatedReviews(first: 50) { nodes { author { ${ACTOR} } state submittedAt } }
  pendingReviews: reviews(states: PENDING, first: 5) { nodes { viewerDidAuthor createdAt } }
  eyes: reactions(content: EYES, first: 50) { nodes { user { ${ACTOR} } createdAt } }
  reviewThreads { totalCount }
  timelineItems(itemTypes: [REVIEW_REQUESTED_EVENT, READY_FOR_REVIEW_EVENT, CONVERT_TO_DRAFT_EVENT], last: 50) {
    nodes {
      __typename
      ... on ReviewRequestedEvent { createdAt requestedReviewer { ... on User { login } ... on Bot { login } ... on Mannequin { login } ... on Team { combinedSlug } } }
      ... on ReadyForReviewEvent { createdAt }
      ... on ConvertToDraftEvent { createdAt }
    }
  }
  commits(last: 1) { nodes { commit { committedDate } } }
  recentComments: comments(last: 10) { nodes { author { login } createdAt } }
`;

export const BOARD_IDS_QUERY = gqlQuery("BoardIds", "$q: String!, $first: Int!, $after: String", `
  search(type: ISSUE_ADVANCED, query: $q, first: $first, after: $after) {
    issueCount
    pageInfo { hasNextPage endCursor }
    nodes { ... on PullRequest { id statusCheckRollup { state } } }
  }
`);

export const BOARD_PULLS_QUERY = gqlQuery("BoardPulls", "$ids: [ID!]!, $failing: [ID!]!", `
  pulls: nodes(ids: $ids) { ... on PullRequest { ${PULL_ROW_FIELDS} ${BOARD_FIELDS} statusCheckRollup { state } } }
  failing: nodes(ids: $failing) { ... on PullRequest { ${PULL_ROW_FIELDS} ${BOARD_FIELDS} ${CHECK_DETAIL_FIELDS} } }
`);

export const BOARD_STAMP_QUERY = gqlQuery("BoardStamp", "$q: String!", `
  search(type: ISSUE_ADVANCED, query: $q, first: 1) { issueCount nodes { ... on PullRequest { updatedAt } } }
`);

/** Thread fields the rules read: resolution, the opener, and the latest comment with its 👍 reactions. */
export const THREAD_FACT_FIELDS = `
  isResolved
  opener: comments(first: 1) { nodes { author { ${ACTOR} } } }
  latest: comments(last: 1) { nodes { author { ${ACTOR} } createdAt state thumbsUp: reactions(content: THUMBS_UP, first: 10) { nodes { user { login } } } } }
`;

export const TEAM_MEMBERS_QUERY = gqlQuery("BoardTeams", "$ids: [ID!]!", `
  nodes(ids: $ids) { ... on Team { id members(first: 100) { nodes { login } } } }
`);

type RawActor = { __typename?: string; login: string; avatarUrl: string } | null;
type RawReview = { author: RawActor; state: FactReview["state"]; submittedAt: string | null };
type RawReviewer = { __typename: string; login?: string; avatarUrl?: string; id?: string; combinedSlug?: string } | null;
type RawCheck = { name: string; conclusion: string | null; title: string | null } | { context: string; state: string };
type RawEvent = { __typename: string; createdAt?: string; requestedReviewer?: { login?: string; combinedSlug?: string } | null };

interface RawPull extends ListItem {
  mergeable: "MERGEABLE" | "CONFLICTING" | "UNKNOWN";
  statusCheckRollup: { state: string; contexts?: { pageInfo: { hasNextPage: boolean }; nodes: (RawCheck | null)[] } } | null;
  reviewRequests: { nodes: { requestedReviewer: RawReviewer }[] };
  latestReviews: { nodes: RawReview[] };
  latestOpinionatedReviews: { nodes: RawReview[] };
  pendingReviews: { nodes: { viewerDidAuthor: boolean; createdAt: string }[] };
  eyes: { nodes: { user: RawActor; createdAt: string }[] };
  reviewThreads: { totalCount: number };
  timelineItems: { nodes: (RawEvent | null)[] };
  commits: { nodes: { commit: { committedDate: string } }[] };
  recentComments: { nodes: { author: { login: string } | null; createdAt: string }[] };
}

type RawThread = {
  isResolved: boolean;
  opener: { nodes: { author: RawActor }[] };
  latest: { nodes: RawLatest[] };
};
type RawLatest = { author: RawActor; createdAt: string; state: "PENDING" | "SUBMITTED"; thumbsUp: { nodes: { user: { login: string } | null }[] } };

/** Board searches page by the most this many PR ids. */
const PAGE = 100;
/**
 * PRs whose board fields load in one request. GitHub times out requests that read many more, and rounds
 * each request's cost to whole points: 21 PRs cost 2 points even when all their checks fail, 25 cost 3.
 * Recheck with `rateLimit(dryRun: true)` after changing the fields.
 */
const PULL_BATCH = 21;
/** Board requests running at once across every board loading, until GitHub's secondary rate limit says to slow down. */
const BOARD_CONCURRENCY = 3;
/** Times one request waits out a secondary rate limit before the load fails. */
const LIMIT_RETRIES = 3;
/** Cached thread facts are reread this often even when their PR's `updatedAt` hasn't changed. */
const THREADS_RECHECK_MS = 10 * 60_000;
/** The board reloads whole this often; in between, a stamp check skips reloads when nothing changed. */
const RELOAD_MS = 5 * 60_000;
/** PRs whose threads load in one request. */
const THREAD_BATCH = 25;

/**
 * Whether data read at `at` is under `maxAge` ms old and from since this page opened. The first
 * load after opening rereads everything: resolving a thread, reactions, and checks don't change
 * `updatedAt`, so nothing cheaper shows whether they changed while the page was closed.
 */
const isFresh = (at: number, maxAge: number) => at > Math.max(Date.now() - maxAge, performance.timeOrigin);

const toParty = (a: RawActor | undefined): Party | null =>
  a ? { login: a.login, avatarUrl: a.avatarUrl, ...(a.__typename === "Bot" && { isBot: true }) } : null;

const latestOf = (times: (string | undefined)[]) => times.reduce<string | null>((a, b) => (b && (!a || b > a) ? b : a), null);

function toReviews(nodes: RawReview[]): FactReview[] {
  return nodes.flatMap((r) => {
    const author = toParty(r.author);
    return author && r.submittedAt && r.state !== "PENDING" ? [{ author, state: r.state, submittedAt: r.submittedAt }] : [];
  });
}

/** Check run conclusions that don't fail a PR. */
const PASSING_RUNS = ["SUCCESS", "NEUTRAL", "SKIPPED"];

/**
 * A check rollup's finished, unpassed check runs and failed statuses; null when it has too many to list,
 * or turned failing after the search that decided not to read its checks.
 */
function toFailingChecks(rollup: RawPull["statusCheckRollup"]): PullFacts["failingChecks"] {
  if (!rollup) return [];
  if (!rollup.contexts) return FAILING_STATES.includes(rollup.state) ? null : [];
  if (rollup.contexts.pageInfo.hasNextPage) return null;
  return rollup.contexts.nodes.flatMap((c) => {
    if (!c) return [];
    if ("context" in c) return c.state === "FAILURE" || c.state === "ERROR" ? [{ name: c.context, title: null }] : [];
    return c.conclusion && !PASSING_RUNS.includes(c.conclusion) ? [{ name: c.name, title: c.title }] : [];
  });
}

/** A PR's facts from its board search node. Threads come separately. */
export function toFacts(p: RawPull): PullFacts {
  const events = p.timelineItems.nodes.filter((e): e is RawEvent => !!e);
  const requestedAt = (name: string) =>
    latestOf(events.filter((e) => e.__typename === "ReviewRequestedEvent" && (e.requestedReviewer?.login ?? e.requestedReviewer?.combinedSlug) === name).map((e) => e.createdAt));
  const author = p.author ? { login: p.author.login, avatarUrl: p.author.avatarUrl } : null;
  return {
    author,
    isDraft: !!p.isDraft,
    createdAt: p.createdAt,
    draftChangedAt: latestOf(events.filter((e) => e.__typename !== "ReviewRequestedEvent").map((e) => e.createdAt)),
    lastCommitAt: p.commits.nodes[0]?.commit.committedDate ?? null,
    checks: p.statusCheckRollup?.state ?? null,
    failingChecks: toFailingChecks(p.statusCheckRollup),
    conflicting: p.mergeable === "CONFLICTING",
    reviewDecision: p.reviewDecision ?? null,
    requests: p.reviewRequests.nodes.flatMap(({ requestedReviewer: r }) => {
      if (r?.__typename === "Team" && r.combinedSlug) return [{ reviewer: { login: r.combinedSlug, avatarUrl: r.avatarUrl ?? "", isTeam: true }, requestedAt: requestedAt(r.combinedSlug) }];
      const party = r?.login ? toParty({ __typename: r.__typename, login: r.login, avatarUrl: r.avatarUrl ?? "" }) : null;
      return party ? [{ reviewer: party, requestedAt: requestedAt(party.login) }] : [];
    }),
    latestReviews: toReviews(p.latestReviews.nodes),
    opinions: toReviews(p.latestOpinionatedReviews.nodes),
    eyes: p.eyes.nodes.flatMap((e) => {
      const user = toParty(e.user);
      return user ? [{ user, createdAt: e.createdAt }] : [];
    }),
    threads: [],
    authorCommentAt: latestOf(p.recentComments.nodes.filter((c) => author && c.author?.login === author.login).map((c) => c.createdAt)),
    pendingReviewAt: p.pendingReviews.nodes.find((r) => r.viewerDidAuthor)?.createdAt ?? null,
  };
}

/** A PR's list row: its search node without the board's fields. */
function toRow(p: RawPull): ListItem {
  const { mergeable, statusCheckRollup, reviewRequests, latestReviews, latestOpinionatedReviews, pendingReviews, eyes, reviewThreads, timelineItems, commits, recentComments, ...row } = p;
  return row;
}

function toThread(opener: RawActor | undefined, last: { author: RawActor; createdAt: string; state: string } | undefined, thumbsUp: string[]): FactThread[] {
  return last ? [{ opener: toParty(opener), last: { author: toParty(last.author), createdAt: last.createdAt, pending: last.state === "PENDING", thumbsUp } }] : [];
}

/** Logins that reacted 👍 to a comment the PR page caches, whose reactor list can leave out the viewer. */
function cachedThumbsUp(c: ReviewComment | undefined): string[] {
  const group = c?.reactionGroups.find((g) => g.content === "THUMBS_UP");
  if (!group) return [];
  const logins = group.reactors.nodes.flatMap((n) => (n?.login ? [n.login] : []));
  const viewer = auth.get().viewer?.login;
  return group.viewerHasReacted && viewer && !logins.includes(viewer) ? [...logins, viewer] : logins;
}

/** Unresolved threads' facts from the review threads the PR page caches. */
function fromReviewThreads(threads: ReviewThread[]): FactThread[] {
  return threads.filter((t) => !t.isResolved).flatMap((t) => {
    const last = t.comments.nodes[t.comments.nodes.length - 1];
    return toThread(t.comments.nodes[0]?.author, last, cachedThumbsUp(last));
  });
}

type ThreadsPull = { id: string; owner: string; repo: string; number: number; count: number };

/** Board requests running now, across every board loading. */
let boardRequests = 0;
/** Set by a secondary rate limit: board requests then run one at a time until none are left. */
let boardSlowed = false;
/** Board requests waiting for a turn, oldest first. */
const boardQueue: (() => void)[] = [];
const boardLimit = () => (boardSlowed ? 1 : BOARD_CONCURRENCY);

/**
 * Runs a board request once fewer than `BOARD_CONCURRENCY` are running across every board loading.
 * On a secondary rate limit, it waits as long as GitHub asks and retries, and board requests run one
 * at a time until none are left.
 */
async function boardRequest<T>(request: () => Promise<T>): Promise<T> {
  if (boardRequests < boardLimit() && !boardQueue.length) boardRequests++;
  else await new Promise<void>((resolve) => boardQueue.push(resolve));
  try {
    for (let waits = 0; ; waits++) {
      try {
        return await request();
      } catch (e) {
        if (!(e instanceof GitHubError) || e.retryAfterMs === undefined || waits === LIMIT_RETRIES) throw e;
        boardSlowed = true;
        await new Promise((resolve) => setTimeout(resolve, e.retryAfterMs));
      }
    }
  } finally {
    boardRequests--;
    // A waiter is handed its turn already counted.
    while (boardQueue.length && boardRequests < boardLimit()) {
      boardRequests++;
      boardQueue.shift()!();
    }
    if (!boardRequests) boardSlowed = false;
  }
}

/** Unresolved threads of several PRs, by PR id, in one request. PRs with over 100 threads come back undefined. */
async function fetchThreadBatch(pulls: ThreadsPull[]): Promise<Record<string, FactThread[] | undefined>> {
  const parts = pulls.map(
    (p, i) => `p${i}: node(id: $id${i}) { ... on PullRequest { reviewThreads(first: ${Math.min(100, p.count)}) { pageInfo { hasNextPage } nodes { ${THREAD_FACT_FIELDS} } } } }`,
  );
  const op = gqlQuery("BoardThreads", pulls.map((_, i) => `$id${i}: ID!`).join(", "), parts.join("\n"));
  const data = await boardRequest(() =>
    gql<Record<string, { reviewThreads: { pageInfo: { hasNextPage: boolean }; nodes: (RawThread | null)[] } } | null>>(
      op,
      Object.fromEntries(pulls.map((p, i) => [`id${i}`, p.id])),
    ),
  );
  return Object.fromEntries(
    pulls.map((p, i) => {
      const threads = data[`p${i}`]?.reviewThreads;
      if (!threads || threads.pageInfo.hasNextPage) return [p.id, undefined];
      return [p.id, threads.nodes.filter((t): t is RawThread => !!t && !t.isResolved).flatMap((t) => {
        const last = t.latest.nodes[0];
        return toThread(t.opener.nodes[0]?.author, last, last?.thumbsUp.nodes.flatMap((r) => (r.user ? [r.user.login] : [])) ?? []);
      })];
    }),
  );
}

/** Every PR's unresolved threads, from the PR page's cache when it's newer than the PR, else fetched in batches. */
async function loadThreads(pulls: ThreadsPull[], updatedAt: Record<string, string>): Promise<Record<string, FactThread[]>> {
  const out: Record<string, FactThread[]> = {};
  const fetch: ThreadsPull[] = [];
  for (const p of pulls) {
    const cached = queryClient.getQueryState<ReviewThread[]>(keys.reviewThreads(p.owner, p.repo, p.number));
    if (cached?.data && cached.dataUpdatedAt > Date.parse(updatedAt[p.id]) && isFresh(cached.dataUpdatedAt, THREADS_RECHECK_MS)) out[p.id] = fromReviewThreads(cached.data);
    else fetch.push(p);
  }
  const batches: ThreadsPull[][] = [];
  for (let i = 0; i < fetch.length; i += THREAD_BATCH) batches.push(fetch.slice(i, i + THREAD_BATCH));
  const long: ThreadsPull[] = [];
  await mapLimit(batches, 2, async (batch) => {
    for (const [id, threads] of Object.entries(await fetchThreadBatch(batch))) {
      if (threads) out[id] = threads;
      else long.push(batch.find((p) => p.id === id)!);
    }
  });
  await mapLimit(long, 2, async (p) => {
    const threads = await boardRequest(() =>
      queryClient.fetchQuery({
        queryKey: keys.reviewThreads(p.owner, p.repo, p.number),
        queryFn: ({ signal }) => fetchReviewThreads(p.owner, p.repo, p.number, signal),
      }),
    );
    out[p.id] = fromReviewThreads(threads);
  });
  return out;
}

/** Members of each team, by `org/slug`. Teams the token can't read map to null. */
async function loadTeams(teams: Map<string, string>): Promise<Record<string, string[] | null>> {
  if (!teams.size) return {};
  const slugs = [...teams.keys()];
  const { data } = await boardRequest(() =>
    gqlPartial<{ nodes: ({ id?: string; members?: { nodes: { login: string }[] } } | null)[] }>(TEAM_MEMBERS_QUERY, { ids: [...teams.values()] }),
  );
  return Object.fromEntries(slugs.map((slug, i) => [slug, data.nodes[i]?.members?.nodes.map((m) => m.login) ?? null]));
}

async function fetchIdsPage(search: string, after: string | null) {
  const { search: s } = await boardRequest(() =>
    gql<{ search: { issueCount: number; pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: ({ id?: string; statusCheckRollup?: { state: string } | null } | null)[] } }>(
      BOARD_IDS_QUERY,
      { q: search, first: PAGE, after },
    ),
  );
  return {
    items: s.nodes.flatMap((n) => (n?.id ? [{ id: n.id, failing: FAILING_STATES.includes(n.statusCheckRollup?.state ?? "") }] : [])),
    total: s.issueCount,
    hasNextPage: s.pageInfo.hasNextPage,
    endCursor: s.pageInfo.endCursor,
  };
}

type SearchedPull = { id: string; failing: boolean };

type Nodes = (RawPull | Record<string, never> | null)[];

async function fetchPullBatch(batch: SearchedPull[]): Promise<RawPull[]> {
  const ids = (failing: boolean) => batch.filter((p) => p.failing === failing).map((p) => p.id);
  const data = await boardRequest(() => gql<{ pulls: Nodes; failing: Nodes }>(BOARD_PULLS_QUERY, { ids: ids(false), failing: ids(true) }));
  const byId = new Map([...data.pulls, ...data.failing].filter((n): n is RawPull => !!n && "id" in n).map((n) => [n.id, n]));
  return batch.flatMap((p) => byId.get(p.id) ?? []);
}

/** The PRs in `found`, in order, with their board fields, and their checks when `failing`. */
async function fetchPulls(found: SearchedPull[]): Promise<RawPull[]> {
  const batches: SearchedPull[][] = [];
  for (let i = 0; i < found.length; i += PULL_BATCH) batches.push(found.slice(i, i + PULL_BATCH));
  return (await mapLimit(batches, BOARD_CONCURRENCY, fetchPullBatch)).flat();
}

async function fetchStamp(search: string): Promise<string> {
  const { search: s } = await boardRequest(() => gql<{ search: { issueCount: number; nodes: ({ updatedAt?: string } | null)[] } }>(BOARD_STAMP_QUERY, { q: search }));
  return `${s.issueCount}:${s.nodes[0]?.updatedAt ?? ""}`;
}

/** Loads every PR in `search`, reusing `prev`'s threads for PRs that haven't changed. */
async function loadBoard(search: string, prev: BoardData | undefined): Promise<BoardData> {
  const page = await fetchAtLeast((after) => fetchIdsPage(search, after), Infinity);
  const pulls = await fetchPulls(page.items);
  const now = Date.now();
  const facts: Record<string, PullFacts> = {};
  const updatedAt: Record<string, string> = {};
  const threadsRead: BoardData["threadsRead"] = {};
  const teams = new Map<string, string>();
  const stale: ThreadsPull[] = [];
  for (const p of pulls) {
    facts[p.id] = toFacts(p);
    updatedAt[p.id] = p.updatedAt;
    for (const { requestedReviewer: r } of p.reviewRequests.nodes) if (r?.__typename === "Team" && r.combinedSlug && r.id) teams.set(r.combinedSlug, r.id);
    const read = prev?.threadsRead[p.id];
    if (!p.reviewThreads.totalCount) threadsRead[p.id] = { updatedAt: p.updatedAt, at: now };
    else if (read && prev?.facts[p.id] && read.updatedAt === p.updatedAt && isFresh(read.at, THREADS_RECHECK_MS)) {
      facts[p.id].threads = prev.facts[p.id].threads;
      threadsRead[p.id] = read;
    } else {
      const [owner, repo] = p.repository.nameWithOwner.split("/");
      stale.push({ id: p.id, owner, repo, number: p.number, count: p.reviewThreads.totalCount });
    }
  }
  const [threads, members] = await Promise.all([loadThreads(stale, updatedAt), loadTeams(teams)]);
  for (const [id, list] of Object.entries(threads)) {
    facts[id].threads = list;
    threadsRead[id] = { updatedAt: updatedAt[id], at: now };
  }
  const items = pulls.map(toRow);
  return {
    items,
    total: page.total,
    hasNextPage: false,
    endCursor: null,
    facts,
    threadsRead,
    teams: members,
    // The newest, since a PR updated after the search keeps its place.
    stamp: `${page.total}:${latestOf(items.map((i) => i.updatedAt)) ?? ""}`,
    loadedAt: now,
  };
}

/** The GitHub search for a repo's board: open PRs matching the user's search text `q`, newest updates first. */
export function boardSearch(owner: string, repo: string, q: string): string {
  return buildSearch(setSort(setState(q, "open"), "updated-desc"), { repo: `${owner}/${repo}`, kind: "pr", defaultSort: "updated-desc" });
}

/** The board's query key. It sits among the repo's lists, so its rows stand in for them and stay in sync with other copies. */
export function boardKey(owner: string, repo: string, search: string): QueryKey {
  return keys.repoList(owner, repo, `board:${search}`);
}

async function boardQueryFn(key: QueryKey, search: string): Promise<BoardData> {
  const cached = queryClient.getQueryData<BoardData>(key) ?? (await persistedData<BoardData>(key));
  if (cached && isFresh(cached.loadedAt, RELOAD_MS) && (await fetchStamp(search)) === cached.stamp) return cached;
  return loadBoard(search, cached);
}

/** Query options for a repo's board data, for the user's search text `q`. */
export function boardQuery(owner: string, repo: string, q: string) {
  const search = boardSearch(owner, repo, q);
  const key = boardKey(owner, repo, search);
  return { queryKey: key, queryFn: () => boardQueryFn(key, search) };
}

/** One repo's board, as `useBoards` returns it. */
export interface RepoBoard {
  /** `owner/name`. */
  repo: string;
  data: BoardData | undefined;
  error: Error | null;
  isFetching: boolean;
  refetch: () => void;
}

/** The boards of `repos` (each `owner/name`) for the user's search text `q`, each loading on its own. */
export function useBoards(repos: string[], q: string): RepoBoard[] {
  const results = useQueries({
    queries: repos.map((r) => {
      const [owner, repo] = r.split("/");
      return boardQuery(owner, repo, q);
    }),
  });
  return results.map((r, i) => ({ repo: repos[i], data: r.data, error: r.error, isFetching: r.isFetching, refetch: () => void r.refetch() }));
}

/** What a board shows: list rows and their facts, from one repo or several. */
export type BoardView = Pick<BoardData, "items" | "facts" | "teams">;

/** `boards` as one board. */
export function mergeBoards(boards: BoardData[]): BoardView {
  return {
    items: boards.flatMap((b) => b.items),
    facts: Object.assign({}, ...boards.map((b) => b.facts)),
    teams: Object.assign({}, ...boards.map((b) => b.teams)),
  };
}

/** The loaded ones of `boards` as one board, the same object until one of them changes; undefined until one loads. */
export function useBoardView(boards: RepoBoard[]): BoardView | undefined {
  const loaded = boards.flatMap((b) => b.data ?? []);
  const last = useRef<{ loaded: BoardData[]; view: BoardView } | null>(null);
  if (!loaded.length) return undefined;
  if (!last.current || last.current.loaded.length !== loaded.length || loaded.some((d, i) => d !== last.current!.loaded[i])) last.current = { loaded, view: mergeBoards(loaded) };
  return last.current.view;
}

/** Like `useBoard`, but never loads: it shows only what an open board loaded or the cache kept. */
export function useCachedBoard(owner: string, repo: string, q: string) {
  return useQuery({ ...boardQuery(owner, repo, q), enabled: false });
}
