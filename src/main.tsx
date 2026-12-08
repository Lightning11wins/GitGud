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

// First, so its default policy exists before other modules run.
import "./lib/trustedTypes";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/base.css";
import "./styles/markdown.css";
import "./lib/theme";
import { App } from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { installLinkPrefetch } from "./api/prefetch";
import { startWarmUp } from "./api/warmUp";
import { collectCacheGarbage, readRecent } from "./api/queryClient";
import { auth, loadAuth } from "./auth/token";
import { installClickGuard } from "./lib/clickGuard";
import { installTooltips } from "./lib/tooltip";

const recent = readRecent();
void loadAuth().then(async () => {
  const session = auth.get();
  if (!session.token) return;
  const { apply } = await recent;
  // Signing out or in as someone else meanwhile makes these lists another session's.
  if (auth.get() === session) apply();
});
startWarmUp();
installLinkPrefetch();
installClickGuard();
installTooltips();
setTimeout(() => collectCacheGarbage().catch(() => {}), 10_000);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
