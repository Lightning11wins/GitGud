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

import { QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Route, Routes } from "react-router";
import { queryClient } from "./api/queryClient";
import { auth } from "./auth/token";
import { Login } from "./auth/Login";
import { Spinner } from "./components/Spinner";
import { Layout } from "./components/Layout";
import { NotFound } from "./components/NotFound";
import { Settings } from "./components/Settings";
import { BoardPage } from "./features/board/BoardPage";
import { Dashboard } from "./features/dashboard/Dashboard";
import { Home } from "./features/dashboard/Home";
import { IssuePage } from "./features/issue/IssuePage";
import { NewIssuePage } from "./features/issue/NewIssuePage";
import { OrganizationsPage } from "./features/owner/OrganizationsPage";
import { OwnerPage } from "./features/owner/OwnerPage";
import { ComparePage } from "./features/pull/ComparePage";
import { PullPage } from "./features/pull/PullPage";
import { RepoPage } from "./features/repo/RepoPage";
import { useStore } from "./lib/store";
import { UrlHashProvider } from "./lib/urlHash";

export function App() {
  const { status } = useStore(auth);
  if (status === "loading")
    return (
      <div className="blankslate">
        <Spinner size={20} label="Loading your session" />
      </div>
    );
  if (status === "signed-out") return <Login />;
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter basename={import.meta.env.BASE_URL}>
        <UrlHashProvider>
          <Routes>
            <Route element={<Layout />}>
              <Route index element={<Home />} />
              <Route path="dashboard" element={<Dashboard />} />
              <Route path="pulls/board" element={<BoardPage />} />
              <Route path="settings" element={<Settings />} />
              <Route path="settings/organizations" element={<OrganizationsPage />} />
              <Route path=":owner" element={<OwnerPage />} />
              <Route path=":owner/:repo" element={<RepoPage />} />
              <Route path=":owner/:repo/issues" element={<RepoPage kind="issue" />} />
              <Route path=":owner/:repo/pulls" element={<RepoPage kind="pr" />} />
              <Route path=":owner/:repo/issues/new" element={<NewIssuePage />} />
              <Route path=":owner/:repo/issues/:number" element={<IssuePage />} />
              <Route path=":owner/:repo/pull/:number/*" element={<PullPage />} />
              <Route path=":owner/:repo/compare/*" element={<ComparePage />} />
              <Route path=":owner/:repo/compare" element={<ComparePage />} />
              <Route path="*" element={<NotFound />} />
            </Route>
          </Routes>
        </UrlHashProvider>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
