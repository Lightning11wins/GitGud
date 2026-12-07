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

import { Composer } from "@/features/composer/Composer";
import { addReviewComment, addSingleComment, usePendingReview, type DiffSide, type NewThreadInput } from "./pending";
import "./review.css";

export interface NewThreadFormProps {
  owner: string;
  repo: string;
  number: number;
  pullId: string;
  /** Commit the line numbers refer to; defaults to the PR head. */
  commitId?: string;
  path: string;
  subjectType: "LINE" | "FILE";
  line?: number;
  side?: DiffSide;
  startLine?: number;
  startSide?: DiffSide;
  /** Original code of the selected lines, for the suggestion button. */
  suggestionSource?: string;
  onClose: () => void;
}

/**
 * Comment form for a new review thread. Offers "Add single comment" and "Start a review",
 * or only "Add review comment" while the viewer has a pending review (GitHub rejects
 * single comments then).
 */
export function NewThreadForm(props: NewThreadFormProps) {
  const { owner, repo, number, pullId, commitId, path, subjectType, line, side, startLine, startSide, suggestionSource, onClose } = props;
  const pending = usePendingReview(owner, repo, number);
  const hasPending = !!pending.data;
  const input = (body: string): NewThreadInput => ({ owner, repo, number, pullId, commitId, path, body, subjectType, line, side, startLine, startSide });
  const draftKey = `${owner}/${repo}#${number}:new:${path}:${side ?? ""}:${startLine ?? ""}-${line ?? "file"}`;

  const review = async (body: string) => {
    await addReviewComment(input(body));
    onClose();
  };
  const single = async (body: string) => {
    await addSingleComment(input(body));
    onClose();
  };

  return (
    <div className="new-thread">
      <Composer
        draftKey={draftKey}
        owner={owner}
        repo={repo}
        placeholder="Leave a comment"
        githubUrl={`https://github.com/${owner}/${repo}/pull/${number}`}
        autoFocus
        minRows={3}
        suggestionSource={suggestionSource}
        submitLabel={hasPending ? "Add review comment" : "Start a review"}
        onSubmit={review}
        onCancel={onClose}
        actions={
          hasPending || pending.isLoading
            ? undefined
            : ({ run, submitting, value }) => (
                <button className="btn" disabled={submitting || !value.trim()} onClick={() => run(single)}>
                  Add single comment
                </button>
              )
        }
      />
    </div>
  );
}
