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

import { describe, expect, it } from "vitest";
import type { CheckContext } from "./api";
import { summarize } from "./checks";

const run = (status: string, conclusion: string | null = null) =>
  ({ __typename: "CheckRun", id: "CR_kwDOD1jqbs8AAAAfRUXXUQ", name: "build", status, conclusion }) as CheckContext;

describe("summarize", () => {
  it("passes when every listed check passed and the rollup agrees", () => {
    expect(summarize([run("COMPLETED", "SUCCESS")], false, "SUCCESS")).toMatchObject({ outcome: "success", title: "All checks have passed" });
  });

  it("fails or waits with the rollup when checks past the listed ones haven't passed", () => {
    expect(summarize([run("COMPLETED", "SUCCESS")], false, "FAILURE").outcome).toBe("failure");
    expect(summarize([run("COMPLETED", "SUCCESS")], false, "ERROR").outcome).toBe("failure");
    expect(summarize([run("COMPLETED", "SUCCESS")], false, "PENDING").outcome).toBe("pending");
    expect(summarize([run("COMPLETED", "SUCCESS")], false, "EXPECTED").title).toBe("Some checks haven't completed yet");
  });

  it("waits for required checks that haven't reported", () => {
    expect(summarize([run("COMPLETED", "SUCCESS")], false, "SUCCESS", 1)).toMatchObject({
      outcome: "pending",
      detail: "1 expected, 1 successful checks",
    });
  });
});
