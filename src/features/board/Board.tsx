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

import { createContext, Fragment, memo, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { Link } from "react-router";
import { useVirtualizer } from "@tanstack/react-virtual";
import { EyeIcon, GitPullRequestIcon, PersonIcon, SortDescIcon, TriangleDownIcon, XIcon } from "@primer/octicons-react";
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
import { useBoard, type BoardData } from "./data";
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
export function boardColumns(data: BoardData, me: Party, viewer: string, { showReviewed, sort, dependencyChecks }: ColumnOptions): Record<Column, Card[]> {
  const out = Object.fromEntries(COLUMNS.map((c) => [c.id, [] as Card[]])) as Record<Column, Card[]>;
  for (const item of data.items) {
    const f = data.facts[item.id];
    if (!f || item.state !== "OPEN") continue;
    const facts = { ...f, isDraft: item.isDraft ?? f.isDraft };
    const waits = waitsOf(facts, me, dependencyChecks);
    const placement = place(facts, waits, viewer, { showReviewed, teamMembers: data.teams });
    if (!placement) continue;
    out[placement.column].push({ item, waits, placement });
  }
  for (const cards of Object.values(out)) {
    const dir = sort === "longest" ? 1 : -1;
    cards.sort((a, b) => +!!a.placement.othersReviewing.length - +!!b.placement.othersReviewing.length || dir * a.placement.since.localeCompare(b.placement.since));
  }
  return out;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function reasonText(w: Wait): string {
  const texts: Record<Reason, string> = {
    draft: "Draft",
    "review-requested": "Review requested",
    reviewing: "Reviewing",
    threads: `${plural(w.count ?? 1, "unresolved thread", "unresolved threads")}`,
    replies: `${plural(w.count ?? 1, "reply", "replies")} to answer`,
    "changes-requested": "Changes requested",
    "re-review": "Updated since changes requested",
    "checks-failing": "Checks failing",
    conflicts: "Merge conflicts",
    dependencies: "Waiting on a dependency",
    approved: "Approved, not merged",
    "needs-approval": "Needs more approvals",
    "needs-reviewer": "Needs a reviewer",
    author: "Next step is the author's",
  };
  return texts[w.reason];
}

/** How long ago `since` was, briefly, like "3d". */
function waitedFor(since: string, now = Date.now()): string {
  const min = Math.max(0, Math.round((now - Date.parse(since)) / 60_000));
  if (min < 60) return `${min}m`;
  if (min < 60 * 24) return `${Math.round(min / 60)}h`;
  return `${Math.round(min / 60 / 24)}d`;
}

/** Waits grouped by party, so each party gets one line. Party-less waits share a line. */
function byParty(waits: Wait[]): { party: Party | null; waits: Wait[] }[] {
  const groups = new Map<string, { party: Party | null; waits: Wait[] }>();
  for (const w of waits) {
    const key = w.party?.login ?? "";
    const g = groups.get(key);
    if (g) g.waits.push(w);
    else groups.set(key, { party: w.party, waits: [w] });
  }
  return [...groups.values()];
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

const BoardCard = memo(function BoardCard({ card, viewer, column, highlighted }: { card: Card; viewer: string; column: Column; highlighted: boolean }) {
  const { item, waits, placement } = card;
  const groups = byParty(column === "drafts" ? [] : waits);
  return (
    <div className="board-card" data-highlight={highlighted || undefined}>
      <Link className="board-card-title" to={itemPath(item)} data-row-link>
        <TitleText text={item.title} />
      </Link>
      <div className="board-card-meta muted">
        <span>#{item.number}</span>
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
          {groups.slice(0, MAX_PARTIES).map((g) => (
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
          {groups.length > MAX_PARTIES && <li className="muted board-wait">and {groups.length - MAX_PARTIES} more</li>}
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
}

function BoardColumn({ column, cards, viewer, collapsed, onToggle, highlight }: BoardColumnProps) {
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
                  <BoardCard card={cards[v.index]} viewer={viewer} column={column.id} highlighted={v.index === index} />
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
function people(data: BoardData | undefined, me: Party): Party[] {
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

function ViewAs({ data, me, viewAs, setViewAs }: { data: BoardData | undefined; me: Party; viewAs: Party | null; setViewAs: (p: Party | null) => void }) {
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

/** A Kanban board of a repo's open pull requests matching the user's search text `q`, by whose turn each one is. */
export function Board({ owner, repo, q }: { owner: string; repo: string; q: string }) {
  useStore(minuteTick);
  const board = useBoard(owner, repo, q);
  const { viewer } = useStore(auth);
  const prefs = useStore(settings);
  const [viewAsParty, setViewAs] = useState<Party | null>(null);
  const me = useMemo<Party>(() => ({ login: viewer?.login ?? "", avatarUrl: viewer?.avatarUrl ?? "" }), [viewer?.login, viewer?.avatarUrl]);
  const viewAs = prefs.debugViewAs ? viewAsParty : null;
  const as = viewAs?.login ?? me.login;
  const data = board.data;
  const columns = useMemo(
    () => data && boardColumns(data, me, as, { showReviewed: prefs.boardShowReviewed, sort: prefs.boardSort, dependencyChecks: prefs.boardDependencyChecks }),
    [data, me, as, prefs.boardShowReviewed, prefs.boardSort, prefs.boardDependencyChecks],
  );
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
    if (!columns || target.toLowerCase() !== `${owner}/${repo}`.toLowerCase()) return false;
    for (const c of COLUMNS) {
      const card = columns[c.id].find((card) => card.item.number === number);
      if (!card) continue;
      if (collapse(c)) toggle(c);
      setHighlight({ id: card.item.id });
      return true;
    }
    return false;
  };
  const bodyRef = useRef<HTMLDivElement>(null);
  const top = useDocumentTop(bodyRef);
  const grid = columns ? COLUMNS.map((c) => (collapse(c) ? "minmax(var(--board-strip), max-content)" : "minmax(200px, 1fr)")).join(" ") : undefined;

  return (
    <div className="board">
      <div className="board-toolbar">
        <label className="row board-toggle" {...tooltip(SHOW_REVIEWED_TIP)}>
          <input type="checkbox" checked={prefs.boardShowReviewed} onChange={(e) => updateSettings({ boardShowReviewed: e.target.checked })} />
          Show PRs others are reviewing
        </label>
        {prefs.debugViewAs && <ViewAs data={data} me={me} viewAs={viewAs} setViewAs={setViewAs} />}
        <span className="grow" />
        <Spinner label="Checking for updates" show={board.isFetching && !!data} />
        <SortMenu />
      </div>
      {board.error && (
        <ErrorBanner
          error={board.error}
          action={
            <button className="btn sm" onClick={() => void board.refetch()}>
              Retry
            </button>
          }
        />
      )}
      {data && data.total > data.items.length && (
        <div className="flash">
          Showing the {data.items.length.toLocaleString()} most recently updated of {data.total.toLocaleString()} open pull requests. Narrow the search to see the rest.
        </div>
      )}
      <FindCard.Provider value={findCard}>
        <div ref={bodyRef} className="board-cols" style={{ "--board-top": `${top}px`, gridTemplateColumns: grid } as CSSProperties}>
          {columns
            ? COLUMNS.map((c) => <BoardColumn key={c.id} column={c} cards={columns[c.id]} viewer={as} collapsed={collapse(c)} onToggle={() => toggle(c)} highlight={highlight} />)
            : !board.error && (
                <div className="blankslate board-loading">
                  <Spinner size={20} label="Loading pull requests" />
                </div>
              )}
        </div>
      </FindCard.Provider>
    </div>
  );
}
