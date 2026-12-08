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

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PendingState } from "./pending";
import { ReviewSubmitButton } from "./ReviewSubmit";

const pending = vi.hoisted(() => ({ state: { data: undefined as PendingState | undefined, error: null as unknown } }));
vi.mock("./pending", () => ({ usePendingState: () => pending.state, submitReview: () => {}, discardPendingReview: () => {} }));

afterEach(cleanup);

describe("ReviewSubmitButton", () => {
  it("opens once the pending review has loaded, so submitting can't start a second review", () => {
    pending.state = { data: undefined, error: null };
    const view = render(<ReviewSubmitButton owner="acme" repo="app" number={7} pullId="PR_kwDOAbc123" />);
    expect((screen.getByRole("button", { name: /Review changes/ }) as HTMLButtonElement).disabled).toBe(true);
    pending.state = { data: { pullId: "PR_kwDOAbc123", headRefOid: "4f2a9c1e8b7d6a5f4e3d2c1b0a9f8e7d6c5b4a39", viewerDidAuthor: false, review: null }, error: null };
    view.rerender(<ReviewSubmitButton owner="acme" repo="app" number={7} pullId="PR_kwDOAbc123" />);
    expect((screen.getByRole("button", { name: /Review changes/ }) as HTMLButtonElement).disabled).toBe(false);
  });
});
