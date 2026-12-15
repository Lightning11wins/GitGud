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

import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { ArrowRightIcon, ChevronRightIcon, GrabberIcon, LockIcon, PinIcon, PlusIcon, GitPullRequestIcon, ProjectIcon, RepoForkedIcon, RepoIcon } from "@primer/octicons-react";
import { mapLimit } from "@/api/client";
import { queryClient } from "@/api/queryClient";
import { auth } from "@/auth/token";
import { Avatar } from "@/components/Avatar";
import { ErrorBanner } from "@/components/ErrorBanner";
import { Spinner } from "@/components/Spinner";
import { BOARD_PATH, repoPath } from "@/lib/githubUrl";
import { useStore } from "@/lib/store";
import { tooltip } from "@/lib/tooltip";
import { useTitle } from "@/lib/useTitle";
import { ownerQueryOptions, useOwner, type OwnerRepo } from "../owner/ownerData";
import { QUEUES, useHomeOwners, useHomeWork, usePinStats, type HomeOwner } from "./homeData";
import { addRow, homePrefs, MAX_PIN_ROWS, PIN_COLUMNS, placePin, removeRow, unpinSlot, updateHomePrefs, type HomePrefs } from "./homePrefs";
import { usePinDrag, type PinDrag } from "./usePinDrag";
import "./home.css";

/** The page that lists a queue's issues and pull requests, given its search as `q`. */
const INBOX_PATH = "/dashboard";
/** Repositories per page of an owner's list. */
const PAGE_SIZE = 500;
const UNDO_MS = 6000;
/** Owners whose repositories load at once in the background. */
const PRELOAD_LIMIT = 2;

type Slots = HomePrefs["slots"];
type StartDrag = (e: PointerEvent, repo: string, from: number) => void;

const repoName = (repo: string) => repo.slice(repo.indexOf("/") + 1);
const repoOwner = (repo: string) => repo.slice(0, repo.indexOf("/"));
const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const setSlots = (slots: Slots) => updateHomePrefs({ slots });

