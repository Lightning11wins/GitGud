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

import { useNavigate } from "react-router";
import { RepoForkedIcon, RepoIcon, RepoLockedIcon } from "@primer/octicons-react";
import { useOwner, type OwnerRepo } from "@/features/owner/ownerData";
import { repoPath } from "@/lib/githubUrl";
import { CrumbMenu } from "./CrumbMenu";
import { SelectMenu } from "./SelectMenu";

/** Caret next to the repo crumb that opens a menu of the owner's other repos. */
export function RepoSwitcher({ owner, repo }: { owner: string; repo: string }) {
  return (
    <CrumbMenu
      label="Switch repository"
      menu={(anchor, close) => <RepoMenu anchor={anchor} owner={owner} repo={repo} onClose={close} />}
    />
  );
}

/** Mounted only while open, so the owner's repo list loads on first use. */
function RepoMenu({ anchor, owner, repo, onClose }: { anchor: HTMLElement; owner: string; repo: string; onClose: () => void }) {
  const navigate = useNavigate();
  const { data, error } = useOwner(owner);
  const current = data?.repos.find((r) => r.name.toLowerCase() === repo.toLowerCase())?.name ?? repo;
  return (
    <SelectMenu<OwnerRepo>
      anchor={anchor}
      title="Switch repository"
      placeholder="Search repositories"
      items={data?.repos}
      error={error ? `Failed to load ${owner}'s repositories` : undefined}
      getKey={(r) => r.name}
      getText={(r) => r.name}
      renderItem={(r) => {
        const Icon = r.visibility === "PRIVATE" ? RepoLockedIcon : r.isFork ? RepoForkedIcon : RepoIcon;
        return (
          <>
            <Icon className="muted" />
            <span className="truncate">{r.name}</span>
          </>
        );
      }}
      initial={[current]}
      onApply={(keys) => navigate(repoPath(owner, keys[0] ?? current))}
      onClose={onClose}
    />
  );
}
