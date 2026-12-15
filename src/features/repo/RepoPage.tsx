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

import { useState, type ReactNode } from "react";
import { useQuery, type QueryKey } from "@tanstack/react-query";
import { Link, Navigate, useParams, useSearchParams } from "react-router";
import { CheckIcon, CodeIcon, IssueOpenedIcon, GitPullRequestIcon, LockIcon, ProjectIcon, RepoIcon } from "@primer/octicons-react";
import { gql } from "@/api/client";
import { gqlQuery } from "@/api/operation";
import { intentHandlers, registerPathPrefetcher, speculate } from "@/api/prefetch";
import { queryClient } from "@/api/queryClient";
import { keys } from "@/api/keys";
import { ErrorBanner } from "@/components/ErrorBanner";
import { useWaitingOnYou } from "@/features/board/Board";
import { Spinner } from "@/components/Spinner";
import { FilterInput } from "./FilterInput";
import { DEFAULT_SORT, ListFilters } from "./ListFilters";
import { RecentPushes } from "./RecentPushes";
import { SubjectList } from "./SubjectList";
import { baseQuery, buildSearch, getSort, getState, prefetchSearchList, searchGroup, setState, useSearchList, type StateFilter } from "./searchList";
import "./repo.css";
import { useTitle } from "@/lib/useTitle";
import { tooltip } from "@/lib/tooltip";
import { boardPath, RESERVED_OWNERS } from "@/lib/githubUrl";

const DEFAULT_Q = "is:open";

type Kind = "issue" | "pr" | undefined;

interface Tab {
  to: string;
  label: string;
  icon: ReactNode;
  active: boolean;
  /** Its counter: `undefined` while loading, `null` for none. */
  count: number | undefined | null;
  hint?: string;
}

/** A list page's URL search for the search text `q`. */
function pageQuery(q: string): string {
  return q === DEFAULT_Q ? "" : `?${new URLSearchParams({ q })}`;
}

const COUNTS_QUERY = gqlQuery("RepoCounts", "$owner: String!, $name: String!, $iOpen: String!, $iClosed: String!, $pOpen: String!, $pClosed: String!", `
  repository(owner: $owner, name: $name) { nameWithOwner description isPrivate }
  iOpen: search(type: ISSUE_ADVANCED, query: $iOpen, first: 0) { issueCount }
  iClosed: search(type: ISSUE_ADVANCED, query: $iClosed, first: 0) { issueCount }
  pOpen: search(type: ISSUE_ADVANCED, query: $pOpen, first: 0) { issueCount }
  pClosed: search(type: ISSUE_ADVANCED, query: $pClosed, first: 0) { issueCount }
`);

interface RepoCounts {
  nameWithOwner: string;
  description: string | null;
  isPrivate: boolean;
  iOpen: number;
  iClosed: number;
  pOpen: number;
  pClosed: number;
}

async function fetchCounts(owner: string, name: string, base: string): Promise<RepoCounts> {
  const scope = (kind: string, state: string) => `repo:${owner}/${name} ${searchGroup(base)} is:${kind} is:${state}`.replace(/\s+/g, " ");
  const data = await gql<{
    repository: { nameWithOwner: string; description: string | null; isPrivate: boolean };
    iOpen: { issueCount: number };
    iClosed: { issueCount: number };
    pOpen: { issueCount: number };
    pClosed: { issueCount: number };
  }>(COUNTS_QUERY, {
    owner,
    name,
    iOpen: scope("issue", "open"),
    iClosed: scope("issue", "closed"),
    pOpen: scope("pr", "open"),
    pClosed: scope("pr", "closed"),
  });
  return {
    ...data.repository,
    iOpen: data.iOpen.issueCount,
    iClosed: data.iClosed.issueCount,
    pOpen: data.pOpen.issueCount,
    pClosed: data.pClosed.issueCount,
  };
}

function listKey(owner: string, repo: string, kind: Kind, q: string) {
  const search = buildSearch(q, { repo: `${owner}/${repo}`, kind, defaultSort: DEFAULT_SORT });
  return { key: keys.repoList(owner, repo, `${kind ?? "all"}:${search}`), search };
}

/** The search of a list keyed by `listKey`. */
function listSearch(key: QueryKey): string | undefined {
  const query = key[3];
  return typeof query === "string" ? query.slice(query.indexOf(":") + 1) : undefined;
}

