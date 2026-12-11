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

import { CheckIcon, ChevronDownIcon, ChevronUpIcon, CommentIcon, DotFillIcon, EyeIcon, FileDiffIcon, GearIcon, PeopleIcon, SyncIcon } from "@primer/octicons-react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Avatar } from "@/components/Avatar";
import { ErrorBanner } from "@/components/ErrorBanner";
import { SelectMenu } from "@/components/SelectMenu";
import { canTriage } from "@/api/types";
import { auth } from "@/auth/token";
import { usePendingReview, setReviewing } from "@/features/review/pending";
import { reviewerNames, reviewersOf } from "@/features/review/reviewing";
import { useStore } from "@/lib/store";
import { formatRelative, minuteTick } from "@/lib/time";
import {
  fetchReviewerCandidates,
  patchPull,
  refreshPull,
  removeReviewRequests,
  requestReviews,
  reviewerCandidatesKey,
  setDraft,
  type Candidate,
  type PullMeta,
  type Reviewer,
  type ReviewState,
} from "./api";
import { tooltip } from "@/lib/tooltip";

interface Props {
  pull: PullMeta;
  owner: string;
  repo: string;
}

interface Row {
  key: string;
  name: string;
  avatarUrl: string | null;
  url: string;
  requested: boolean;
  state?: ReviewState;
  /** User id or team id for re-requesting. */
  id?: string;
  isTeam: boolean;
  /** The reviewer lacks write access, so their review doesn't count toward merging. */
  readOnly: boolean;
  /** When they started the review they're working on. */
  reviewingSince?: string;
}

function reviewerKey(r: Reviewer): string {
  return r.__typename === "Team" ? r.combinedSlug : r.login;
}

function buildRows(pull: PullMeta, reviewing: ReturnType<typeof pullReviewers>): Row[] {
  const rows = new Map<string, Row>();
  for (const review of pull.latestReviews.nodes) {
    const a = review.author;
    if (!a || review.state === "PENDING" || a.login === pull.author?.login) continue;
    rows.set(a.login, { key: a.login, name: a.login, avatarUrl: a.avatarUrl, url: a.url, requested: false, state: review.state, id: a.id, isTeam: false, readOnly: review.authorCanPushToRepository === false });
  }
  for (const { requestedReviewer: r } of pull.reviewRequests.nodes) {
    if (!r) continue;
    const key = reviewerKey(r);
    const prev = rows.get(key);
    rows.set(key, {
      key,
      name: r.__typename === "Team" ? r.combinedSlug : r.login,
      avatarUrl: r.avatarUrl,
      url: r.url,
      requested: true,
      state: prev?.state,
      id: r.id,
      isTeam: r.__typename === "Team",
      readOnly: prev?.readOnly ?? false,
    });
  }
  for (const { user, since } of reviewing) {
    const prev = rows.get(user.login);
    rows.set(user.login, prev ? { ...prev, reviewingSince: since } : { key: user.login, name: user.login, avatarUrl: user.avatarUrl, url: user.url, requested: false, isTeam: false, readOnly: false, reviewingSince: since });
  }
  return [...rows.values()];
}

/** Who is reviewing the PR, and since when. */
export function pullReviewers(pull: PullMeta) {
  return reviewersOf(pull.eyes?.nodes ?? [], pull.latestReviews.nodes, pull.author?.login);
}

function rowTitle(row: Row): string {
  if (row.reviewingSince) return `Started reviewing ${formatRelative(new Date(row.reviewingSince))}`;
  return row.requested ? "Awaiting requested review" : STATE_TITLE[row.state ?? ""];
}

function StateIcon({ row }: { row: Row }) {
  if (row.reviewingSince) return <EyeIcon className="review-state reviewing" aria-label="Reviewing" />;
  if (row.requested) return <DotFillIcon className="review-state pending" aria-label="Awaiting requested review" />;
  if (row.state === "APPROVED") return <CheckIcon className="review-state approved" aria-label="Approved these changes" />;
  if (row.state === "CHANGES_REQUESTED") return <FileDiffIcon className="review-state changes" aria-label="Requested changes" />;
  return <CommentIcon className="review-state muted" aria-label="Left review comments" />;
}

const STATE_TITLE: Record<string, string> = {
  APPROVED: "Approved these changes",
  CHANGES_REQUESTED: "Requested changes",
  COMMENTED: "Left review comments",
  DISMISSED: "Review dismissed",
};

