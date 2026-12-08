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

import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { openApp, useFakeGitHub } from "./app";
import { fakeRepo } from "./world";

const github = useFakeGitHub();

/** A repo with Due (date) and Estimate (number) fields; returns the field inputs sent to GitHub. */
function repoWithFields() {
  const gh = github();
  const repo = fakeRepo(gh);
  const fields = [
    { id: "F_due", name: "Due", dataType: "DATE", description: null },
    { id: "F_estimate", name: "Estimate", dataType: "NUMBER", description: null },
  ];
  gh.gql("RepoIssueFields", () => ({ repository: { issueFields: { nodes: fields }, issueTypes: { nodes: [] }, owner: {} } }));
  const sent: Record<string, unknown>[] = [];
  gh.gql("SetIssueFieldValue", ({ input }) => {
    sent.push(...input.issueFields);
    return { setIssueFieldValue: { issue: { id: input.issueId } } };
  });
  return { repo, sent };
}

describe("issue fields", () => {
  it("shows a date field GitHub returns without a value", async () => {
    const { repo } = repoWithFields();
    repo.addIssue({ fieldValues: [{ __typename: "IssueFieldDateValue", field: { id: "F_due" }, value: null }] });
    openApp("/acme/app/issues/1");
    expect(await screen.findByRole("button", { name: "Edit Estimate" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Edit Due" })).toBeTruthy();
  });

  it("shows a date", async () => {
    const { repo } = repoWithFields();
    repo.addIssue({ fieldValues: [{ __typename: "IssueFieldDateValue", field: { id: "F_due" }, value: "2026-03-14" }] });
    openApp("/acme/app/issues/1");
    expect((await screen.findByRole("button", { name: "Edit Due" })).textContent).toBe("Mar 14, 2026");
  });

  it("reports a number it can't read instead of clearing the field", async () => {
    const { repo, sent } = repoWithFields();
    repo.addIssue({ fieldValues: [{ __typename: "IssueFieldNumberValue", field: { id: "F_estimate" }, value: 3 }] });
    openApp("/acme/app/issues/1");
    fireEvent.click(await screen.findByRole("button", { name: "Edit Estimate" }));
    // Browsers report unreadable text in a number input as empty, which would clear the field.
    const input = screen.getByRole("textbox", { name: "Estimate" });
    fireEvent.change(input, { target: { value: "12e" } });
    fireEvent.blur(input);
    expect((await screen.findByRole("alert")).textContent).toContain('Failed to set Estimate: "12e" is not a number');
    expect(sent).toEqual([]);
  });
});