/** The home page: work queue counts, pinned repositories, and every repository of the viewer and their organizations. */
export function Home() {
  useTitle();
  const prefs = useStore(homePrefs);
  const viewer = useStore(auth).viewer;
  const owners = useHomeOwners();
  const work = useHomeWork();
  const slots = prefs.slots;
  const pinned = useMemo(() => slots.filter((s): s is string => !!s), [slots]);
  const stats = usePinStats(pinned);
  const grid = useRef<HTMLDivElement>(null);
  const addRowButton = useRef<HTMLButtonElement>(null);
  const [announcement, announce] = useState("");
  /** The last change that dropped pins, undoable while the pins stay as it left them. */
  const [undo, setUndo] = useState<{ text: string; before: Slots; after: Slots } | null>(null);
  const undoable = undo?.after === slots ? undo : null;
  /** Which control takes focus after the next render: a pinned repo's tile, or "Add row". */
  const focusNext = useRef<string | "add-row" | null>(null);

  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(() => setUndo(null), UNDO_MS);
    return () => clearTimeout(timer);
  }, [undo]);

  useEffect(() => {
    const want = focusNext.current;
    if (!want) return;
    focusNext.current = null;
    const tile = want === "add-row" ? null : grid.current?.querySelector<HTMLElement>(`[data-repo="${CSS.escape(want)}"] a`);
    (tile ?? addRowButton.current)?.focus();
  });

  /** Saves `next`, offering Undo for the pins it drops. */
  const changePins = (next: Slots) => {
    const before = homePrefs.get().slots;
    setSlots(next);
    const gone = before.filter((r): r is string => !!r && !next.includes(r));
    if (gone.length) setUndo({ text: `Unpinned ${gone.map(repoName).join(", ")}`, before, after: next });
  };

  const { drag, ghost, ghostStyle, onPointerDown } = usePinDrag(grid, (d: PinDrag) => {
    const current = homePrefs.get().slots;
    if (d.over >= 0) changePins(placePin(current, d.repo, d.over));
    else if (d.outside && d.from >= 0) changePins(unpinSlot(current, d.from));
  });
  const startDrag = useRef(onPointerDown);
  startDrag.current = onPointerDown;
  const stableStartDrag = useCallback<StartDrag>((e, repo, from) => startDrag.current(e, repo, from), []);

  const onTileKey = (e: KeyboardEvent, repo: string, slot: number) => {
    if (e.ctrlKey || e.metaKey) return;
    if (e.altKey) {
      const step = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -PIN_COLUMNS, ArrowDown: PIN_COLUMNS } as Record<string, number>)[e.key];
      if (step === undefined) return;
      e.preventDefault();
      const to = slot + step;
      if (to < 0 || to >= slots.length) return;
      const other = slots[to];
      focusNext.current = repo;
      setSlots(placePin(slots, repo, to));
      announce(other ? `Swapped ${repoName(repo)} with ${repoName(other)}` : `Moved ${repoName(repo)} to slot ${to + 1} of ${slots.length}`);
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      const next = unpinSlot(slots, slot);
      // An empty slot can't hold focus, so it goes to the nearest pin left.
      const near = next
        .map((r, i) => ({ r, d: Math.abs(i - slot) }))
        .filter((c) => c.r)
        .sort((a, b) => a.d - b.d)[0]?.r;
      focusNext.current = near ?? "add-row";
      changePins(next);
    }
  };

  const togglePin = useCallback((repo: string) => {
    const current = homePrefs.get().slots;
    const at = current.indexOf(repo);
    const free = current.indexOf(null);
    if (at >= 0) setSlots(unpinSlot(current, at));
    else if (free >= 0) setSlots(current.with(free, repo));
  }, []);

  usePreloadOwners(owners.data);

  const ownerList: (Omit<HomeOwner, "total"> & { total?: number })[] =
    owners.data ?? (viewer ? [{ login: viewer.login, name: viewer.name, avatarUrl: viewer.avatarUrl, isOrg: false }] : []);
  const avatars = new Map(ownerList.map((o) => [o.login.toLowerCase(), o.avatarUrl]));
  const open = new Set(prefs.openOwners);
  const allOpen = ownerList.every((o) => open.has(o.login));
  const total = owners.data?.reduce((n, o) => n + o.total, 0);
  const rows = Array.from({ length: slots.length / PIN_COLUMNS }, (_, r) => slots.slice(r * PIN_COLUMNS, (r + 1) * PIN_COLUMNS));
  const canDrag = slots.length > 0;
  const lists = useMemo(
    () => ({ pinned: new Set(pinned), full: !slots.includes(null), reviews: work.data?.reviews ?? {}, canDrag, startDrag: stableStartDrag, togglePin }),
    [pinned, slots, work.data, canDrag, stableStartDrag, togglePin],
  );

  const toggleOwner = useCallback((login: string) => {
    const { openOwners } = homePrefs.get();
    updateHomePrefs({ openOwners: openOwners.includes(login) ? openOwners.filter((o) => o !== login) : [...openOwners, login] });
  }, []);

  const tile = (repo: string, slot: number) => {
    const reviews = work.data?.reviews[repo];
    const prs = stats.data?.[repo];
    return (
      <div key={repo} className={`home-tile home-slot${drag?.from === slot ? " drag-source" : ""}${drag?.over === slot ? " drop-over" : ""}`} data-slot={slot} data-repo={repo}>
        <Link
          className="home-tile-link"
          to={repoPath(repoOwner(repo), repoName(repo))}
          title={repo}
          draggable={false}
          onPointerDown={(e) => {
            // A press on the name only ever opens the repo.
            if (!(e.target as Element).closest(".home-tile-name")) onPointerDown(e, repo, slot);
          }}
          onKeyDown={(e) => onTileKey(e, repo, slot)}
        >
          <Lead>
            <Avatar src={avatars.get(repoOwner(repo).toLowerCase())} size={20} />
          </Lead>
          <span className="home-tile-text">
            <span className="home-tile-name truncate">{repoName(repo)}</span>
            <span className="home-tile-owner truncate">{repoOwner(repo)}</span>
          </span>
          {!!reviews && <ReviewLabel count={reviews} />}
          {!!prs && (
            <span className="home-pr-count" {...tooltip(plural(prs, "open pull request", "open pull requests"))}>
              <GitPullRequestIcon size={16} />
              {prs}
            </span>
          )}
        </Link>
      </div>
    );
  };
  const emptySlot = (slot: number) => (
    <div key={`slot-${slot}`} className={`home-slot home-slot-empty${drag?.over === slot ? " drop-over" : ""}`} data-slot={slot}>
      <span className="truncate">Drag a repository here</span>
    </div>
  );

  return (
    <div className={`home${canDrag ? " can-drag" : ""}`}>
      <h1 className="sr-only">Repositories</h1>
      <nav className="home-queues" aria-label="Your work">
        {QUEUES.map((queue, i) => (
          <Link key={queue.q} className="home-queue" to={`${INBOX_PATH}?q=${encodeURIComponent(queue.q)}`}>
            <span className="counter">{work.data ? work.data.counts[i].toLocaleString() : " "}</span>
            {queue.label}
          </Link>
        ))}
      </nav>
      {work.error && <ErrorBanner error={work.error} action={<RetryButton onClick={() => void work.refetch()} />} />}

      <div className="home-title">
        <h2>Pinned</h2>
        <Link className="btn sm home-board" to={BOARD_PATH} {...tooltip("Open pull requests in your pinned repositories, by whose turn it is")}>
          <ProjectIcon size={16} />
          Board
        </Link>
        <button
          ref={addRowButton}
          className="btn sm home-add-row"
          aria-disabled={rows.length >= MAX_PIN_ROWS || undefined}
          {...tooltip(rows.length >= MAX_PIN_ROWS ? `Up to ${MAX_PIN_ROWS} rows` : null)}
          onClick={() => {
            if (rows.length < MAX_PIN_ROWS) setSlots(addRow(slots));
          }}
        >
          <PlusIcon size={16} />
          Add row
        </button>
      </div>
      {rows.length > 0 && (
        <div ref={grid} className={`home-pins${drag ? " dropping" : ""}`} style={{ "--pin-cols": PIN_COLUMNS } as CSSProperties}>
          {rows.map((row, r) =>
            row.some(Boolean) ? (
              row.map((repo, c) => (repo ? tile(repo, r * PIN_COLUMNS + c) : emptySlot(r * PIN_COLUMNS + c)))
            ) : (
              <div key={`row-${r}`} className="home-row-empty">
                <div className="home-row-merged">
                  Drag repositories here
                  <button
                    className="btn invisible sm"
                    onClick={() => {
                      focusNext.current = "add-row";
                      setSlots(removeRow(slots, r));
                    }}
                  >
                    Remove row
                  </button>
                </div>
                {row.map((_, c) => emptySlot(r * PIN_COLUMNS + c))}
              </div>
            ),
          )}
        </div>
      )}

      <div className="home-title">
        <h2>All repositories</h2>
        {total !== undefined && <span className="counter">{total.toLocaleString()}</span>}
        {owners.isFetching && <Spinner label="Loading organizations" />}
        <button className="btn sm home-expand-all" onClick={() => updateHomePrefs({ openOwners: allOpen ? [] : ownerList.map((o) => o.login) })}>
          {allOpen ? "Collapse all" : "Expand all"}
        </button>
        <div className="btn-group" role="group" aria-label="Order">
          <button className="btn sm" aria-pressed={prefs.sort === "pushed"} onClick={() => updateHomePrefs({ sort: "pushed" })}>
            Last pushed
          </button>
          <button className="btn sm" aria-pressed={prefs.sort === "name"} onClick={() => updateHomePrefs({ sort: "name" })}>
            Name
          </button>
        </div>
      </div>
      {owners.error && <ErrorBanner error={owners.error} action={<RetryButton onClick={() => void owners.refetch()} />} />}
      <div className="box home-owners">
        {ownerList.map((o) => (
          <OwnerSection key={o.login} owner={o} open={open.has(o.login)} onToggle={toggleOwner} sort={prefs.sort} lists={lists} />
        ))}
      </div>

      <p className="home-keys">
        <span>
          <kbd>/</kbd> jump to a repository
        </span>
        {canDrag && (
          <span>
            <kbd>Alt</kbd> with an arrow key moves a focused pin, <kbd>Delete</kbd> unpins it
          </span>
        )}
      </p>

      {drag && (
        <div ref={ghost} className={`home-ghost${drag.outside ? " will-unpin" : ""}`} style={ghostStyle()} aria-hidden="true">
          <Avatar src={avatars.get(repoOwner(drag.repo).toLowerCase())} size={20} />
          <span className="home-tile-text">
            <span className="home-tile-name truncate">{repoName(drag.repo)}</span>
            <span className="home-tile-owner truncate">{drag.outside ? "Release to unpin" : repoOwner(drag.repo)}</span>
          </span>
        </div>
      )}
      <div className="home-toast" role="status" data-shown={!!undoable || undefined}>
        {undoable && (
          <>
            {undoable.text}
            <button
              className="home-toast-undo"
              onClick={() => {
                focusNext.current = undoable.before.find(Boolean) ?? "add-row";
                setSlots(undoable.before);
                setUndo(null);
              }}
            >
              Undo
            </button>
          </>
        )}
      </div>
      <div className="sr-only" role="status">
        {announcement}
      </div>
    </div>
  );
}