/** The PR sidebar's Reviewers section: requested reviewers, their latest review state, and the request picker. */
export function Reviewers({ pull, owner, repo }: Props) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [error, setError] = useState<unknown>(null);
  // GitHub lets triagers change review requests on closed and merged PRs too.
  const editable = canTriage(pull.repository.viewerPermission);
  const candidates = useQuery({
    queryKey: reviewerCandidatesKey(owner, repo),
    queryFn: () => fetchReviewerCandidates(owner, repo),
    enabled: !!anchor,
    staleTime: 5 * 60_000,
  });
  const [readOnlyOpen, setReadOnlyOpen] = useState(true);
  useStore(minuteTick);
  const reviewing = pullReviewers(pull);
  const rows = buildRows(pull, reviewing);
  const counted = rows.filter((r) => !r.readOnly);
  const readOnly = rows.filter((r) => r.readOnly);
  const requested = pull.reviewRequests.nodes.map((n) => n.requestedReviewer).filter((r): r is Reviewer => !!r);

  const apply = async (selected: string[]) => {
    const before = new Set(requested.map((r) => r.id));
    const after = new Set(selected);
    const all = candidates.data ?? [];
    const byId = new Map(all.map((c) => [c.id, c]));
    const added = selected.filter((id) => !before.has(id)).map((id) => byId.get(id)).filter((c): c is Candidate => !!c);
    const removed = requested.filter((r) => !after.has(r.id));
    setError(null);
    const release = patchPull(owner, repo, pull.number, {
      reviewRequests: {
        nodes: [
          ...pull.reviewRequests.nodes.filter((n) => n.requestedReviewer && after.has(n.requestedReviewer.id)),
          ...added.map((c) => ({ requestedReviewer: candidateToReviewer(c) })),
        ],
      },
    });
    try {
      const users = added.filter((c) => c.kind === "user").map((c) => c.id);
      const teams = added.filter((c) => c.kind === "team").map((c) => c.id);
      if (users.length || teams.length) await requestReviews(pull.id, users, teams);
      if (removed.length) {
        const logins = removed.filter((r) => r.__typename !== "Team").map((r) => (r as { login: string }).login);
        const slugs = removed.flatMap((r) => (r.__typename === "Team" ? [r.slug] : []));
        await removeReviewRequests(owner, repo, pull.number, logins, slugs);
      }
    } catch (e) {
      release();
      setError(e);
    }
    refreshPull(owner, repo, pull.number);
  };

  const rerequest = async (row: Row, id: string) => {
    setError(null);
    try {
      await requestReviews(pull.id, row.isTeam ? [] : [id], row.isTeam ? [id] : []);
    } catch (e) {
      setError(e);
    }
    refreshPull(owner, repo, pull.number);
  };

  return (
    <section className="sidebar-section">
      <h3 className="sidebar-title row">
        <span className="grow">Reviewers</span>
        {editable && (
          <button className="btn invisible xs icon" {...tooltip("Request reviewers", "label")} onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}>
            <GearIcon />
          </button>
        )}
      </h3>
      {rows.length === 0 ? (
        <div className="muted sidebar-empty">No reviews</div>
      ) : (
        counted.length > 0 && <ReviewerList rows={counted} editable={editable} onRerequest={rerequest} />
      )}
      {readOnly.length > 0 && (
        <>
          <button
            className="btn invisible xs pull-reviewers-toggle"
            {...tooltip("These reviewers don't have write access to the repository.")}
            aria-expanded={readOnlyOpen}
            onClick={() => setReadOnlyOpen(!readOnlyOpen)}
          >
            <span className="grow">Can't approve or block merging</span>
            {readOnlyOpen ? <ChevronUpIcon /> : <ChevronDownIcon />}
          </button>
          {readOnlyOpen && <ReviewerList rows={readOnly} editable={editable} onRerequest={rerequest} />}
        </>
      )}
      {error != null && <ErrorBanner error={error} />}
      {pull.state === "OPEN" && !pull.viewerDidAuthor && <MarkReviewing pull={pull} owner={owner} repo={repo} reviewing={reviewing} />}
      {pull.state === "OPEN" && !pull.isDraft && pull.viewerCanUpdate && <ConvertToDraft pull={pull} owner={owner} repo={repo} />}
      {anchor && (
        <SelectMenu<Candidate>
          anchor={anchor}
          title="Request up to 15 reviewers"
          items={candidates.data?.filter((c) => c.kind === "team" || c.login !== pull.author?.login)}
          error={candidates.error ? "Failed to load reviewers" : undefined}
          getKey={(c) => c.id}
          getText={(c) => (c.kind === "user" ? `${c.login} ${c.name ?? ""}` : `${c.combinedSlug} ${c.name}`)}
          renderItem={(c) => (
            <>
              {c.kind === "team" && !c.avatarUrl ? <PeopleIcon size={20} /> : <Avatar src={c.avatarUrl} size={20} />}
              <span className="truncate">
                <strong>{c.kind === "user" ? c.login : c.combinedSlug}</strong> <span className="muted">{c.name}</span>
              </span>
            </>
          )}
          initial={requested.map((r) => r.id)}
          multiple
          onApply={apply}
          onClose={() => setAnchor(null)}
        />
      )}
      {candidates.error != null && anchor && <ErrorBanner error={candidates.error} />}
    </section>
  );
}

