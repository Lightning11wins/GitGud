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

import { tooltip } from "@/lib/tooltip";

interface Props {
  /** What's loading, e.g. "Loading commits". Shown on hover and read by screen readers. */
  label: string;
  size?: number;
  /** Milliseconds before the spinner fades in, so quick loads show nothing. */
  delay?: number;
  /** False hides the spinner but keeps its space, so content beside it stays put when loading starts or stops. */
  show?: boolean;
}

export function Spinner({ label, size = 14, delay = 400, show = true }: Props) {
  if (!show) return <span className="spinner idle" style={{ width: size, height: size }} aria-hidden="true" />;
  return <span className="spinner" style={{ width: size, height: size, animationDelay: `0ms, ${delay}ms` }} role="status" {...tooltip(label, "label")} />;
}
