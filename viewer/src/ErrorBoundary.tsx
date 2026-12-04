import { Component, type ReactNode } from 'react';

/** Catches a crash anywhere below and shows what went wrong, so a bug is never a blank page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) {
    return { err };
  }
  componentDidCatch(err: Error, info: { componentStack?: string | null }) {
    console.error('CodeMap crashed:', err, info.componentStack);
  }
  render() {
    const { err } = this.state;
    if (!err) return this.props.children;
    return (
      <div className="crash" role="alert">
        <div className="crash-card">
          <div className="crash-emoji">🐮💥</div>
          <h2>Something went wrong</h2>
          <p>CodeMap hit a problem drawing this page. Your code is untouched.</p>
          <pre>
            {String(err.stack ?? err.message)
              .split('\n')
              .slice(0, 8)
              .join('\n')}
          </pre>
          <button onClick={() => location.reload()}>Reload</button>
        </div>
      </div>
    );
  }
}