/** Warms a repo list page: its counts and its first rows. */
function prefetchRepoList(owner: string, repo: string, kind: Kind, q: string) {
  const { key, search } = listKey(owner, repo, kind, q);
  const base = baseQuery(q);
  speculate(JSON.stringify(key), () =>
    Promise.all([
      queryClient.prefetchQuery({ queryKey: keys.repoCounts(owner, repo, base), queryFn: () => fetchCounts(owner, repo, base), staleTime: 60_000 }),
      prefetchSearchList(key, search),
    ]),
  );
}

registerPathPrefetcher(/^\/([^/]+)\/([^/]+)(?:\/(issues|pulls))?$/, ([, owner, repo, tab], params) => {
  if (RESERVED_OWNERS.has(owner.toLowerCase())) return;
  // A board costs several times a list page, so it loads only when opened.
  if (tab === "pulls" && params.get("view") === "board") return;
  prefetchRepoList(owner, repo, tab === "issues" ? "issue" : tab === "pulls" ? "pr" : undefined, params.get("q") ?? DEFAULT_Q);
});

function stateCount(c: RepoCounts | undefined, kind: Kind, state: StateFilter): number | undefined {
  if (!c) return undefined;
  const i = state === "open" ? c.iOpen : c.iClosed;
  const p = state === "open" ? c.pOpen : c.pClosed;
  return kind === "issue" ? i : kind === "pr" ? p : i + p;
}

export function RepoPage({ kind }: { kind?: Kind }) {
  const { owner = "", repo = "" } = useParams();
  const [params] = useSearchParams();
  if (kind === "pr" && params.get("view") === "board") {
    const q = params.get("q") ?? DEFAULT_Q;
    const waiting = params.getAll("waiting").map((w) => `&waiting=${encodeURIComponent(w)}`);
    return <Navigate replace to={boardPath([`${owner}/${repo}`], q === DEFAULT_Q ? "" : q) + waiting.join("")} />;
  }
  return <RepoLists kind={kind} />;
}

