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

import { CheckIcon, EyeIcon, FileDiffIcon, XIcon } from "@primer/octicons-react";
import { memo } from "react";
import type { ReviewThread } from "@/api/types";
import { Avatar } from "@/components/Avatar";
import { RelativeTime } from "@/components/RelativeTime";
import { ReviewThreadView } from "@/features/review/ReviewThread";
import { BotBadge } from "./BotBadge";
import { CommentCard } from "./CommentCard";
import type { TimelineActions } from "./TimelineRow";
import { reviewAnchor } from "./rows";
import type { ReviewItem as Review } from "./types";

const STATE: Record<Review["state"], { verb: string; tone: string; Icon: typeof CheckIcon }> = {
  APPROVED: { verb: "approved these changes", tone: "success-solid", Icon: CheckIcon },
  CHANGES_REQUESTED: { verb: "requested changes", tone: "danger-solid", Icon: FileDiffIcon },
  COMMENTED: { verb: "reviewed", tone: "", Icon: EyeIcon },
  DISMISSED: { verb: "left a review that was dismissed", tone: "", Icon: XIcon },
  PENDING: { verb: "started a review", tone: "", Icon: EyeIcon },
};

/** A submitted review: state line, optional body, then the threads it started. */
export const ReviewItemView = memo(function ReviewItemView({ review, threads, actions }: { review: Review; threads: ReviewThread[] | undefined; actions: TimelineActions }) {
  const { owner, repo, number } = actions;
  const s = STATE[review.state] ?? STATE.COMMENTED;
  const login = review.author?.login ?? "ghost";
  const hasBody = review.body.trim().length > 0;
  return (
    <div className="tl-review">
      <div className="tl-event" id={hasBody ? undefined : reviewAnchor(review)}>
        <span className={`tl-badge ${s.tone}`}>
          <s.Icon size={14} />
        </span>
        <div className="tl-event-body">
          <div className="tl-event-line">
            <Avatar src={review.author?.avatarUrl} size={16} login={login} />{" "}
            <a className="event-actor" href={review.author?.url} target="_blank" rel="noopener noreferrer">
              {login}
            </a>
            <BotBadge actor={review.author} />{" "}
            {s.verb}{" "}
            <a className="muted" href={review.url} target="_blank" rel="noopener noreferrer">
              <RelativeTime date={review.submittedAt ?? review.createdAt} />
            </a>
          </div>
        </div>
      </div>
      {(hasBody || (threads && threads.length > 0)) && (
        <div className="tl-review-content">
          {hasBody && (
            <CommentCard
              comment={review}
              owner={owner}
              repo={repo}
              draftKey={`${owner}/${repo}#${number}:edit:${review.id}`}
              githubUrl={actions.githubUrl}
              anchor={reviewAnchor(review)}
              isSubjectAuthor={review.author?.login === actions.subjectAuthor}
              onSave={(body) => actions.saveReview(review.id, body)}
              onReact={(content, add) => actions.react(review.id, content, add)}
              onQuote={actions.quote}
            />
          )}
          {threads?.map((t) => (
            <div key={t.id} className="tl-review-thread">
              <ReviewThreadView thread={t} owner={owner} repo={repo} number={number} showHunk anchorPrefix="discussion_r" />
            </div>
          ))}
        </div>
      )}
    </div>
  );
});
