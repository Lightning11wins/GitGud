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

import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  /** Changing this clears a caught error, e.g. the path, so navigating away recovers. */
  resetKey?: unknown;
  children: ReactNode;
}

/** Shows an error with retry and reload buttons when rendering `children` throws, keeping the rest of the app usable. */
export class ErrorBoundary extends Component<Props, { error: { thrown: unknown } | null }> {
  state = { error: null as { thrown: unknown } | null };

  static getDerivedStateFromError(thrown: unknown) {
    return { error: { thrown } };
  }

  componentDidCatch(thrown: unknown, info: ErrorInfo) {
    console.error("Failed to render the page:", thrown, info.componentStack);
  }

  componentDidUpdate(prev: Props) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    const { thrown } = this.state.error;
    return (
      <div className="blankslate" role="alert">
        <h2>Failed to show this page</h2>
        <p>{thrown instanceof Error ? thrown.message : String(thrown)}</p>
        <div className="row" style={{ justifyContent: "center" }}>
          <button className="btn" onClick={() => this.setState({ error: null })}>
            Try again
          </button>
          <button className="btn" onClick={() => location.reload()}>
            Reload
          </button>
        </div>
      </div>
    );
  }
}
