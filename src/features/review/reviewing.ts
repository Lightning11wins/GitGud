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

/** A 👀 reaction on a PR description; `user` is null for deleted accounts. */
export interface Eye<U extends { login: string }> {
  user: U | null;
  createdAt: string;
}

/** A submitted or pending review, as `latestReviews` lists them. */
export interface ReviewStamp {
  author: { login: string } | null;
  state: string;
  submittedAt: string | null;
}

/**
 * Who is reviewing a PR, and since when: everyone but its author (`author`, a login) whose 👀 on the
 * description is newer than their latest submitted review.
 */
export function reviewersOf<U extends { login: string }>(eyes: Eye<U>[], latestReviews: ReviewStamp[], author: string | undefined): { user: U; since: string }[] {
  return eyes.flatMap((e) => {
    const user = e.user;
    if (!user || user.login === author) return [];
    const reviewed = latestReviews.find((r) => r.author?.login === user.login && r.state !== "PENDING")?.submittedAt;
    return !reviewed || e.createdAt > reviewed ? [{ user, since: e.createdAt }] : [];
  });
}

/** Reviewers' logins as one phrase, like "alice", "alice and bob", or "alice and 2 others". */
export function reviewerNames(logins: string[]): string {
  if (logins.length <= 2) return logins.join(" and ");
  return `${logins[0]} and ${logins.length - 1} others`;
}
