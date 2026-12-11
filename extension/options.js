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

import { baseUrlFromRules, buildRules, parseBaseUrl, REDIRECT_RULE_ID, RESERVED_RULE_ID } from "./rules.js";

const dnr = browser.declarativeNetRequest;
const GITHUB = { origins: ["https://github.com/*"] };
const form = document.getElementById("form");
const input = document.getElementById("url");
const status = document.getElementById("status");
const access = document.getElementById("access");

function show(baseUrl) {
  status.className = "";
  status.textContent = baseUrl ? `GitHub links open in ${baseUrl}.` : "Enter your GitGud URL to start redirecting.";
}

async function checkAccess() {
  access.hidden = await browser.permissions.contains(GITHUB);
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = input.value.trim();
  const baseUrl = text ? parseBaseUrl(text) : null;
  if (text && !baseUrl) {
    status.className = "error";
    status.textContent = `Failed to read "${text}" as a GitGud URL: it must be http or https, and not on github.com.`;
    return;
  }
  try {
    await dnr.updateDynamicRules({
      removeRuleIds: [REDIRECT_RULE_ID, RESERVED_RULE_ID],
      addRules: baseUrl ? buildRules(baseUrl) : [],
    });
  } catch (err) {
    status.className = "error";
    status.textContent = `Failed to save redirect to ${baseUrl}: ${err.message}`;
    return;
  }
  input.value = baseUrl ?? "";
  show(baseUrl);
});

document.getElementById("grant").addEventListener("click", async () => {
  await browser.permissions.request(GITHUB);
  await checkAccess();
});

const baseUrl = baseUrlFromRules(await dnr.getDynamicRules());
input.value = baseUrl ?? "";
show(baseUrl);
await checkAccess();
