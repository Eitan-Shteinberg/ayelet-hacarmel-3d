import { Component, type ReactNode } from 'react';
import { useGLTF } from '@react-three/drei';
import { isTransientStatus } from '../lib/fetchRetry';

interface Props {
  children: ReactNode;
  glbUrl?: string;
}

interface State {
  failed: boolean;
  retries: number;
}

const retryDelays = [900, 2000];

function transientGlbError(error: Error) {
  // R3F wraps Three's HttpError in a plain Error, retaining only its message.
  const status = /(?:responded with|HTTP)\s+(\d{3})\b/i.exec(error.message);
  if (status) return isTransientStatus(Number(status[1]));
  return error.name !== 'AbortError' && /failed to fetch|networkerror|network request failed|load failed/i.test(error.message);
}

class AssetBoundary extends Component<Props, State> {
  state: State = { failed: false, retries: 0 };
  private timer: number | null = null;

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  componentDidCatch(error: Error) {
    const {glbUrl} = this.props;
    if (!glbUrl || !transientGlbError(error) || this.state.retries >= retryDelays.length) {
      console.warn('Scene layer unavailable', glbUrl, error);
      return;
    }
    this.timer = window.setTimeout(() => {
      this.timer = null;
      useGLTF.clear(glbUrl);
      this.setState(s => ({failed:false, retries:s.retries + 1}));
    }, retryDelays[this.state.retries]);
  }

  componentWillUnmount() {
    if (this.timer !== null) window.clearTimeout(this.timer);
  }

  render() {
    if (this.state.failed) return null;
    return this.props.children;
  }
}

export function GlbErrorBoundary(props: Props) {
  return <AssetBoundary key={props.glbUrl} {...props}/>;
}
