import { Component, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  failed: boolean;
  retries: number;
}

/**
 * Isolates optional 3D GLB mesh loads so a transient mobile/HTTP fetch abort
 * automatically retries once and never white-screens the whole app.
 */
export class GlbErrorBoundary extends Component<Props, State> {
  state: State = { failed: false, retries: 0 };
  private timer: number | null = null;

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  componentDidCatch() {
    if (this.state.retries < 1) {
      this.timer = window.setTimeout(() => {
        this.setState((s) => ({ failed: false, retries: s.retries + 1 }));
      }, 900);
    }
  }

  componentWillUnmount() {
    if (this.timer !== null) window.clearTimeout(this.timer);
  }

  render() {
    if (this.state.failed) return null;
    return this.props.children;
  }
}
