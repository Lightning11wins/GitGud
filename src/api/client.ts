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

import { auth, onEraseLocalData, tokenRejected, type AuthState } from "@/auth/token";
import { COST_FIELD, gqlDocument, type Operation } from "./operation";
import { recordRateLimit, recordRequest } from "./rateLimit";
import { recordUsage, restOperationName, type UsageResource } from "./usage";

export const API_BASE = "https://api.github.com";

export class GitHubError extends Error {
  status: number;
  errors?: unknown[];
  /** On a secondary rate limit, how long GitHub asks to wait before retrying, in ms. */
  retryAfterMs?: number;
  constructor(message: string, status: number, errors?: unknown[], retryAfterMs?: number) {
    super(message);
    this.name = "GitHubError";
    this.status = status;
    this.errors = errors;
    this.retryAfterMs = retryAfterMs;
  }
}

export class AuthError extends GitHubError {}

/** True for a REST 404 or a GraphQL failure whose errors are all NOT_FOUND. */
export function isNotFound(e: unknown): boolean {
  if (!(e instanceof GitHubError)) return false;
  if (e.status === 404) return true;
  return !!e.errors?.length && e.errors.every((err) => (err as GqlError).type === "NOT_FOUND");
}

function authHeaders(session: AuthState): Record<string, string> {
  if (!session.token) throw new AuthError("Failed to call the GitHub API: no token is set", 401);
  return { Authorization: `Bearer ${session.token}`, "X-GitHub-Api-Version": "2022-11-28" };
}

/** OAuth scopes from the last response, for the token that made it. */
let lastScopes: { token: string; scopes: string[] | null } | undefined;
onEraseLocalData(() => (lastScopes = undefined));

/**
 * Records a response's rate limit and OAuth scopes. A 401 carries the unauthenticated rate limit, and
 * error responses (unchanged 304s too) may leave out scopes a classic token has.
 */
function recordResponse(session: AuthState, res: Response) {
  if (res.status !== 401) recordRateLimit(res.headers);
  const header = res.headers.get("x-oauth-scopes");
  if (header === null && !res.ok) return;
  lastScopes = { token: session.token!, scopes: header === null ? null : header.split(",").map((s) => s.trim()).filter(Boolean) };
}

/**
 * The current token's OAuth scopes, as of its last response. Null for tokens that have no scopes,
 * like fine-grained tokens, and undefined before the token's first response.
 */
export function tokenScopes(): string[] | null | undefined {
  return lastScopes && lastScopes.token === auth.get().token ? lastScopes.scopes : undefined;
}

/** Adds a response's cost to the usage ledger, on the rate limit GitHub says it counted against. */
function recordCost(session: AuthState, headers: Headers, fallback: UsageResource, name: string, cost: Parameters<typeof recordUsage>[3]) {
  const login = session.viewer?.login;
  if (!login) return;
  const header = headers.get("x-ratelimit-resource");
  const resource = header === "core" || header === "graphql" || header === "search" ? header : fallback;
  recordUsage(login, resource, name, cost);
}

async function failure(res: Response, what: string, session: AuthState): Promise<GitHubError> {
  if (res.status === 401) tokenRejected(session);
  let message = `${res.status} ${res.statusText}`;
  let errors: unknown[] | undefined;
  try {
    const body = await res.json();
    if (body?.message) message = body.message;
    if (Array.isArray(body?.errors)) {
      errors = body.errors;
      const details = body.errors
        .map((e: { message?: string; code?: string; field?: string }) => e.message ?? [e.field, e.code].filter(Boolean).join(" "))
        .filter(Boolean);
      if (details.length) message += `: ${details.join("; ")}`;
    }
  } catch {
    // Non-JSON error body.
  }
  const Ctor = res.status === 401 ? AuthError : GitHubError;
  // GitHub says to wait a minute when a secondary rate limit sends no Retry-After.
  const retryAfter = Number(res.headers.get("retry-after"));
  const limited = (res.status === 403 || res.status === 429) && (retryAfter > 0 || /secondary rate limit/i.test(message));
  return new Ctor(`Failed to ${what}: ${message}`, res.status, errors, limited ? (retryAfter || 60) * 1000 : undefined);
}

