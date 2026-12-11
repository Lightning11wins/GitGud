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

export const GITHUB_PAGE: string;
export const RESERVED_OWNERS: string[];
export const REDIRECT_RULE_ID: number;
export const RESERVED_RULE_ID: number;

export interface Rule {
  id: number;
  priority: number;
  action: { type: "redirect"; redirect: { regexSubstitution: string } } | { type: "allow" };
  condition: { resourceTypes: string[]; excludedInitiatorDomains: string[]; regexFilter: string };
}

export function buildRules(baseUrl: string): Rule[];
export function baseUrlFromRules(rules: Rule[]): string | null;
export function parseBaseUrl(input: string): string | null;
