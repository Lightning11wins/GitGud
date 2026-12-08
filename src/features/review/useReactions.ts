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

import { useRef, useState } from "react";
import { gql } from "@/api/client";
import { gqlMutation } from "@/api/operation";
import { REACTION_FIELDS, type ReactionContent, type ReactionGroup } from "@/api/types";

const ADD = gqlMutation("AddReaction", "$id: ID!, $content: ReactionContent!", `addReaction(input: { subjectId: $id, content: $content }) { ${REACTION_FIELDS} }`);
const REMOVE = gqlMutation("RemoveReaction", "$id: ID!, $content: ReactionContent!", `removeReaction(input: { subjectId: $id, content: $content }) { ${REACTION_FIELDS} }`);

type AddData = { addReaction: { reactionGroups: ReactionGroup[] } };
type RemoveData = { removeReaction: { reactionGroups: ReactionGroup[] } };

function toggled(groups: ReactionGroup[], content: ReactionContent): ReactionGroup[] {
  const has = groups.some((g) => g.content === content);
  const list = has ? groups : [...groups, { content, viewerHasReacted: false, reactors: { totalCount: 0, nodes: [] } }];
  return list.map((g) =>
    g.content !== content
      ? g
      : { ...g, viewerHasReacted: !g.viewerHasReacted, reactors: { ...g.reactors, totalCount: g.reactors.totalCount + (g.viewerHasReacted ? -1 : 1) } },
  );
}

/** Reaction groups with optimistic toggling. `onChange` receives the server's groups, to update the cache. */
export function useReactions(subjectId: string, groups: ReactionGroup[], onChange?: (groups: ReactionGroup[]) => void) {
  // Local groups win until the parent passes new ones.
  const [local, setLocal] = useState<{ base: ReactionGroup[]; groups: ReactionGroup[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Toggles run one at a time so a quick add then remove reaches GitHub in order.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const inFlight = useRef(0);
  // Server groups from the latest toggle that landed, applied once the queue drains.
  const landed = useRef<ReactionGroup[] | null>(null);
  const shown = local && local.base === groups ? local.groups : groups;

  const toggle = (content: ReactionContent) => {
    const before = shown;
    const reacted = before.find((g) => g.content === content)?.viewerHasReacted ?? false;
    setLocal({ base: groups, groups: toggled(before, content) });
    setError(null);
    inFlight.current++;
    queue.current = queue.current.then(async () => {
      try {
        landed.current = reacted
          ? (await gql<RemoveData>(REMOVE, { id: subjectId, content })).removeReaction.reactionGroups
          : (await gql<AddData>(ADD, { id: subjectId, content })).addReaction.reactionGroups;
      } catch (e) {
        // Undo only this toggle; earlier ones that landed stay.
        setLocal((cur) => cur && { ...cur, groups: toggled(cur.groups, content) });
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        inFlight.current--;
        if (inFlight.current === 0 && landed.current) {
          onChange?.(landed.current);
          landed.current = null;
        }
      }
    });
  };
  return { groups: shown, toggle, error };
}
