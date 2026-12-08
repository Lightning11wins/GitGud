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

import { onEraseLocalData } from "@/auth/token";
import { gqlPartial } from "./client";
import { gqlQuery } from "./operation";

export const BODY_HTML_QUERY = gqlQuery("BodyHtml", "$ids: [ID!]!", "nodes(ids: $ids) { ... on Comment { id bodyHTML } }");

/** GitHub signs attachment links for 5 minutes; reuse a fetch for less than that. */
const REUSE_MS = 4 * 60_000;
const BATCH = 100;

const loads = new Map<string, Promise<string | undefined>>();
onEraseLocalData(() => loads.clear());
let queued: { id: string; resolve: (html: string | undefined) => void }[] = [];

async function flush() {
  const batch = queued;
  queued = [];
  for (let i = 0; i < batch.length; i += BATCH) {
    const part = batch.slice(i, i + BATCH);
    try {
      const { data } = await gqlPartial<{ nodes: ({ id?: string; bodyHTML?: string } | null)[] }>(BODY_HTML_QUERY, { ids: part.map((p) => p.id) });
      const html = new Map(data.nodes.map((n) => [n?.id, n?.bodyHTML]));
      for (const p of part) p.resolve(html.get(p.id));
    } catch (e) {
      console.error(e);
      for (const p of part) p.resolve(undefined);
    }
  }
}

/** Fresh `bodyHTML` for a comment, issue, or PR, so its signed attachment links work again. Batches calls made together. */
export function freshBodyHtml(id: string): Promise<string | undefined> {
  let load = loads.get(id);
  if (!load) {
    load = new Promise((resolve) => {
      if (!queued.length) setTimeout(flush, 50);
      queued.push({ id, resolve });
    });
    loads.set(id, load);
    setTimeout(() => loads.delete(id), REUSE_MS);
  }
  return load;
}
