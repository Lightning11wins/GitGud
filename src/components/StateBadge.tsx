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

import { GitMergeIcon, GitPullRequestClosedIcon, GitPullRequestDraftIcon, GitPullRequestIcon, IssueClosedIcon, IssueOpenedIcon, SkipIcon } from "@primer/octicons-react";
import type { IssueStateReason } from "@/api/types";
import { tooltip } from "@/lib/tooltip";

export interface StateInfo {
  kind: "issue" | "pull";
  state: string;
  stateReason?: IssueStateReason;
  isDraft?: boolean;
}

/** Every icon `stateStyle` returns. */
export const STATE_ICONS = [GitMergeIcon, GitPullRequestClosedIcon, GitPullRequestDraftIcon, GitPullRequestIcon, IssueClosedIcon, IssueOpenedIcon, SkipIcon];

/** Icon, color class, and text for an issue/PR state, matching GitHub's conventions. */
export function stateStyle({ kind, state, stateReason, isDraft }: StateInfo) {
  if (kind === "pull") {
    if (state === "MERGED") return { Icon: GitMergeIcon, cls: "merged", text: "Merged", color: "var(--done)" };
    if (state === "CLOSED") return { Icon: GitPullRequestClosedIcon, cls: "closed", text: "Closed", color: "var(--danger)" };
    if (isDraft) return { Icon: GitPullRequestDraftIcon, cls: "draft", text: "Draft", color: "var(--fg-muted)" };
    return { Icon: GitPullRequestIcon, cls: "open", text: "Open", color: "var(--success)" };
  }
  if (state === "CLOSED") {
    if (stateReason === "NOT_PLANNED" || stateReason === "DUPLICATE")
      return { Icon: SkipIcon, cls: "not-planned", text: stateReason === "DUPLICATE" ? "Duplicate" : "Not planned", color: "var(--fg-muted)" };
    return { Icon: IssueClosedIcon, cls: "completed", text: "Closed", color: "var(--done)" };
  }
  return { Icon: IssueOpenedIcon, cls: "open", text: "Open", color: "var(--success)" };
}

export function StateBadge(props: StateInfo & { small?: boolean }) {
  const { Icon, cls, text } = stateStyle(props);
  return (
    <span className={`state-badge ${cls} ${props.small ? "sm" : ""}`}>
      <Icon size={props.small ? 12 : 16} />
      {text}
    </span>
  );
}

export function StateIcon(props: StateInfo & { size?: number }) {
  const { Icon, color, text } = stateStyle(props);
  return (
    <span style={{ color, display: "inline-flex" }} role="img" {...tooltip(text, "label")}>
      <Icon size={props.size ?? 16} />
    </span>
  );
}