/**
 * Loads every owner's repositories in the background, in order, a few at a time, so sections open
 * ready. Expanded sections load at once on their own; a loaded or loading owner is skipped.
 */
function usePreloadOwners(owners: HomeOwner[] | undefined) {
  useEffect(() => {
    if (!owners) return;
    let stopped = false;
    void mapLimit(owners, PRELOAD_LIMIT, async (o) => {
      if (!stopped) await queryClient.prefetchQuery(ownerQueryOptions(o.login));
    });
    return () => {
      stopped = true;
    };
  }, [owners]);
}

function RetryButton({ onClick }: { onClick: () => void }) {
  return (
    <button className="btn sm" onClick={onClick}>
      Retry
    </button>
  );
}

/** A row's leading icon, which turns into a grabber while the row can be dragged and is hovered or focused. */
function Lead({ children }: { children: ReactNode }) {
  return (
    <span className="home-lead">
      {children}
      <GrabberIcon size={16} className="home-grab" />
    </span>
  );
}

function ReviewLabel({ count }: { count: number }) {
  return (
    <span className="label home-review" {...tooltip(`${plural(count, "pull request awaits", "pull requests await")} your review`)}>
      {count} to review
    </span>
  );
}

/** What repository rows need from the page, kept stable so expanded lists don't re-render during a drag. */
interface ListContext {
  pinned: Set<string>;
  /** Whether every pin slot is taken. */
  full: boolean;
  reviews: Record<string, number>;
  canDrag: boolean;
  startDrag: StartDrag;
  togglePin: (repo: string) => void;
}

