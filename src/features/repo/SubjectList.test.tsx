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

import { cleanup, render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SubjectList, type SubjectListProps } from "./SubjectList";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const list = (over: Partial<SubjectListProps> = {}) => (
  <MemoryRouter>
    <SubjectList
      search=""
      data={{ items: [], total: 0, hasNextPage: false, endCursor: null }}
      isPending={false}
      isFetching={false}
      error={null}
      moreError={null}
      loadingMore={false}
      onRetry={() => {}}
      loadMore={() => {}}
      empty="No results."
      {...over}
    />
  </MemoryRouter>
);

describe("SubjectList", () => {
  it("measures where the list starts on mount and resize, not on every render", () => {
    const measure = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect");
    const view = render(list());
    const measured = measure.mock.calls.length;
    expect(measured).toBeGreaterThan(0);
    view.rerender(list({ isFetching: true }));
    view.rerender(list({ isFetching: false }));
    expect(measure.mock.calls.length).toBe(measured);
    window.dispatchEvent(new Event("resize"));
    expect(measure.mock.calls.length).toBeGreaterThan(measured);
  });
});
