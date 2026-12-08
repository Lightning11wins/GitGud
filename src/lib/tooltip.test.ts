// @vitest-environment happy-dom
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

import { beforeAll, describe, expect, it, vi } from "vitest";
import { installTooltips, placeTooltip, tooltip } from "./tooltip";

const viewport = { width: 1000, height: 800 };
const size = { width: 100, height: 24 };

describe("placeTooltip", () => {
  it("centers the tooltip below the element", () => {
    expect(placeTooltip({ top: 100, left: 200, width: 40, height: 20 }, size, viewport)).toEqual({ top: 124, left: 170, side: "below" });
  });

  it("goes above when it doesn't fit below", () => {
    expect(placeTooltip({ top: 760, left: 200, width: 40, height: 20 }, size, viewport)).toEqual({ top: 732, left: 170, side: "above" });
  });

  it("stays below when it fits neither way", () => {
    expect(placeTooltip({ top: 10, left: 200, width: 40, height: 780 }, size, viewport).side).toBe("below");
  });

  it("stays inside the viewport's sides", () => {
    expect(placeTooltip({ top: 100, left: 0, width: 20, height: 20 }, size, viewport).left).toBe(8);
    expect(placeTooltip({ top: 100, left: 980, width: 20, height: 20 }, size, viewport).left).toBe(892);
  });
});

describe("tooltip", () => {
  it("names the element with a label tooltip and describes it otherwise", () => {
    expect(tooltip("Copy", "label")).toEqual({ "data-tooltip": "Copy", "aria-label": "Copy" });
    expect(tooltip("3 comments")).toEqual({ "data-tooltip": "3 comments", "aria-description": "3 comments" });
  });

  it("adds nothing without text", () => {
    expect(tooltip(null)).toEqual({});
    expect(tooltip("")).toEqual({});
  });
});

describe("installTooltips", () => {
  let tip: HTMLElement;
  beforeAll(() => {
    // happy-dom lacks popovers.
    const open = new WeakSet<Element>();
    HTMLElement.prototype.showPopover = function () {
      open.add(this);
    };
    HTMLElement.prototype.hidePopover = function () {
      open.delete(this);
    };
    const matches = Element.prototype.matches;
    Element.prototype.matches = function (selector: string) {
      return selector === ":popover-open" ? open.has(this) : matches.call(this, selector);
    };
    installTooltips();
    tip = document.querySelector<HTMLElement>(".tooltip")!;
  });

  const shows = (text: string) => tip.matches(":popover-open") && tip.textContent === text;
  const hover = async (el: Element) => {
    el.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    await vi.waitFor(() => expect(tip.matches(":popover-open")).toBe(true));
  };
  const button = (text: string) => {
    const el = document.createElement("button");
    el.dataset.tooltip = text;
    document.body.append(el);
    return el;
  };

  it("shows the tooltip again when the element is hovered after a scroll", async () => {
    const el = button("Copy");
    await hover(el);
    dispatchEvent(new Event("scroll"));
    expect(tip.matches(":popover-open")).toBe(false);
    await hover(el);
    expect(shows("Copy")).toBe(true);
    el.remove();
  });

  it("shows the tooltip of an element hovered again after it was removed and put back", async () => {
    const el = button("Edit");
    el.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    el.remove();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(tip.matches(":popover-open")).toBe(false);
    document.body.append(el);
    await hover(el);
    expect(shows("Edit")).toBe(true);
    el.remove();
  });

  it("shows new text when a press changes it", async () => {
    const el = button("Copy");
    await hover(el);
    el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }));
    expect(tip.matches(":popover-open")).toBe(false);
    el.dataset.tooltip = "Copied!";
    await vi.waitFor(() => expect(shows("Copied!")).toBe(true));
    el.remove();
  });
});