export interface GqlOptions {
  signal?: AbortSignal;
  /** Extra preview/feature headers, e.g. `GraphQL-Features: sub_issues`. */
  headers?: Record<string, string>;
}

export interface GqlError {
  message: string;
  type?: string;
  path?: (string | number)[];
}

function gqlFailure(op: Operation, errors: GqlError[]): GitHubError {
  return new GitHubError(`Failed to run GraphQL ${op.name}: ${errors.map((e) => e.message).join("; ")}`, 200, errors);
}

/** Runs a GraphQL query or mutation and returns `data`, throwing on any error. */
export async function gql<T>(op: Operation, variables: Record<string, unknown> = {}, opts: GqlOptions = {}): Promise<T> {
  const { data, errors } = await gqlPartial<T>(op, variables, opts);
  if (errors.length) throw gqlFailure(op, errors);
  return data;
}

/** Like `gql`, but returns partial `data` with its field errors. Throws only when there is no data. */
export async function gqlPartial<T>(op: Operation, variables: Record<string, unknown> = {}, opts: GqlOptions = {}): Promise<{ data: T; errors: GqlError[] }> {
  opts.signal?.throwIfAborted();
  const session = auth.get();
  recordRequest("graphql", op.name);
  const res = await fetch(`${API_BASE}/graphql`, {
    method: "POST",
    headers: { ...authHeaders(session), "Content-Type": "application/json", ...opts.headers },
    body: JSON.stringify({ query: gqlDocument(op), variables }),
    signal: opts.signal,
  });
  recordResponse(session, res);
  if (!res.ok) {
    recordCost(session, res.headers, "graphql", op.name, { points: 1, estimated: true });
    throw await failure(res, `run GraphQL ${op.name}`, session);
  }
  const body = (await res.json()) as { data?: (T & { [COST_FIELD]?: { cost: number } }) | null; errors?: GqlError[] };
  const cost = body.data?.[COST_FIELD]?.cost;
  if (body.data) delete body.data[COST_FIELD];
  // Mutations can't select their cost, and failed queries may not report it.
  recordCost(session, res.headers, "graphql", op.name, cost === undefined ? { points: 1, estimated: true } : { points: cost });
  const errors = body.errors ?? [];
  if (body.data == null && errors.length) throw gqlFailure(op, errors);
  return { data: body.data as T, errors };
}

export interface RestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  /** Defaults to `application/vnd.github+json`. Use `application/vnd.github.full+json` to get `body_html`. */
  accept?: string;
  signal?: AbortSignal;
  /** Return the raw Response text (e.g. diffs, raw file contents). */
  text?: boolean;
  /** An ETag from an earlier response. An unchanged resource returns status 304 with no data, which GitHub doesn't count against the rate limit. */
  etag?: string;
}

export interface RestResponse<T> {
  data: T;
  headers: Headers;
  status: number;
}

