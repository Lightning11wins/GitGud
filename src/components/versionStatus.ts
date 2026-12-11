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

import { useQuery } from "@tanstack/react-query";
import { gql } from "@/api/client";
import { keys } from "@/api/keys";
import { gqlQuery } from "@/api/operation";

const REPO = `repository(owner: "Lightning11wins", name: "gitgud")`;

const RELEASE_QUERY = gqlQuery("GitGudRelease", "$sha: GitObjectID!", `${REPO} { latestRelease { tagName } object(oid: $sha) { oid } }`);

const COMPARISON_QUERY = gqlQuery(
  "GitGudComparison",
  "$tag: String!, $sha: String!",
  `${REPO} { ref(qualifiedName: $tag) { compare(headRef: $sha) { status aheadBy behindBy } } }`,
);

export interface Build {
  version: string;
  /** The build's commit is its version's release tag. */
  release: boolean;
  sha: string;
}

export interface ReleaseInfo {
  /** The latest release's tag, or null if there is none. */
  latest: string | null;
  /** GitHub has the build's commit. */
  published: boolean;
}

export interface Comparison {
  status: "IDENTICAL" | "AHEAD" | "BEHIND" | "DIVERGED";
  aheadBy: number;
  behindBy: number;
}

const commits = (n: number) => `${n} ${n === 1 ? "commit" : "commits"}`;

/** The note after the build's version, like "(latest: v0.1.2)", or "" while it's unknown. */
export function versionNote(build: Build, release: ReleaseInfo | undefined, comparison: Comparison | undefined): string {
  const latest = release?.latest;
  if (!latest) return "";
  if (build.release) return latest === `v${build.version}` ? "(latest)" : `(latest: ${latest})`;
  if (!release.published) return "(unpublished build)";
  switch (comparison?.status) {
    case "IDENTICAL":
      return "(latest)";
    case "AHEAD":
      return `(${commits(comparison.aheadBy)} ahead of latest)`;
    case "BEHIND":
      return `(latest: ${latest}, ${commits(comparison.behindBy)} behind)`;
    case "DIVERGED":
      return `(latest: ${latest}, ${commits(comparison.behindBy)} behind, ${comparison.aheadBy} ahead)`;
    default:
      return "";
  }
}

/**
 * The build's version note (see `versionNote`), and whether GitHub has its commit (undefined while
 * unknown). A commit's comparison with a release never changes, so it loads once per new release.
 */
export function useVersionStatus(build: Build): { note: string; published: boolean | undefined } {
  const release = useQuery({
    queryKey: keys.gitgudRelease(build.sha),
    queryFn: async (): Promise<ReleaseInfo> => {
      type Data = { repository: { latestRelease: { tagName: string } | null; object: { oid: string } | null } };
      const { repository: r } = await gql<Data>(RELEASE_QUERY, { sha: build.sha });
      return { latest: r.latestRelease?.tagName ?? null, published: r.object !== null };
    },
  });
  const latest = release.data?.latest;
  const comparison = useQuery({
    queryKey: keys.gitgudComparison(latest ?? "", build.sha),
    queryFn: async (): Promise<Comparison> => {
      type Data = { repository: { ref: { compare: Comparison } | null } };
      const { repository: r } = await gql<Data>(COMPARISON_QUERY, { tag: `refs/tags/${latest}`, sha: build.sha });
      if (!r.ref) throw new Error(`Failed to compare ${build.sha} with ${latest}: the tag is missing`);
      return r.ref.compare;
    },
    enabled: !!latest && !build.release && release.data?.published,
    staleTime: Infinity,
  });
  return { note: versionNote(build, release.data, comparison.data), published: release.data?.published };
}
