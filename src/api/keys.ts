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

import type { QueryKey } from "@tanstack/react-query";

/** Query keys shared across features. Invalidate these after mutations. */
export const keys = {
  viewer: () => ["viewer"] as const,
  /** Organizations the viewer belongs to. */
  viewerOrgs: () => ["viewer-orgs"] as const,
  dashboard: (section: string) => ["dashboard", section] as const,
  owner: (login: string) => ["owner", login] as const,
  repoList: (owner: string, repo: string, query: string) => ["repo-list", owner, repo, query] as const,
  /** Prefix of every `repoList` key of a repo. */
  repoLists: (owner: string, repo: string) => ["repo-list", owner, repo] as const,
  /** Check summaries for the pull requests in the list at `list`. */
  listExtras: (list: QueryKey) => ["list-extras", ...list] as const,
  repoMeta: (owner: string, repo: string) => ["repo", owner, repo] as const,
  /** Repo header and open/closed counts for the list filter `base`. */
  repoCounts: (owner: string, repo: string, base: string) => ["repo-header", owner, repo, base] as const,
  /** The viewer's branches pushed in the last hour that have no pull request. */
  recentPushes: (owner: string, repo: string) => ["recent-pushes", owner, repo] as const,
  issue: (owner: string, repo: string, number: number) => ["issue", owner, repo, number] as const,
  pull: (owner: string, repo: string, number: number) => ["pull", owner, repo, number] as const,
  /** An issue or PR's header, for references to it in markdown. */
  reference: (owner: string, repo: string, number: number) => ["reference", owner, repo, number] as const,
  timeline: (owner: string, repo: string, number: number) => ["timeline", owner, repo, number] as const,
  reviewThreads: (owner: string, repo: string, number: number) => ["review-threads", owner, repo, number] as const,
  pullFiles: (owner: string, repo: string, number: number) => ["pull-files", owner, repo, number] as const,
  pendingReview: (owner: string, repo: string, number: number) => ["pending-review", owner, repo, number] as const,
  commits: (owner: string, repo: string, number: number) => ["commits", owner, repo, number] as const,
  checks: (owner: string, repo: string, ref: string) => ["checks", owner, repo, ref] as const,
  signature: (owner: string, repo: string, oid: string) => ["signature", owner, repo, oid] as const,
  labels: (owner: string, repo: string) => ["labels", owner, repo] as const,
  assignable: (owner: string, repo: string) => ["assignable", owner, repo] as const,
  milestones: (owner: string, repo: string) => ["milestones", owner, repo] as const,
  /** The jump box's GitHub search for `text`, scoped to the repo the user is in. */
  jump: (repo: { owner: string; repo: string } | null, text: string) => ["jump", repo?.owner, repo?.repo, text] as const,
  /** GitGud's latest release, and whether GitHub has the commit `sha`. */
  gitgudRelease: (sha: string) => ["gitgud-release", sha] as const,
  /** How the commit `sha` compares with GitGud's release `tag`. */
  gitgudComparison: (tag: string, sha: string) => ["gitgud-comparison", tag, sha] as const,
};
