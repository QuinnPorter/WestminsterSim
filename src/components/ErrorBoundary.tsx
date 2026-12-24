import React from 'react';
import { createIdbBackend } from '../store/saveBackend';

interface Props {
  children: React.ReactNode;
}

interface State {
  hasError: boolean;
}

/** Top-level safety net: if any screen throws during render, show a recoverable
 *  fallback instead of a blank white screen. The way out leaves every save alone. */
export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('Westminster.sim: render error', error, info.componentStack);
  }

  private backToMenu = async () => {
    // the career on screen keeps its slot; it just isn't reopened on launch, in
    // case it is what caused the crash
    try {
      await createIdbBackend().setActive(null);
    } catch (e) {
      console.error('Westminster.sim: could not close the career', e);
    }
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) return this.props.children;

    return (
      <div className="shell">
        <div className="screen" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div className="card" style={{ maxWidth: 420, textAlign: 'center' }}>
            <h2 style={{ marginTop: 0 }}>Something went wrong</h2>
            <p style={{ color: 'var(--muted)' }}>
              The game hit an unexpected error. Your careers are still saved: go back to the menu
              to load one or start another.
            </p>
            <button className="btn" onClick={this.backToMenu}>Back to the menu</button>
          </div>
        </div>
      </div>
    );
  }
}
