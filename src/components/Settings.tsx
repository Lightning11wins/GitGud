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

import { useEffect, useId, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { QuestionIcon } from "@primer/octicons-react";
import { apiStats } from "@/api/rateLimit";
import { clearCache, storageUsage } from "@/api/queryClient";
import { auth, signOut } from "@/auth/token";
import { settings, updateSettings, type RepoTab } from "@/lib/settings";
import { useStore } from "@/lib/store";
import { setTheme, themePref, type ThemePref } from "@/lib/theme";
import { useTitle } from "@/lib/useTitle";
import { ApiUsageBars } from "./ApiUsageBars";
import { UsageBreakdown } from "./UsageBreakdown";
import { useVersionStatus } from "./versionStatus";
import { tooltip } from "@/lib/tooltip";
import "./settings.css";

const REPO_TABS: { value: RepoTab; label: string }[] = [
  { value: "all", label: "All" },
  { value: "issues", label: "Issues" },
  { value: "pulls", label: "Pull requests" },
];

const TAB_SIZES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

const WARM_UP_TIP = "GitGud automatically starts a new hourly window as soon as the previous window ends, costing one request on each limit.";
const PREFETCH_TIP = "GitGud loads pages you're likely to open next, like links you hover, so they open instantly. It pauses while any limit has less than 20% left.";

const COMMIT_TIME: Intl.DateTimeFormatOptions = { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" };

export function Settings() {
  useTitle("Settings");
  const theme = useStore(themePref);
  const { viewer } = useStore(auth);
  const prefs = useStore(settings);
  const qc = useQueryClient();
  const [usage, setUsage] = useState<number>();
  const [persisted, setPersisted] = useState<boolean>();
  const [eraseData, setEraseData] = useState(true);
  const version = useVersionStatus(__GITGUD_BUILD__);
  const sha = <code>{__GITGUD_BUILD__.sha.slice(0, 7)}</code>;

  const refresh = () => {
    storageUsage().then(setUsage);
    navigator.storage?.persisted?.().then(setPersisted);
  };
  useEffect(refresh, []);

  return (
    <div style={{ maxWidth: 720 }}>
      <h2>Settings</h2>
      <section className="box settings-section">
        <h3>General</h3>
        <Field label="Theme">
          <div className="row" style={{ gap: 16 }}>
            {(["system", "light", "dark"] as ThemePref[]).map((t) => (
              <label key={t} className="row" style={{ gap: 6 }}>
                <input type="radio" name="theme" checked={theme === t} onChange={() => setTheme(t)} />
                {t[0].toUpperCase() + t.slice(1)}
              </label>
            ))}
          </div>
        </Field>
        <Field label="Repositories open to">
          <div className="row" style={{ gap: 16 }}>
            {REPO_TABS.map((t) => (
              <label key={t.value} className="row" style={{ gap: 6 }}>
                <input type="radio" name="repo-tab" checked={prefs.repoTab === t.value} onChange={() => updateSettings({ repoTab: t.value })} />
                {t.label}
              </label>
            ))}
          </div>
        </Field>
        <Field label="Tab size">
          <label className="row" style={{ gap: 6 }}>
            <select className="input" value={prefs.tabSize} onChange={(e) => updateSettings({ tabSize: Number(e.target.value) })}>
              {TAB_SIZES.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            spaces per tab in code
          </label>
          <p className="muted">
            A repository's <code>.editorconfig</code> or a <code>?ts=</code> URL parameter overrides it in diffs.
          </p>
        </Field>
        <Field label="Dependency checks">
          <input
            className="input"
            aria-label="Dependency checks"
            style={{ width: "100%" }}
            defaultValue={prefs.boardDependencyChecks.join(", ")}
            onChange={(e) => updateSettings({ boardDependencyChecks: e.target.value.split(",").map((n) => n.trim()).filter(Boolean) })}
          />
          <p className="muted">
            Names of checks, separated by commas, that fail only while a pull request depends on others that haven't merged, like <code>dpulls</code>. On pull
            request boards, a pull request failing only these checks waits on the pull requests their titles list.
          </p>
        </Field>
      </section>
      <section className="box settings-section">
        <h3>API usage</h3>
        <p className="muted">
          Requests this session: {apiStats.total} ({apiStats.graphql} GraphQL, {apiStats.rest} REST)
        </p>
        <ApiUsageBars />
        <Field label="Options">
          <label className="row" style={{ gap: 6 }}>
            <input type="checkbox" checked={prefs.showApiMeter} onChange={(e) => updateSettings({ showApiMeter: e.target.checked })} />
            Always show usage meter.
          </label>
          <label className="row" style={{ gap: 6 }}>
            <input type="checkbox" checked={!prefs.warmUpRateLimits} onChange={(e) => updateSettings({ warmUpRateLimits: !e.target.checked })} />
            Disable prewarming.
            <span className="muted" role="img" style={{ display: "inline-flex" }} {...tooltip(WARM_UP_TIP, "label")}>
              <QuestionIcon size={14} />
            </span>
          </label>
          <label className="row" style={{ gap: 6 }}>
            <input type="checkbox" checked={!prefs.prefetch} onChange={(e) => updateSettings({ prefetch: !e.target.checked })} />
            Disable prefetching.
            <span className="muted" role="img" style={{ display: "inline-flex" }} {...tooltip(PREFETCH_TIP, "label")}>
              <QuestionIcon size={14} />
            </span>
          </label>
        </Field>
        <details>
          <summary>Usage breakdown</summary>
          <UsageBreakdown />
        </details>
      </section>
      <section className="box settings-section">
        <h3>Account and data</h3>
        <Field label="Signed in as">
          <strong>{viewer?.login}</strong>
          <EraseDataCheckbox checked={eraseData} onChange={setEraseData} />
          <button className="btn danger" onClick={() => signOut({ eraseData })}>
            Sign out
          </button>
        </Field>
        <Field label="Cache">
          <p>
            Storage used: <strong>{usage === undefined ? "unknown" : `${(usage / 1024 / 1024).toFixed(1)} MB`}</strong>
            {" · "}
            Persistent: <strong>{persisted === undefined ? "unknown" : persisted ? "yes" : "no"}</strong>
          </p>
          <div className="row">
            <button
              className="btn"
              onClick={async () => {
                await clearCache();
                qc.invalidateQueries();
                refresh();
              }}
            >
              Clear cache
            </button>
            {!persisted && (
              <button className="btn" onClick={() => navigator.storage?.persist?.().then(() => refresh())}>
                Request persistent storage
              </button>
            )}
          </div>
        </Field>
      </section>
      <section className="box settings-section">
        <h3>Debug</h3>
        <Field label="Version">
          <span>
            v{__GITGUD_BUILD__.version} {version.note}
          </span>
        </Field>
        <Field label="Commit">
          <span>
            {version.published ? (
              <a href={`https://github.com/Lightning11wins/gitgud/commit/${__GITGUD_BUILD__.sha}`} target="_blank" rel="noopener noreferrer">
                {sha}
              </a>
            ) : (
              sha
            )}{" "}
            (<time dateTime={__GITGUD_BUILD__.date}>{new Date(__GITGUD_BUILD__.date).toLocaleString([], COMMIT_TIME)}</time>)
          </span>
        </Field>
        <Field label="View as">
          <label className="row" style={{ gap: 6 }}>
            <input type="checkbox" checked={prefs.debugViewAs} onChange={(e) => updateSettings({ debugViewAs: e.target.checked })} />
            Show a "View as" picker on pull request boards, to see a board as another user would.
          </label>
        </Field>
      </section>
    </div>
  );
}

/** The sign-out option to erase this browser's account data, passed to `signOut` as `eraseData`. */
export function EraseDataCheckbox({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="row" style={{ gap: 6 }}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      Erase cached data, drafts, and API usage from this browser.
    </label>
  );
}

/** One setting: its name beside its controls. */
function Field({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return (
    <div className="settings-row">
      <div id={id} className="settings-label">
        {label}
      </div>
      <div className="settings-control" role="group" aria-labelledby={id}>
        {children}
      </div>
    </div>
  );
}