const OwnerSection = memo(function OwnerSection({
  owner,
  open,
  onToggle,
  sort,
  lists,
}: {
  owner: Omit<HomeOwner, "total"> & { total?: number };
  open: boolean;
  onToggle: (login: string) => void;
  sort: HomePrefs["sort"];
  lists: ListContext;
}) {
  return (
    <section className="home-owner">
      <div className="home-owner-head">
        <button className="home-owner-toggle" aria-expanded={open} onClick={() => onToggle(owner.login)}>
          <ChevronRightIcon size={16} />
          <Avatar src={owner.avatarUrl} size={20} />
          <span className="home-owner-login">{owner.login}</span>
          {owner.name && owner.name !== owner.login && <span className="home-owner-name muted truncate">{owner.name}</span>}
        </button>
        {owner.total !== undefined && (
          <Link className="home-owner-count" to={`/${owner.login}`} {...tooltip(`Open ${owner.login}'s page`)}>
            {plural(owner.total, "repository", "repositories")}
          </Link>
        )}
      </div>
      {open && <OwnerRepos login={owner.login} sort={sort} lists={lists} />}
    </section>
  );
});

function OwnerRepos({ login, sort, lists }: { login: string; sort: HomePrefs["sort"]; lists: ListContext }) {
  const query = useOwner(login);
  const [showArchived, setShowArchived] = useState(false);
  const repos = query.data?.repos;
  const [live, archived] = useMemo(() => {
    const order =
      sort === "name"
        ? (a: OwnerRepo, b: OwnerRepo) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
        : (a: OwnerRepo, b: OwnerRepo) => (b.pushedAt ?? "").localeCompare(a.pushedAt ?? "");
    const sorted = [...(repos ?? [])].sort(order);
    return [sorted.filter((r) => !r.isArchived), sorted.filter((r) => r.isArchived)];
  }, [repos, sort]);

  return (
    <div className="home-owner-body">
      {query.error && <ErrorBanner error={query.error} action={<RetryButton onClick={() => void query.refetch()} />} />}
      {query.data && !query.data.repos.length && <div className="muted home-owner-empty">No repositories.</div>}
      <RepoNames login={login} repos={live} lists={lists} />
      {(!query.data || !query.data.complete) && !query.error && (
        <div className="home-owner-loading">
          <Spinner label="Loading repositories" />
        </div>
      )}
      {archived.length > 0 && (
        <>
          <button className="home-archived-toggle" aria-expanded={showArchived} onClick={() => setShowArchived(!showArchived)}>
            <ChevronRightIcon size={12} />
            {archived.length.toLocaleString()} archived
          </button>
          {showArchived && <RepoNames login={login} repos={archived} lists={lists} archived />}
        </>
      )}
      <Link className="home-owner-page" to={`/${login}`}>
        Open {login}'s page
        <ArrowRightIcon size={12} />
      </Link>
    </div>
  );
}