/** The REST path of a repo, with its names encoded. */
export function repoRestPath(owner: string, repo: string): string {
  return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

/** True for an api.github.com URL whose path has no `.` or `..` segments, which would point it at another endpoint. */
function isSafeRestUrl(url: string): boolean {
  if (!url.startsWith(`${API_BASE}/`) || new URL(url).origin !== API_BASE) return false;
  const path = url.slice(API_BASE.length).replace(/[?#][^]*/, "");
  return !path.split(/[/\\]/).some((segment) => /^(\.|%2e){1,2}$/i.test(segment));
}

/** Calls a REST endpoint. `path` is relative to api.github.com (e.g. `/repos/o/r/pulls/1`) or absolute. */
export async function restRaw<T>(path: string, opts: RestOptions = {}): Promise<RestResponse<T>> {
  const method = opts.method ?? "GET";
  const url = path.startsWith("http") ? path : `${API_BASE}${path}`;
  // The token goes only to api.github.com, and only to the endpoint the path names.
  if (!isSafeRestUrl(url)) throw new GitHubError(`Failed to ${method} ${path}: not an api.github.com endpoint URL`, 0);
  opts.signal?.throwIfAborted();
  const session = auth.get();
  recordRequest("rest", `${method} ${path.replace(/\?.*/, "")}`);
  const headers: Record<string, string> = { ...authHeaders(session), Accept: opts.accept ?? "application/vnd.github+json" };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.etag) headers["If-None-Match"] = opts.etag;
  const res = await fetch(url, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    signal: opts.signal,
    // Always revalidate with the server; 304 responses are free against the rate limit.
    cache: method === "GET" && !opts.etag ? "no-cache" : "no-store",
  });
  recordResponse(session, res);
  // GitHub doesn't count unchanged (304) responses or reading the rate limit. A GET the browser
  // revalidated from its cache shows as 200, so its point is estimated.
  const free = res.status === 304 || url === `${API_BASE}/rate_limit`;
  const estimated = !free && method === "GET" && !opts.etag;
  recordCost(session, res.headers, "core", restOperationName(method, url), { points: free ? 0 : 1, free, estimated });
  if (!res.ok && !(opts.etag && res.status === 304)) throw await failure(res, `${method} ${path}`, session);
  let data: unknown;
  if (opts.text) data = await res.text();
  else if (res.status === 204) data = undefined;
  else {
    const raw = await res.text();
    data = raw ? JSON.parse(raw) : undefined;
  }
  return { data: data as T, headers: res.headers, status: res.status };
}

export async function rest<T>(path: string, opts: RestOptions = {}): Promise<T> {
  return (await restRaw<T>(path, opts)).data;
}

function lastPage(link: string | null): number {
  const m = link && /[?&]page=(\d+)[^>]*>;\s*rel="last"/.exec(link);
  return m ? Number(m[1]) : 1;
}

/**
 * Fetches every page of a paginated REST list. Reads the last page number from the
 * first response's Link header, then fetches the remaining pages in parallel.
 */
export async function restAll<T>(path: string, opts: Omit<RestOptions, "method" | "body"> & { maxPages?: number } = {}): Promise<T[]> {
  const sep = path.includes("?") ? "&" : "?";
  const pageUrl = (p: number) => `${path}${sep}per_page=100&page=${p}`;
  const first = await restRaw<T[] | { items?: T[] }>(pageUrl(1), opts);
  const items = (d: T[] | { items?: T[] }) => (Array.isArray(d) ? d : (d.items ?? []));
  const last = Math.min(lastPage(first.headers.get("link")), opts.maxPages ?? 100);
  const rest = await mapLimit(
    Array.from({ length: last - 1 }, (_, i) => i + 2),
    6,
    (p) => restRaw<T[] | { items?: T[] }>(pageUrl(p), opts).then((r) => items(r.data)),
  );
  return [...items(first.data), ...rest.flat()];
}

/** Like Promise.all over `inputs.map(fn)` but with at most `limit` in flight. Preserves order. Starts no more inputs once one fails. */
export async function mapLimit<I, O>(inputs: I[], limit: number, fn: (input: I, index: number) => Promise<O>): Promise<O[]> {
  const out = new Array<O>(inputs.length);
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (next < inputs.length && !failed) {
      const i = next++;
      try {
        out[i] = await fn(inputs[i], i);
      } catch (e) {
        failed = true;
        throw e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, inputs.length) }, worker));
  return out;
}

export interface PageInfo {
  hasNextPage: boolean;
  endCursor: string | null;
}

/** The cursor after a page fetched from `after` that has a next page. Throws when GitHub gives no new cursor to go on with. */
export function nextCursor(pageInfo: PageInfo, after: string | null): string {
  if (!pageInfo.endCursor || pageInfo.endCursor === after) {
    throw new GitHubError(`Failed to load the page after cursor ${JSON.stringify(after)}: GitHub returned end cursor ${JSON.stringify(pageInfo.endCursor)}`, 200);
  }
  return pageInfo.endCursor;
}

/**
 * Follows a GraphQL connection to the end. `fetchPage` receives the cursor (null first)
 * and returns that page's nodes and pageInfo. `onPage` is called with all nodes so far,
 * which lets callers render progressively.
 */
export async function gqlAll<N>(
  fetchPage: (after: string | null) => Promise<{ nodes: N[]; pageInfo: PageInfo }>,
  onPage?: (nodesSoFar: N[]) => void,
): Promise<N[]> {
  const all: N[] = [];
  let after: string | null = null;
  for (;;) {
    const page = await fetchPage(after);
    all.push(...page.nodes);
    onPage?.(all);
    if (!page.pageInfo.hasNextPage) return all;
    after = nextCursor(page.pageInfo, after);
  }
}
