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
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactionGroup } from "@/api/types";
import { invalidateSubject } from "@/features/conversation/mutations";
import { prefetchTimeline } from "@/features/conversation/timeline";
import { RECHECK_MS } from "@/features/conversation/timelineMerge";
import { openApp, reload, useFakeGitHub } from "./app";
import { comment, fakeRepo } from "./world";

const github = useFakeGitHub();

/** Refetches the issue and its timeline, as returning to the tab or a change made in the app does. */
const refetchIssue = () => act(() => invalidateSubject("issue", "acme", "app", 1));

describe("issue timelines", () => {
  it("shows items GitHub inserted before the end of a short timeline", async () => {
    const repo = fakeRepo(github());
    const issue = repo.addIssue({ timeline: [comment("C1", "first comment"), comment("C2", "second comment")] });
    openApp("/acme/app/issues/1");
    await screen.findByText("second comment");
    // One item replaced by another before the end leaves every count unchanged.
    issue.timeline[0] = comment("C0", "inserted comment");
    repo.touch(issue);
    await refetchIssue();
    expect(await screen.findByText("inserted comment")).toBeTruthy();
    expect(screen.queryByText("first comment")).toBeNull();
  });

  it("fetches only what follows a long cached timeline", async () => {
    const repo = fakeRepo(github());
    const issue = repo.addIssue({ timeline: Array.from({ length: 150 }, (_, i) => comment(`C${i}`, `comment ${i}`)) });
    openApp("/acme/app/issues/1");
    await screen.findByText("comment 149");
    issue.timeline.push(comment("C150", "new comment"));
    repo.touch(issue);
    const before = github().calls("IssueTimeline").length;
    await refetchIssue();
    await screen.findByText("new comment");
    expect(github().calls("IssueTimeline").slice(before).map((c) => c.vars.after)).toEqual(["150"]);
  });

  it("shows new reactions on a cached short timeline when updatedAt is unchanged", async () => {
    const repo = fakeRepo(github());
    const c1 = comment("C1", "first comment");
    repo.addIssue({ timeline: [c1] });
    openApp("/acme/app/issues/1");
    await screen.findByText("first comment");
    // Reactions don't change GitHub's updatedAt.
    c1.reactionGroups = [{ content: "ROCKET", viewerHasReacted: false, reactors: { totalCount: 1, nodes: [{ login: "alice" }] } }];
    const timelineBefore = github().calls("IssueTimeline").length;
    await refetchIssue();
    expect(await screen.findByText("🚀")).toBeTruthy();
    expect(github().calls("IssueTimeline").length).toBe(timelineBefore);
    expect(github().calls("TimelineReactions").map((c) => c.vars.ids)).toEqual([["C1"]]);
  });

  it("shows new reactions on earlier comments when resuming a long cached timeline", async () => {
    const repo = fakeRepo(github());
    const items = Array.from({ length: 150 }, (_, i) => comment(`C${i}`, `comment ${i}`));
    const issue = repo.addIssue({ timeline: items });
    openApp("/acme/app/issues/1");
    await screen.findByText("comment 149");
    items[0].reactionGroups = [{ content: "HEART", viewerHasReacted: false, reactors: { totalCount: 2, nodes: [{ login: "alice" }, { login: "bob" }] } }];
    issue.timeline.push(comment("C150", "new comment"));
    repo.touch(issue);
    const before = github().calls("IssueTimeline").length;
    await refetchIssue();
    await screen.findByText("new comment");
    expect(await screen.findByText("❤️")).toBeTruthy();
    expect(github().calls("IssueTimeline").slice(before).map((c) => c.vars.after)).toEqual(["150"]);
    // 150 cached comments chunk into 100 + 50 for nodes(ids:).
    expect(github().calls("TimelineReactions").map((c) => (c.vars.ids as string[]).length)).toEqual([100, 50]);
  });

  it("reconciles comment reactions with the server response after toggling", async () => {
    const repo = fakeRepo(github());
    const c1 = comment("C1", "first comment");
    repo.addIssue({ timeline: [c1] });
    openApp("/acme/app/issues/1");
    await screen.findByText("first comment");
    // Another user reacted before the viewer toggled, without updating the page yet.
    c1.reactionGroups = [{ content: "THUMBS_UP", viewerHasReacted: false, reactors: { totalCount: 1, nodes: [{ login: "alice" }] } }];
    const addButtons = screen.getAllByRole("button", { name: "Add reaction" });
    fireEvent.click(addButtons[1]);
    fireEvent.click(await screen.findByRole("button", { name: "thumbs up" }));
    await waitFor(() => {
      const pill = screen.getByRole("button", { name: /👍/ });
      expect(pill.textContent).toBe("👍2");
      expect(pill.getAttribute("data-tooltip")).toBe("You and alice reacted with thumbs up emoji");
    });
  });

  it("keeps a local reaction toggle when a reaction refresh was already in flight", async () => {
    const repo = fakeRepo(github());
    const c1 = comment("C1", "first comment");
    repo.addIssue({ timeline: [c1] });
    openApp("/acme/app/issues/1");
    await screen.findByText("first comment");
    const release = github().hold("TimelineReactions");
    const pendingRefetch = refetchIssue();
    await waitFor(() => expect(github().calls("TimelineReactions").length).toBe(1));
    const addButtons = screen.getAllByRole("button", { name: "Add reaction" });
    fireEvent.click(addButtons[1]);
    fireEvent.click(await screen.findByRole("button", { name: "eyes" }));
    expect(await screen.findByText("👀")).toBeTruthy();
    release();
    await pendingRefetch;
    await waitFor(() => expect((c1.reactionGroups as ReactionGroup[]).some((g) => g.content === "EYES" && g.viewerHasReacted)).toBe(true));
    expect(screen.getByText("👀")).toBeTruthy();
  });

  it("shows the timeline at a malformed hash", async () => {
    const repo = fakeRepo(github());
    repo.addIssue({ timeline: [comment("C1", "first comment")] });
    openApp("/acme/app/issues/1#100%");
    expect(await screen.findByText("first comment")).toBeTruthy();
  });
});

describe("prefetched timelines", () => {
  const longIssue = () => {
    const repo = fakeRepo(github());
    repo.addIssue({ timeline: Array.from({ length: 150 }, (_, i) => comment(`C${i}`, `comment ${i}`)) });
  };

  it("loads the rest of a long timeline after a finished prefetch", async () => {
    longIssue();
    await prefetchTimeline("issue", "acme", "app", 1);
    openApp("/acme/app/issues/1");
    expect(await screen.findByText("comment 149")).toBeTruthy();
  });

  it("loads the rest of a long timeline while a prefetch is in flight", async () => {
    longIssue();
    const release = github().hold("IssueTimeline");
    const prefetch = prefetchTimeline("issue", "acme", "app", 1);
    openApp("/acme/app/issues/1");
    release();
    await act(() => prefetch);
    expect(await screen.findByText("comment 149")).toBeTruthy();
  });
});

describe("reloaded timelines", () => {
  afterEach(() => vi.useRealTimers());

  it("rechecks a stored timeline for appended references", async () => {
    const repo = fakeRepo(github());
    const issue = repo.addIssue({ timeline: [comment("C1", "first comment")] });
    openApp("/acme/app/issues/1");
    await screen.findByText("first comment");
    // A reference from elsewhere leaves `updatedAt` unchanged.
    issue.timeline.push(comment("C2", "appended comment"));
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + RECHECK_MS);
    await reload("/acme/app/issues/1");
    expect(await screen.findByText("appended comment")).toBeTruthy();
  });
});
