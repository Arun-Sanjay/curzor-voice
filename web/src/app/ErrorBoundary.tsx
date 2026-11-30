// Keeps one broken view (the board, the practice app, a screen) from blanking
// the whole app: it shows a quiet card with a retry instead.

import { Component, type ErrorInfo, type ReactNode } from "react";

type Props = { children: ReactNode; label: string; className?: string };
type State = { error: Error | null };

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[ui] ${this.props.label} crashed`, error, info.componentStack);
  }

  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div className={`flex h-full w-full items-center justify-center p-6 ${this.props.className ?? ""}`}>
        <div className="max-w-sm rounded-2xl border border-line bg-ink-2 p-5 text-center">
          <div className="text-[15px] font-semibold text-fg">{this.props.label} hit a problem</div>
          <div className="mt-1 text-[13px] text-fg-3">{this.state.error.message}</div>
          <button type="button" className="btn-secondary mt-4" onClick={() => this.setState({ error: null })}>
            Try again
          </button>
        </div>
      </div>
    );
  }
}
