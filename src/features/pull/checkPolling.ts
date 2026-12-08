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

import { useEffect, useRef } from "react";
import { GitHubError, repoRestPath, restRaw } from "@/api/client";
import { keys } from "@/api/keys";
import { persistQueryData, queryClient } from "@/api/queryClient";
import { isRateLimitLow } from "@/api/rateLimit";
import { fetchRollup, type CheckRollup, type PullMeta } from "./api";
import { checkOutcome } from "./checks";

/** How often to recheck checks while the PR or its checks changed within `QUIET_MS`. */
const FAST_MS = 15_000;
/** How often to recheck quiet checks, like finished ones or a required check that never reports. */
const SLOW_MS = 60_000;
const QUIET_MS = 10 * 60_000;

/** Whether the head commit has checks that haven't finished, or required checks that haven't reported. */
export function checksPending(pull: PullMeta): boolean {
  const rollup = pull.rollup;
  if (!rollup) return (pull.baseRef?.refUpdateRule?.requiredStatusCheckContexts ?? []).some(Boolean);
  return rollup.state === "PENDING" || rollup.state === "EXPECTED" || rollup.contexts.some((c) => checkOutcome(c) === "pending");
}

/**
 * REST endpoints whose ETags change when the head commit's checks do. Watched while the PR is open,
 * since workflows can add checks at any time, and while checks are pending.
 */
export function checkSources(owner: string, repo: string, pull: PullMeta): string[] {
  if (pull.checksForbidden || (pull.state !== "OPEN" && !checksPending(pull))) return [];
  const commit = `${repoRestPath(owner, repo)}/commits/${encodeURIComponent(pull.headRefOid)}`;
  const status = `${commit}/status?per_page=100`;
  return pull.checkRunsHidden ? [status] : [`${commit}/check-runs?per_page=100`, status];
}

type RestChecks =
  | { total_count: number; check_runs: { node_id: string; status: string; conclusion: string | null }[] }
  | { total_count: number; statuses: { node_id: string; state: string }[] };

/**
 * Whether a check source's REST listing shows the same checks and states as the rollup. A rollup
 * with more than one page is compared only on the checks both list.
 */
export function matchesRollup(data: RestChecks, rollup: CheckRollup | null): boolean {
  const contexts = rollup?.contexts ?? [];
  let listed: [string, string][];
  let cached: [string, string][];
  if ("check_runs" in data) {
    listed = data.check_runs.map((r) => [r.node_id, r.conclusion ?? r.status]);
    cached = contexts.flatMap((c) => (c.__typename === "CheckRun" ? [[c.id, (c.conclusion ?? c.status).toLowerCase()]] : []));
  } else {
    listed = data.statuses.map((s) => [s.node_id, s.state]);
    cached = contexts.flatMap((c) => (c.__typename === "StatusContext" ? [[c.id, c.state.toLowerCase()]] : []));
  }
  const states = new Map(cached);
  if (rollup?.hasNextPage) return listed.every(([id, state]) => !states.has(id) || states.get(id) === state);
  if (data.total_count > listed.length) return false;
  return listed.length === states.size && listed.every(([id, state]) => states.get(id) === state);
}

/**
 * Reloads the head commit's checks when they change, while the page is visible. Once none are
 * pending, reloads the whole PR, since finished checks change its merge state.
 */
export function useCheckPolling(owner: string, repo: string, number: number, pull: PullMeta | undefined) {
  const sources = pull ? checkSources(owner, repo, pull).join(" ") : "";
  const headRefOid = pull?.headRefOid;
  const updatedAt = pull?.updatedAt;
  // ETags by path, kept when the PR updates so the next poll is still conditional.
  const etags = useRef(new Map<string, string>());
  useEffect(() => {
    if (!sources || !headRefOid) return;
    const key = keys.pull(owner, repo, number);
    const cached = () => queryClient.getQueryData<PullMeta>(key);
    const initial = cached();
    let lastChange = initial && checksPending(initial) ? Date.now() : 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const schedule = () => {
      const lastActivity = Math.max(lastChange, Date.parse(cached()?.updatedAt ?? "") || 0);
      if (!stopped) timer = setTimeout(poll, Date.now() - lastActivity < QUIET_MS ? FAST_MS : SLOW_MS);
    };
    // Sources that failed in a way a retry won't fix soon, like a missing permission or a rate limit.
    const failed = new Set<string>();
    const poll = async () => {
      if (document.hidden || isRateLimitLow("core") || isRateLimitLow("graphql")) return schedule();
      let changed = false;
      for (const path of sources.split(" ")) {
        if (failed.has(path)) continue;
        const last = etags.current.get(path);
        let res;
        try {
          res = await restRaw<RestChecks>(path, { etag: last });
        } catch (e) {
          if (e instanceof GitHubError && e.status >= 400 && e.status < 500) failed.add(path);
          continue;
        }
        if (res.status === 304) continue;
        const etag = res.headers.get("etag");
        // A first response, or one without an ETag, has nothing to compare with but the rollup, which may predate it.
        if (last === undefined ? !matchesRollup(res.data, cached()?.rollup ?? null) : last !== etag) changed = true;
        if (etag) etags.current.set(path, etag);
        else etags.current.delete(path);
      }
      if (stopped) return;
      if (changed) {
        lastChange = Date.now();
        // Forget the ETags on failure, so the next poll compares with the rollup again.
        await reloadChecks().catch(() => sources.split(" ").forEach((path) => etags.current.delete(path)));
      }
      if (failed.size < sources.split(" ").length) schedule();
    };
    const reloadChecks = async () => {
      const rollup = await fetchRollup(owner, repo, number, headRefOid);
      const pull = cached();
      if (stopped || pull?.headRefOid !== headRefOid) return;
      queryClient.setQueryData<PullMeta>(key, { ...pull, rollup });
      persistQueryData(key);
      if (rollup?.hasNextPage) void queryClient.invalidateQueries({ queryKey: keys.checks(owner, repo, headRefOid) });
      if (!checksPending({ ...pull, rollup })) void queryClient.invalidateQueries({ queryKey: key });
    };
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [owner, repo, number, headRefOid, sources, updatedAt]);
}
