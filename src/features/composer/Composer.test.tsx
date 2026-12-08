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

import "fake-indexeddb/auto";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { drafts } from "@/lib/drafts";
import { Composer } from "./Composer";

const queryClient = new QueryClient();

function CommentBox({ number, onSubmit = async () => {} }: { number: number; onSubmit?: (body: string) => Promise<void> }) {
  return (
    <QueryClientProvider client={queryClient}>
      <Composer draftKey={`acme/app#${number}:comment`} owner="acme" repo="app" onSubmit={onSubmit} />
    </QueryClientProvider>
  );
}

const textarea = () => screen.getByPlaceholderText("Leave a comment") as HTMLTextAreaElement;

describe("Composer", () => {
  afterEach(async () => {
    cleanup();
    await drafts.clearAll();
  });

  it("drops the previous issue's text as soon as it moves to another issue", async () => {
    await drafts.set("acme/app#1:comment", "Looks good to me");
    const { rerender } = render(<CommentBox number={1} />);
    await waitFor(() => expect(textarea().value).toBe("Looks good to me"));
    rerender(<CommentBox number={2} />);
    expect(textarea().value).toBe("");
  });

  it("sends once when Ctrl+Enter is pressed twice before the page updates", async () => {
    const onSubmit = vi.fn(() => new Promise<void>((r) => setTimeout(r, 50)));
    render(<CommentBox number={1} onSubmit={onSubmit} />);
    fireEvent.change(textarea(), { target: { value: "Ship it" } });
    await act(async () => {
      fireEvent.keyDown(textarea(), { key: "Enter", ctrlKey: true });
      fireEvent.keyDown(textarea(), { key: "Enter", ctrlKey: true });
    });
    await waitFor(() => expect(textarea().value).toBe(""));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("places mention suggestions without measuring the text again while moving through them", async () => {
    queryClient.setQueryData(
      ["mentionable", "acme", "app"],
      [
        { login: "octo", name: "Octo Cat", avatarUrl: "https://avatars.githubusercontent.com/u/1" },
        { login: "octavia", name: null, avatarUrl: "https://avatars.githubusercontent.com/u/2" },
      ],
    );
    render(<CommentBox number={1} />);
    const type = (value: string) => {
      textarea().focus();
      fireEvent.change(textarea(), { target: { value } });
      textarea().setSelectionRange(value.length, value.length);
    };
    type("Thanks @");
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(2));
    const append = vi.spyOn(document.body, "appendChild");

    fireEvent.keyDown(textarea(), { key: "ArrowDown" });
    fireEvent.mouseEnter(screen.getAllByRole("option")[0]);
    type("Thanks @oct");
    await waitFor(() => expect(screen.getAllByRole("option")[0].textContent).toContain("octo"));
    expect(screen.getAllByRole("option")[0].getAttribute("aria-selected")).toBe("true");
    expect(append).not.toHaveBeenCalled();
    append.mockRestore();
  });
});
