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

import { createContext, Fragment, memo, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { useVirtualizer } from "@tanstack/react-virtual";
import { EyeIcon, FilterIcon, GitPullRequestIcon, PersonIcon, SortDescIcon, TriangleDownIcon, XIcon } from "@primer/octicons-react";
import { auth } from "@/auth/token";
import { Avatar } from "@/components/Avatar";
import { ErrorBanner } from "@/components/ErrorBanner";
import { SelectMenu } from "@/components/SelectMenu";
import { Spinner } from "@/components/Spinner";
import { TitleText } from "@/components/TitleText";
import { settings, updateSettings, type Settings } from "@/lib/settings";
import { useStore } from "@/lib/store";
import { minuteTick } from "@/lib/time";
import { tooltip } from "@/lib/tooltip";
import { useDocumentTop } from "@/lib/useDocumentTop";
import { itemPath } from "@/features/repo/ListRow";
import type { ListItem } from "@/features/repo/searchList";
import { useBoards, useBoardView, useCachedBoard, type BoardView } from "./data";
import { COLUMNS, place, waitsOf, type Column, type Dependency, type Party, type Placement, type Reason, type Wait } from "./rules";
import "./board.css";

export interface Card {
  item: ListItem;
  waits: Wait[];
  placement: Placement;
}

export interface ColumnOptions {
  showReviewed: boolean;
  sort: Settings["boardSort"];
  /** Checks that fail only while a PR has unmerged dependencies. */
  dependencyChecks: string[];
}

/** The board's cards by column, in `sort` order, with PRs others are reviewing last. */
export function boardColumns(data: BoardView, me: Party, viewer: string, { showReviewed, sort, dependencyChecks }: ColumnOptions): Record<Column, Card[]> {
  const out = Object.fromEntries(COLUMNS.map((c) => [c.id, [] as Card[]])) as Record<Column, Card[]>;
  for (const item of data.items) {
    const f = data.facts[item.id];
    if (!f || item.state !== "OPEN") continue;
    const facts = { ...f, isDraft: item.isDraft ?? f.isDraft };
    const waits = waitsOf(facts, me, dependencyChecks);
    const placement = place(facts, waits, viewer, { showReviewed, teamMembers: data.teams });
    out[placement.column].push({ item, waits, placement });
  }
  for (const cards of Object.values(out)) {
    const dir = sort === "longest" ? 1 : -1;
    cards.sort((a, b) => +!!a.placement.othersReviewing.length - +!!b.placement.othersReviewing.length || dir * a.placement.since.localeCompare(b.placement.since));
  }
  return out;
}

/** How many PRs wait on the viewer: the cards in columns that need them. */
export function countWaitingOnYou(columns: Record<Column, Card[]>): number {
  return COLUMNS.reduce((n, c) => n + (c.needsYou ? columns[c.id].length : 0), 0);
}

/** How many PRs on the signed-in user's board for `q` wait on them, or null until the board has loaded once. */
export function useWaitingOnYou(owner: string, repo: string, q: string): number | null {
  const { data } = useCachedBoard(owner, repo, q);
  const { viewer } = useStore(auth);
  const prefs = useStore(settings);
  return useMemo(() => {
    if (!data || !viewer) return null;
    const me: Party = { login: viewer.login, avatarUrl: viewer.avatarUrl };
    return countWaitingOnYou(boardColumns(data, me, me.login, { showReviewed: prefs.boardShowReviewed, sort: prefs.boardSort, dependencyChecks: prefs.boardDependencyChecks }));
  }, [data, viewer, prefs.boardShowReviewed, prefs.boardSort, prefs.boardDependencyChecks]);
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Each reason's name, in the order the "Waiting on you" menu lists them. */
const REASONS: Record<Reason, string> = {
  "review-requested": "Review requested",
  reviewing: "Reviewing",
  "unsubmitted-review": "Unsubmitted review",
  replies: "Replies to answer",
  "re-review": "Updated since changes requested",
  approved: "Approved, not merged",
  threads: "Unresolved threads",
  "changes-requested": "Changes requested",
  "checks-failing": "Checks failing",
  conflicts: "Merge conflicts",
  "needs-approval": "Needs more approvals",
  "needs-reviewer": "Needs a reviewer",
  author: "Next step is the author's",
  draft: "Draft",
  dependencies: "Waiting on a dependency",
};

const isReason = (s: string): s is Reason => Object.hasOwn(REASONS, s);

function reasonText(w: Wait): string {
  if (w.reason === "threads") return plural(w.count ?? 1, "unresolved thread", "unresolved threads");
  if (w.reason === "replies") return `${plural(w.count ?? 1, "reply", "replies")} to answer`;
  return REASONS[w.reason];
}

/** `columns` with only the cards waiting on the viewer for one of `reasons`. */
export function filterByReason(columns: Record<Column, Card[]>, reasons: Reason[]): Record<Column, Card[]> {
  const keep = (c: Card) => c.placement.reasons.some((r) => reasons.includes(r));
  return Object.fromEntries(COLUMNS.map((c) => [c.id, columns[c.id].filter(keep)])) as Record<Column, Card[]>;
}

/** How long ago `since` was, briefly, like "3d". */
function waitedFor(since: string, now = Date.now()): string {
  const min = Math.max(0, Math.round((now - Date.parse(since)) / 60_000));
  if (min < 60) return `${min}m`;
  if (min < 60 * 24) return `${Math.round(min / 60)}h`;
  return `${Math.round(min / 60 / 24)}d`;
}

/** Waits grouped by party, so each party gets one line, with `viewer`'s first. Party-less waits share a line. */
function byParty(waits: Wait[], viewer: string): { party: Party | null; waits: Wait[] }[] {
  const groups = new Map<string, { party: Party | null; waits: Wait[] }>();
  for (const w of waits) {
    const key = w.party?.login ?? "";
    const g = groups.get(key);
    if (g) g.waits.push(w);
    else groups.set(key, { party: w.party, waits: [w] });
  }
  return [...groups.values()].sort((a, b) => +(b.party?.login === viewer) - +(a.party?.login === viewer));
}

const MAX_PARTIES = 3;

/** Scrolls to and highlights the card of PR `number` in `repo` (`owner/name`). Returns false when it isn't on the board. */
const FindCard = createContext<(repo: string, number: number) => boolean>(() => false);

/** A link to a dependency that jumps to its card when it's on the board, and opens it otherwise. */
function DependencyLink({ dep, repo }: { dep: Dependency; repo: string }) {
  const find = useContext(FindCard);
  const target = dep.repo ?? repo;
  const onClick = (e: MouseEvent) => {
    if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && find(target, dep.number)) e.preventDefault();
  };
  return (
    <Link to={`/${target}/pull/${dep.number}`} onClick={onClick}>
      {dep.repo ? `${dep.repo}#${dep.number}` : `#${dep.number}`}
    </Link>
  );
}

/** One wait's text, with links for dependencies. */
function WaitText({ wait, repo }: { wait: Wait; repo: string }) {
  if (wait.reason !== "dependencies" || !wait.deps?.length) return <>{reasonText(wait)}</>;
  return (
    <>
      Waiting on{" "}
      {wait.deps.map((d, i) => (
        <Fragment key={`${d.repo ?? ""}#${d.number}`}>
          {i > 0 && ", "}
          <DependencyLink dep={d} repo={repo} />
        </Fragment>
      ))}{" "}
      to merge
    </>
  );
}

interface BoardCardProps {
  card: Card;
  viewer: string;
  column: Column;
  highlighted: boolean;
  /** Show the PR's repository name beside its number. */
  showRepo: boolean;
}

const BoardCard = memo(function BoardCard({ card, viewer, column, highlighted, showRepo }: BoardCardProps) {
  const { item, waits, placement } = card;
  const groups = byParty(column === "drafts" ? [] : waits, viewer);
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? groups : groups.slice(0, MAX_PARTIES);
  return (
    <div className="board-card" data-highlight={highlighted || undefined}>
      <Link className="board-card-title" to={itemPath(item)} data-row-link>
        <TitleText text={item.title} />
      </Link>
      <div className="board-card-meta muted">
        <span className="board-card-number truncate" title={showRepo ? item.repository.nameWithOwner : undefined}>
          {showRepo && item.repository.nameWithOwner.slice(item.repository.nameWithOwner.indexOf("/") + 1)}#{item.number}
        </span>
        {item.author && (
          <span className="board-card-author">
            <Avatar src={item.author.avatarUrl} login={item.author.login} size={16} />
            <span className="truncate" title={item.author.login}>
              {item.author.login === viewer ? "You" : item.author.login}
            </span>
          </span>
        )}
        <span className="grow" />
        <time dateTime={placement.since} title={`Waiting since ${new Date(placement.since).toLocaleString()}`}>
          {waitedFor(placement.since)}
        </time>
      </div>
      {groups.length > 0 && (
        <ul className="board-waits">
          {shown.map((g) => (
            <li key={g.party?.login ?? ""} className="board-wait">
              {g.party ? (
                <>
                  <Avatar src={g.party.avatarUrl} login={g.party.login} size={16} />
                  <span className="board-wait-who">{g.party.login === viewer ? "You" : g.party.login}</span>
                </>
              ) : (
                <GitPullRequestIcon size={16} className="muted" />
              )}
              <span className="muted">
                {g.waits.map((w, i) => (
                  <Fragment key={w.reason}>
                    {i > 0 && ", "}
                    <WaitText wait={w} repo={item.repository.nameWithOwner} />
                  </Fragment>
                ))}
              </span>
            </li>
          ))}
          {groups.length > shown.length && (
            <li className="board-wait">
              <button type="button" className="board-more" onClick={() => setExpanded(true)}>
                and {groups.length - shown.length} more
              </button>
            </li>
          )}
        </ul>
      )}
      {column === "waiting" && item.author?.login === viewer && <span className="label board-badge">Yours</span>}
      {column === "review" && placement.othersReviewing.length > 0 && (
        <span className="label board-badge">
          <EyeIcon size={12} /> {placement.othersReviewing.map((p) => p.login).join(", ")} reviewing
        </span>
      )}
    </div>
  );
});

const CARD_ESTIMATE = 92;

/** A card to highlight. A new object scrolls to the same card again. */
interface Highlight {
  id: string;
}

/** How long a highlighted card stays highlighted, matching its CSS animation. */
const HIGHLIGHT_MS = 2000;

interface BoardColumnProps {
  column: (typeof COLUMNS)[number];
  cards: Card[];
  viewer: string;
  /** Show only the title and count, in a slim strip. */
  collapsed: boolean;
  /** Collapses or expands the column. */
  onToggle: () => void;
  /** A card to scroll to and highlight, when it's in this column. */
  highlight: Highlight | null;
  /** Show each card's repository name. */
  showRepo: boolean;
}

function BoardColumn({ column, cards, viewer, collapsed, onToggle, highlight, showRepo }: BoardColumnProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: cards.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => CARD_ESTIMATE,
    overscan: 6,
    getItemKey: (i) => cards[i].item.id,
  });
  const index = highlight ? cards.findIndex((c) => c.item.id === highlight.id) : -1;
  useEffect(() => {
    if (index < 0 || collapsed) return;
    virtualizer.scrollToIndex(index, { align: "center" });
    scrollRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
    // Once per highlight, and again when its column expands.
  }, [highlight, collapsed]);
  return (
    <section className="board-col" data-collapsed={collapsed || undefined} data-needs-you={column.needsYou && cards.length > 0} aria-label={column.title}>
      <h2 className="board-col-head">
        <button type="button" className="board-col-toggle" aria-expanded={!collapsed} onClick={onToggle} {...tooltip(collapsed ? "Expand" : "Collapse")}>
          <span className="board-col-title">{column.title}</span>
          <span className="counter">{cards.length}</span>
        </button>
      </h2>
      {!collapsed && (
        <div ref={scrollRef} className="board-col-body">
          {cards.length === 0 ? (
            <p className="board-empty muted">Nothing here</p>
          ) : (
            <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
              {virtualizer.getVirtualItems().map((v) => (
                <div key={v.key} ref={virtualizer.measureElement} data-index={v.index} className="board-slot" style={{ transform: `translateY(${v.start}px)` }}>
                  <BoardCard card={cards[v.index]} viewer={viewer} column={column.id} highlighted={v.index === index} showRepo={showRepo} />
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/** Everyone the board's PRs involve, for "View as". */
function people(data: BoardView | undefined, me: Party): Party[] {
  const found = new Map<string, Party>([[me.login, me]]);
  const add = (p: Party | null | undefined) => p && !p.isTeam && !found.has(p.login) && found.set(p.login, p);
  for (const f of Object.values(data?.facts ?? {})) {
    add(f.author);
    f.requests.forEach((r) => add(r.reviewer));
    f.latestReviews.forEach((r) => add(r.author));
    f.opinions.forEach((r) => add(r.author));
    f.eyes.forEach((e) => add(e.user));
    f.threads.forEach((t) => (add(t.opener), add(t.last.author)));
  }
  return [...found.values()].sort((a, b) => a.login.localeCompare(b.login));
}

const SORTS: { value: Settings["boardSort"]; label: string }[] = [
  { value: "longest", label: "Longest wait" },
  { value: "shortest", label: "Shortest wait" },
];

function SortMenu() {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const sort = useStore(settings).boardSort;
  return (
    <>
      <button className="btn invisible sm" aria-expanded={!!anchor} onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}>
        <SortDescIcon size={16} />
        {SORTS.find((s) => s.value === sort)?.label}
        <TriangleDownIcon size={16} />
      </button>
      {anchor && (
        <SelectMenu
          anchor={anchor}
          title="Sort by"
          items={SORTS}
          getKey={(s) => s.value}
          getText={(s) => s.label}
          renderItem={(s) => s.label}
          initial={[sort]}
          onApply={([value]) => updateSettings({ boardSort: value === "shortest" ? "shortest" : "longest" })}
          onClose={() => setAnchor(null)}
          filterable={false}
        />
      )}
    </>
  );
}

/** Picks the reasons a PR waits on the viewer to filter the board by, listing those on the board with their counts. */
function WaitingMenu({ columns, selected, onChange }: { columns: Record<Column, Card[]> | undefined; selected: Reason[]; onChange: (reasons: Reason[]) => void }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const counts = useMemo(() => {
    const out = new Map<Reason, number>();
    for (const cards of Object.values(columns ?? {})) for (const c of cards) for (const r of c.placement.reasons) out.set(r, (out.get(r) ?? 0) + 1);
    return out;
  }, [columns]);
  const items = (Object.keys(REASONS) as Reason[]).filter((r) => counts.has(r) || selected.includes(r));
  const label = selected.length === 0 ? "Waiting on you" : selected.length === 1 ? `Waiting on you: ${REASONS[selected[0]]}` : `Waiting on you: ${selected.length} reasons`;
  return (
    <>
      <button className="btn invisible sm" aria-expanded={!!anchor} onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}>
        <FilterIcon size={16} />
        {label}
        <TriangleDownIcon size={16} />
      </button>
      {selected.length > 0 && (
        <button className="btn sm icon invisible" onClick={() => onChange([])} {...tooltip("Clear filter", "label")}>
          <XIcon size={14} />
        </button>
      )}
      {anchor && (
        <SelectMenu
          anchor={anchor}
          title="Show PRs waiting on you for"
          items={items}
          getKey={(r) => r}
          getText={(r) => REASONS[r]}
          renderItem={(r) => (
            <span className="row" style={{ gap: 6 }}>
              {REASONS[r]}
              <span className="counter">{counts.get(r) ?? 0}</span>
            </span>
          )}
          initial={selected}
          multiple
          onApply={(keys) => onChange(keys.filter(isReason))}
          onClose={() => setAnchor(null)}
          filterable={false}
          emptyText="Nothing is waiting on you"
        />
      )}
    </>
  );
}

function ViewAs({ data, me, viewAs, setViewAs }: { data: BoardView | undefined; me: Party; viewAs: Party | null; setViewAs: (p: Party | null) => void }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const list = useMemo(() => people(data, me), [data, me]);
  return (
    <>
      <button className="btn sm" onClick={(e) => setAnchor(anchor ? null : e.currentTarget)} aria-haspopup="true">
        <PersonIcon size={14} /> View as: {viewAs ? viewAs.login : "you"} <TriangleDownIcon size={14} />
      </button>
      {viewAs && (
        <button className="btn sm icon invisible" onClick={() => setViewAs(null)} {...tooltip("View as yourself", "label")}>
          <XIcon size={14} />
        </button>
      )}
      {anchor && (
        <SelectMenu
          anchor={anchor}
          title="View the board as"
          items={list}
          getKey={(p) => p.login}
          getText={(p) => p.login}
          renderItem={(p) => (
            <span className="row" style={{ gap: 6 }}>
              <Avatar src={p.avatarUrl} login={p.login} size={20} />
              {p.login}
            </span>
          )}
          initial={[viewAs?.login ?? me.login]}
          onApply={([login]) => setViewAs(login === me.login ? null : (list.find((p) => p.login === login) ?? null))}
          onClose={() => setAnchor(null)}
        />
      )}
    </>
  );
}

const SHOW_REVIEWED_TIP = 'When another review is active, the PR shows under "Needs your review", not "Waiting on others"';

interface BoardProps {
  /** Each `owner/name`. */
  repos: string[];
  /** The user's search text. */
  q: string;
  /** Controls at the start of the toolbar. */
  filters?: ReactNode;
}

/** A Kanban board of the open pull requests in `repos` matching `q`, by whose turn each one is. */
export function Board({ repos, q, filters }: BoardProps) {
  useStore(minuteTick);
  const boards = useBoards(repos, q);
  const data = useBoardView(boards);
  const { viewer } = useStore(auth);
  const prefs = useStore(settings);
  const [viewAsParty, setViewAs] = useState<Party | null>(null);
  const me = useMemo<Party>(() => ({ login: viewer?.login ?? "", avatarUrl: viewer?.avatarUrl ?? "" }), [viewer?.login, viewer?.avatarUrl]);
  const viewAs = prefs.debugViewAs ? viewAsParty : null;
  const as = viewAs?.login ?? me.login;
  const columns = useMemo(
    () => data && boardColumns(data, me, as, { showReviewed: prefs.boardShowReviewed, sort: prefs.boardSort, dependencyChecks: prefs.boardDependencyChecks }),
    [data, me, as, prefs.boardShowReviewed, prefs.boardSort, prefs.boardDependencyChecks],
  );
  const [params, setParams] = useSearchParams();
  const waiting = useMemo(() => params.getAll("waiting").filter(isReason), [params]);
  const setWaiting = (reasons: Reason[]) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete("waiting");
      for (const r of reasons) next.append("waiting", r);
      return next;
    });
  const shown = useMemo(() => columns && (waiting.length ? filterByReason(columns, waiting) : columns), [columns, waiting]);
  const collapse = (c: (typeof COLUMNS)[number]) => prefs.boardCollapsed.includes(c.id);
  const toggle = (c: (typeof COLUMNS)[number]) =>
    updateSettings({ boardCollapsed: collapse(c) ? prefs.boardCollapsed.filter((id) => id !== c.id) : [...prefs.boardCollapsed, c.id] });
  const [highlight, setHighlight] = useState<Highlight | null>(null);
  useEffect(() => {
    if (!highlight) return;
    const timer = setTimeout(() => setHighlight(null), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [highlight]);
  const findCard = (target: string, number: number) => {
    if (!shown) return false;
    const repo = target.toLowerCase();
    for (const c of COLUMNS) {
      const card = shown[c.id].find((card) => card.item.number === number && card.item.repository.nameWithOwner.toLowerCase() === repo);
      if (!card) continue;
      if (collapse(c)) toggle(c);
      setHighlight({ id: card.item.id });
      return true;
    }
    return false;
  };
  const bodyRef = useRef<HTMLDivElement>(null);
  const top = useDocumentTop(bodyRef);
  const grid = shown ? COLUMNS.map((c) => (collapse(c) ? "minmax(var(--board-strip), max-content)" : "minmax(200px, 1fr)")).join(" ") : undefined;

  return (
    <div className="board">
      <div className="board-toolbar">
        {filters}
        <label className="row board-toggle" {...tooltip(SHOW_REVIEWED_TIP)}>
          <input type="checkbox" checked={prefs.boardShowReviewed} onChange={(e) => updateSettings({ boardShowReviewed: e.target.checked })} />
          Show PRs others are reviewing
        </label>
        {prefs.debugViewAs && <ViewAs data={data} me={me} viewAs={viewAs} setViewAs={setViewAs} />}
        <span className="grow" />
        <Spinner label="Checking for updates" show={boards.some((b) => b.isFetching) && !!data} />
        <WaitingMenu columns={columns} selected={waiting} onChange={setWaiting} />
        <SortMenu />
      </div>
      {boards.map(
        (b) =>
          b.error && (
            <ErrorBanner
              key={b.repo}
              error={`${b.repo}: ${b.error.message}`}
              action={
                <button className="btn sm" onClick={b.refetch}>
                  Retry
                </button>
              }
            />
          ),
      )}
      {boards.map(
        ({ repo, data }) =>
          data &&
          data.total > data.items.length && (
            <div key={repo} className="flash">
              Showing the {data.items.length.toLocaleString()} most recently updated of {data.total.toLocaleString()} open pull requests in {repo}. Narrow the search to see the rest.
            </div>
          ),
      )}
      <FindCard.Provider value={findCard}>
        <div ref={bodyRef} className="board-cols" style={{ "--board-top": `${top}px`, gridTemplateColumns: grid } as CSSProperties}>
          {!repos.length ? (
            <div className="blankslate board-loading">No repositories chosen. Pick some with the Repositories menu, or pin some on the home page.</div>
          ) : shown
            ? COLUMNS.map((c) => <BoardColumn key={c.id} column={c} cards={shown[c.id]} viewer={as} collapsed={collapse(c)} onToggle={() => toggle(c)} highlight={highlight} showRepo={repos.length > 1} />)
            : !boards.some((b) => b.error) && (
                <div className="blankslate board-loading">
                  <Spinner size={20} label="Loading pull requests" />
                </div>
              )}
        </div>
      </FindCard.Provider>
    </div>
  );
}
