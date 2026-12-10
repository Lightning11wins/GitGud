// @vitest-environment happy-dom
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
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { keys } from "@/api/keys";
import { queryClient } from "@/api/queryClient";
import type { ReactionGroup } from "@/api/types";
import { invalidateSubject } from "@/features/conversation/mutations";
import { openApp, useFakeGitHub } from "./app";
import { comment, fakeRepo, type FakeIssue } from "./world";

const github = useFakeGitHub();

/** Refetches the issue and its timeline, as returning to the tab or a change made in the app does. */
const refetchIssue = () => act(() => invalidateSubject("issue", "acme", "app", 1));

/** Waits until the timeline has reloaded since `calls` timeline requests and finished loading. */
async function timelineReloaded(calls: number) {
  await waitFor(() => {
    expect(github().calls("IssueTimeline").length).toBeGreaterThan(calls);
    expect(queryClient.getQueryState(keys.timeline("acme", "app", 1))?.fetchStatus).toBe("idle");
  });
}

const eyes: ReactionGroup = { content: "EYES", viewerHasReacted: true, reactors: { totalCount: 1, nodes: [{ login: "octo" }] } };

/** Answers `AddReaction` with the viewer's 👀 while GitHub's reads still lack it. */
const lagReactions = () => github().gql("AddReaction", () => ({ addReaction: { reactionGroups: [eyes] } }));

/** Opens issue 1 with one comment, `first comment`. */
async function openIssue(): Promise<{ repo: ReturnType<typeof fakeRepo>; issue: FakeIssue }> {
  const repo = fakeRepo(github());
  const issue = repo.addIssue({ timeline: [comment("C1", "first comment")] });
  openApp("/acme/app/issues/1");
  await screen.findByText("first comment");
  return { repo, issue };
}

// Each change below updates the issue's `updatedAt` but not what GitHub's timeline reads return, as when
// those reads lag behind the write, so the refetch after it reloads a timeline from before the change.
describe("timeline changes while GitHub's reads lag behind them", () => {
  it("keeps a posted comment, and shows it once when the reads catch up", async () => {
    const { repo, issue } = await openIssue();
    const posted = comment("C2", "new comment");
    github().gql("AddComment", () => {
      repo.touch(issue);
      return { addComment: { commentEdge: { node: posted } } };
    });
    const calls = github().calls("IssueTimeline").length;
    fireEvent.change(screen.getByPlaceholderText("Leave a comment"), { target: { value: "new comment" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Comment" })));
    await timelineReloaded(calls);
    expect(screen.getByText("new comment")).toBeTruthy();

    issue.timeline.push(posted);
    repo.touch(issue);
    const caughtUp = github().calls("IssueTimeline").length;
    await refetchIssue();
    await timelineReloaded(caughtUp);
    expect(screen.getAllByText("new comment")).toHaveLength(1);
  });

  it("keeps a comment posted on a long timeline, and shows it once when the reads catch up", async () => {
    const repo = fakeRepo(github());
    const issue = repo.addIssue({ timeline: Array.from({ length: 150 }, (_, i) => comment(`C${i}`, `comment ${i}`)) });
    openApp("/acme/app/issues/1");
    await screen.findByText("comment 149");
    const posted = comment("C150", "new comment");
    github().gql("AddComment", () => {
      repo.touch(issue);
      return { addComment: { commentEdge: { node: posted } } };
    });
    const calls = github().calls("IssueTimeline").length;
    fireEvent.change(screen.getByPlaceholderText("Leave a comment"), { target: { value: "new comment" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Comment" })));
    await timelineReloaded(calls);
    expect(screen.getByText("new comment")).toBeTruthy();

    issue.timeline.push(posted, comment("C151", "later comment"));
    repo.touch(issue);
    const caughtUp = github().calls("IssueTimeline").length;
    await refetchIssue();
    await timelineReloaded(caughtUp);
    await screen.findByText("later comment");
    expect(screen.getAllByText("new comment")).toHaveLength(1);
  });

  it("keeps a deleted comment deleted", async () => {
    const { repo, issue } = await openIssue();
    github().gql("DeleteIssueComment", () => {
      repo.touch(issue);
      return { deleteIssueComment: { clientMutationId: null } };
    });
    vi.stubGlobal("confirm", () => true);
    const calls = github().calls("IssueTimeline").length;
    fireEvent.click(screen.getAllByRole("button", { name: "Comment actions" })[1]);
    await act(async () => fireEvent.click(await screen.findByRole("button", { name: "Delete" })));
    await timelineReloaded(calls);
    expect(screen.queryByText("first comment")).toBeNull();
  });

  it("keeps an edited comment's new text", async () => {
    const { repo, issue } = await openIssue();
    github().gql("UpdateIssueComment", ({ body }) => {
      repo.touch(issue);
      return { updateIssueComment: { issueComment: { body, bodyHTML: `<p>${body}</p>`, lastEditedAt: issue.updatedAt } } };
    });
    const calls = github().calls("IssueTimeline").length;
    fireEvent.click(screen.getAllByRole("button", { name: "Comment actions" })[1]);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByDisplayValue("first comment"), { target: { value: "edited comment" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Update comment" })));
    await screen.findByText("edited comment");
    await refetchIssue();
    await timelineReloaded(calls);
    expect(screen.getByText("edited comment")).toBeTruthy();
    expect(screen.queryByText("first comment")).toBeNull();
  });

  it("keeps the viewer's reaction on a comment", async () => {
    await openIssue();
    lagReactions();
    fireEvent.click(screen.getAllByRole("button", { name: "Add reaction" })[1]);
    fireEvent.click(await screen.findByRole("button", { name: "eyes" }));
    await screen.findByText("👀");
    const calls = github().calls("TimelineReactions").length;
    await refetchIssue();
    await waitFor(() => expect(github().calls("TimelineReactions").length).toBeGreaterThan(calls));
    await waitFor(() => expect(queryClient.getQueryState(keys.timeline("acme", "app", 1))?.fetchStatus).toBe("idle"));
    expect(screen.getByText("👀")).toBeTruthy();
  });

  it("keeps the viewer's reaction on the description when someone else reacts too", async () => {
    const { issue } = await openIssue();
    github().gql("AddReaction", () => {
      issue.reactionGroups = [{ content: "HEART", viewerHasReacted: false, reactors: { totalCount: 1, nodes: [{ login: "alice" }] } }];
      return { addReaction: { reactionGroups: [eyes] } };
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Add reaction" })[0]);
    fireEvent.click(await screen.findByRole("button", { name: "eyes" }));
    await screen.findByText("👀");
    const calls = github().calls("IssueMeta").length;
    await refetchIssue();
    await waitFor(() => {
      expect(github().calls("IssueMeta").length).toBeGreaterThan(calls);
      expect(queryClient.getQueryState(keys.issue("acme", "app", 1))?.fetchStatus).toBe("idle");
    });
    expect(screen.getByText("❤️")).toBeTruthy();
    expect(screen.getByText("👀")).toBeTruthy();
  });
});
