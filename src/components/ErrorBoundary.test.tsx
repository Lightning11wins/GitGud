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

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ErrorBoundary } from "./ErrorBoundary";

let broken = true;
function Page() {
  if (broken) throw new Error("Failed to read reactors: nodes is null");
  return <p>Page content</p>;
}

describe("ErrorBoundary", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  afterEach(() => {
    cleanup();
    broken = true;
  });

  it("shows the error in place of a page that throws", () => {
    render(
      <>
        <header>Header</header>
        <ErrorBoundary resetKey="/a">
          <Page />
        </ErrorBoundary>
      </>,
    );
    expect(screen.getByRole("alert").textContent).toContain("Failed to read reactors: nodes is null");
    expect(screen.getByText("Header")).toBeTruthy();
  });

  it("recovers when the reset key changes, like navigating to another page", () => {
    const { rerender } = render(
      <ErrorBoundary resetKey="/a">
        <Page />
      </ErrorBoundary>,
    );
    broken = false;
    rerender(
      <ErrorBoundary resetKey="/b">
        <Page />
      </ErrorBoundary>,
    );
    expect(screen.getByText("Page content")).toBeTruthy();
  });

  it("renders the page again on Try again", () => {
    render(
      <ErrorBoundary>
        <Page />
      </ErrorBoundary>,
    );
    broken = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByText("Page content")).toBeTruthy();
  });
});
