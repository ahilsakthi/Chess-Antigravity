// A screen that throws must never blank the whole app: show a plain message and keep the tab bar working.
import { Component, type ReactNode } from 'react';

interface State { failed: boolean }
export class ScreenGuard extends Component<{ children: ReactNode }, State> {
  override state: State = { failed: false };
  static getDerivedStateFromError(): State { return { failed: true }; }
  override componentDidCatch(e: unknown) { try { console.error('screen failed', e); } catch { /* ignore */ } }
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <section className="screen" role="alert">
        <div className="card card-warn"><p><strong>This page could not open.</strong></p><p className="muted">Pick another tab below, then come back. Your data is safe.</p>
          <button type="button" className="btn" onClick={() => this.setState({ failed: false })}>Try again</button></div>
      </section>
    );
  }
}