/** A repo's Issues, Pull requests, or mixed list. */
function RepoLists({ kind }: { kind: Kind }) {
  const { owner = "", repo = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? DEFAULT_Q;
  const [filterError, setFilterError] = useState<unknown>();
  const setQ = (next: string) => {
    setFilterError(undefined);
    setParams(
      (prev) => {
        const params = new URLSearchParams(prev);
        if (next === DEFAULT_Q) params.delete("q");
        else params.set("q", next);
        return params;
      },
      { replace: true },
    );
  };
  const slug = `${owner}/${repo}`;
  useTitle(kind === "issue" ? "Issues" : kind === "pr" ? "Pull requests" : null, slug);

  const base = baseQuery(q);
  const counts = useQuery({
    queryKey: keys.repoCounts(owner, repo, base),
    queryFn: () => fetchCounts(owner, repo, base),
    // The repository's previous search keeps its description and badge in place.
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === owner && prevQuery.queryKey[2] === repo ? prev : undefined),
  });

  const { key: listQueryKey, search } = listKey(owner, repo, kind, q);
  const standIns = [
    kind ? { kind, all: listKey(owner, repo, undefined, q).key } : { issues: listKey(owner, repo, "issue", q).key, pulls: listKey(owner, repo, "pr", q).key },
    { family: keys.repoLists(owner, repo), searchOf: listSearch },
  ];
  const list = useSearchList(listQueryKey, search, standIns);
  const waitingOnYou = useWaitingOnYou(owner, repo, q);

  const c = counts.data;
  // Counts kept from the previous search belong to a different query.
  const n = counts.isPlaceholderData ? undefined : c;
  const state = getState(q);
  const sort = getSort(q) ?? DEFAULT_SORT;
  const tabQuery = pageQuery(q);
  const tabs: Tab[] = [
    { to: `/${slug}${tabQuery}`, label: "All", icon: null, active: kind === undefined, count: n && n.iOpen + n.pOpen },
    { to: `/${slug}/issues${tabQuery}`, label: "Issues", icon: <IssueOpenedIcon size={16} />, active: kind === "issue", count: n?.iOpen },
    { to: `/${slug}/pulls${tabQuery}`, label: "Pull requests", icon: <GitPullRequestIcon size={16} />, active: kind === "pr", count: n?.pOpen },
    { to: boardPath([slug], q === DEFAULT_Q ? "" : q), label: "Board", icon: <ProjectIcon size={16} />, active: false, count: waitingOnYou, hint: `Open pull requests by whose turn it is${waitingOnYou === null ? "" : `; ${waitingOnYou.toLocaleString()} waiting on you`}` },
  ];

  return (
    <div className="repo">
      <div className="repo-head">
        <h1 className="repo-name">
          <span className="repo-icon" role="img" {...tooltip("Repository", "label")}><RepoIcon size={20} /></span>
          <span className="muted">{owner} /</span> <strong>{repo}</strong>
          {c?.isPrivate && (
            <span className="repo-icon muted" role="img" {...tooltip("Private repository", "label")}>
              <LockIcon size={16} />
            </span>
          )}
        </h1>
        {counts.isPending ? (
          <p className="muted repo-desc">
            <span className="skeleton" aria-hidden="true">A short description of this repository</span>
          </p>
        ) : (
          c?.description && <p className="muted repo-desc">{c.description}</p>
        )}
      </div>

      <nav className="tabs" aria-label="Repository lists">
        {tabs.map((t) => (
          <Link key={t.label} to={t.to} className={t.active ? "tab active" : "tab"} {...tooltip(t.hint)}>
            {t.icon}
            {t.label}
            {t.count !== null &&
              (t.count !== undefined ? (
                <span className="counter">{t.count.toLocaleString()}</span>
              ) : (
                counts.isFetching && (
                  <span className="counter">
                    <Spinner size={12} label="Loading count" />
                  </span>
                )
              ))}
          </Link>
        ))}
        <span className="grow" />
        <a className="btn sm repo-tab-btn" href={`https://github.com/${slug}`} target="_blank" rel="noopener noreferrer">
          <CodeIcon size={14} /> Code
        </a>
      </nav>

      {kind !== "issue" && <RecentPushes owner={owner} repo={repo} />}

      <div className="repo-toolbar">
        <FilterInput value={q === DEFAULT_Q ? "" : q} onApply={(next) => setQ(next || DEFAULT_Q)} placeholder={DEFAULT_Q} />
        {kind !== "issue" && (
          <Link className={kind === "pr" ? "btn primary" : "btn"} to={`/${slug}/compare`}>
            New pull request
          </Link>
        )}
        {kind !== "pr" && (
          <Link className="btn primary" to={`/${slug}/issues/new`}>
            New issue
          </Link>
        )}
      </div>

      {filterError !== undefined && <ErrorBanner error={filterError} />}
      {counts.error && !c && <ErrorBanner error={counts.error} action={<button className="btn sm" onClick={() => void counts.refetch()}>Retry</button>} />}

      <SubjectList
        search={search}
        data={list.data}
        extras={list.extras}
        isPending={list.isPending}
        isFetching={list.isFetching}
        error={list.error}
        moreError={list.moreError}
        loadingMore={list.loadingMore}
        onRetry={() => void list.refetch()}
        loadMore={() => void list.loadMore()}
        showUpdated={sort.startsWith("updated")}
        empty={
          <>
            <h3 className="lr-empty-title">No results matched your search</h3>
            Try a different search query.
          </>
        }
        header={
          <>
            {(["open", "closed"] as const).map((s) => (
              <button
                key={s}
                className="repo-toggle"
                data-selected={state === s}
                onClick={() => setQ(setState(q, s))}
                {...intentHandlers(() => prefetchRepoList(owner, repo, kind, setState(q, s)))}
              >
                {s === "closed" ? <CheckIcon size={16} /> : kind === "pr" ? <GitPullRequestIcon size={16} /> : <IssueOpenedIcon size={16} />}
                {s === "open" ? "Open" : "Closed"}
                {stateCount(n, kind, s) !== undefined ? (
                  <span className="muted">{stateCount(n, kind, s)?.toLocaleString()}</span>
                ) : (
                  counts.isFetching && <Spinner size={12} label="Loading count" />
                )}
              </button>
            ))}
          </>
        }
        actions={<ListFilters owner={owner} repo={repo} kind={kind} q={q} setQ={setQ} onError={setFilterError} sort={sort} items={list.data?.items} />}
      />
    </div>
  );
}