function ReviewerList({ rows, editable, onRerequest }: { rows: Row[]; editable: boolean; onRerequest: (row: Row, id: string) => void }) {
  return (
    <ul className="sidebar-list">
      {rows.map((row) => (
        <li key={row.key} className="row" {...tooltip(rowTitle(row))}>
          {row.isTeam && !row.avatarUrl ? <PeopleIcon size={20} /> : <Avatar src={row.avatarUrl} size={20} login={row.name} />}
          <a className="grow truncate sidebar-user" href={row.url} target="_blank" rel="noopener noreferrer">
            {row.name}
          </a>
          {editable && !row.requested && row.id && (
            <button
              className="btn invisible xs icon"
              {...tooltip(`Re-request review from ${row.name}`, "label")}
              onClick={() => onRerequest(row, row.id!)}
            >
              <SyncIcon size={14} />
            </button>
          )}
          <StateIcon row={row} />
        </li>
      ))}
    </ul>
  );
}

function candidateToReviewer(c: Candidate): Reviewer {
  return c.kind === "user"
    ? { __typename: "User", id: c.id, login: c.login, avatarUrl: c.avatarUrl, url: `https://github.com/${c.login}` }
    : { __typename: "Team", id: c.id, name: c.name, slug: c.slug, combinedSlug: c.combinedSlug, url: "", avatarUrl: c.avatarUrl };
}

/**
 * Lets the viewer mark themselves as reviewing, or stop, while they have no pending review. A pending
 * review marks them on its own.
 */
function MarkReviewing({ pull, owner, repo, reviewing }: Props & { reviewing: ReturnType<typeof pullReviewers> }) {
  const viewer = useStore(auth).viewer;
  const pending = usePendingReview(owner, repo, pull.number);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  if (!viewer || pending.data !== null) return null;
  const marked = reviewing.some((r) => r.user.login === viewer.login);
  return (
    <div className="pull-sidebar-note muted">
      <button
        className="pull-link-button"
        disabled={busy}
        {...tooltip(marked ? "Remove your 👀 from the description" : "Add 👀 to the description, so others see you're reviewing")}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await setReviewing(owner, repo, pull.number, pull.id, !marked);
          } catch (e) {
            setError(e);
            refreshPull(owner, repo, pull.number);
          }
          setBusy(false);
        }}
      >
        {marked ? "Stop reviewing" : "Mark as reviewing"}
      </button>
      {error != null && <ErrorBanner error={error} />}
    </div>
  );
}

/**
 * Who else is reviewing the PR, for the Files changed toolbar, so the viewer doesn't duplicate their
 * work. Shows until the viewer starts a review of their own or marks themselves as reviewing.
 */
export function ReviewingNote({ pull, owner, repo }: Props) {
  useStore(minuteTick);
  const viewer = useStore(auth).viewer;
  const pending = usePendingReview(owner, repo, pull.number);
  const reviewing = pullReviewers(pull);
  if (!viewer || pull.state !== "OPEN" || pull.viewerDidAuthor || pending.data !== null) return null;
  if (!reviewing.length || reviewing.some((r) => r.user.login === viewer.login)) return null;
  const logins = reviewing.map((r) => r.user.login);
  const text = reviewing.length === 1 ? `${logins[0]} started reviewing ${formatRelative(new Date(reviewing[0].since))}` : `${reviewerNames(logins)} are reviewing`;
  const details = reviewing.map((r) => `${r.user.login} started reviewing ${formatRelative(new Date(r.since))}`).join("\n");
  return (
    <span className="pull-reviewing-note truncate" {...tooltip(details === text ? null : details)}>
      <EyeIcon size={12} verticalAlign="middle" /> {text}
    </span>
  );
}

function ConvertToDraft({ pull, owner, repo }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <div className="pull-sidebar-note muted">
      Still in progress?{" "}
      <button
        className="pull-link-button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await setDraft(pull.id, true);
            patchPull(owner, repo, pull.number, { isDraft: true });
            await refreshPull(owner, repo, pull.number);
          } catch (e) {
            setError(e);
          }
          setBusy(false);
        }}
      >
        {busy ? "Converting..." : "Convert to draft"}
      </button>
      {error != null && <ErrorBanner error={error} />}
    </div>
  );
}