/** Repository names in columns, a page at a time. */
function RepoNames({ login, repos, lists, archived }: { login: string; repos: OwnerRepo[]; lists: ListContext; archived?: boolean }) {
  const [page, setPage] = useState(0);
  const pages = Math.ceil(repos.length / PAGE_SIZE);
  const shown = Math.min(page, Math.max(pages - 1, 0));
  if (!repos.length) return null;
  return (
    <>
      <div className={`home-names${archived ? " archived" : ""}`}>
        {repos.slice(shown * PAGE_SIZE, (shown + 1) * PAGE_SIZE).map((r) => (
          <RepoItem key={r.name} owner={login} repo={r} lists={lists} />
        ))}
      </div>
      {pages > 1 && (
        <nav className="home-pager" aria-label={`Pages of ${login}'s ${archived ? "archived " : ""}repositories`}>
          {Array.from({ length: pages }, (_, i) => (
            <button key={i} className="btn sm" aria-current={i === shown ? "page" : undefined} onClick={() => setPage(i)}>
              {i + 1}
            </button>
          ))}
        </nav>
      )}
    </>
  );
}

function RepoItem({ owner, repo, lists }: { owner: string; repo: OwnerRepo; lists: ListContext }) {
  const key = `${owner}/${repo.name}`;
  const pinned = lists.pinned.has(key);
  const blocked = !pinned && lists.full;
  const reviews = lists.reviews[key];
  const label = blocked ? "No empty pin slots" : `${pinned ? "Unpin" : "Pin"} ${key}`;
  const kind = [repo.visibility === "PUBLIC" ? "Public" : "Private", repo.isFork && "fork", repo.isArchived && "archived"].filter(Boolean).join(" ");
  return (
    <div className="home-repo">
      <Link
        className="home-repo-link"
        to={repoPath(owner, repo.name)}
        title={`${key} (${kind})`}
        draggable={false}
        onPointerDown={lists.canDrag ? (e) => lists.startDrag(e, key, -1) : undefined}
      >
        <Lead>{repo.visibility !== "PUBLIC" ? <LockIcon size={16} className="home-mark" /> : repo.isFork ? <RepoForkedIcon size={16} className="home-mark" /> : <RepoIcon size={16} />}</Lead>
        <span className="home-repo-name truncate">{repo.name}</span>
        {!!reviews && <ReviewLabel count={reviews} />}
      </Link>
      <button
        className="home-pin"
        aria-pressed={pinned}
        aria-disabled={blocked || undefined}
        // No tooltip: it would cover the pin button of the repository below while the pointer moves down the list.
        aria-label={label}
        onClick={() => {
          if (!blocked) lists.togglePin(key);
        }}
      >
        <PinIcon size={16} />
      </button>
    </div>
  );
}
