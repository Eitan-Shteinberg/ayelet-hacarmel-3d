import { Component, Suspense, useCallback, useEffect, useState, type ReactNode } from 'react';
import { useGLTF } from '@react-three/drei';
import { isTransientStatus } from '../lib/fetchRetry';
import { reportLayerFailure } from '../lib/sceneIssues';
import {versionedAsset} from '../lib/assetRevision';

interface Props {
  children: ReactNode;
  glbUrl?: string;
  name?: string;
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
  private dismiss?: () => void;

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  componentDidCatch(error: Error) {
    const {glbUrl} = this.props;
    if (!glbUrl || !transientGlbError(error) || this.state.retries >= retryDelays.length) {
      console.warn('Scene layer unavailable', glbUrl, error);
      this.dismiss=reportLayerFailure(glbUrl?.split('/').pop()??this.props.name??'3D',()=>{
        this.dismiss?.();
        if(glbUrl)useGLTF.clear(glbUrl);
        this.setState({failed:false,retries:0});
      });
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
    this.dismiss?.();
  }

  render() {
    if (this.state.failed) return null;
    return this.props.children;
  }
}

export function GlbErrorBoundary(props: Props) {
  return <AssetBoundary key={props.glbUrl} {...props}/>;
}

function WaitingForMesh({url,onRetry}:{url:string;onRetry:()=>void}){
  useEffect(()=>{
    let dismiss:(()=>void)|undefined;
    const timer=setTimeout(()=>{dismiss=reportLayerFailure(url.split('/').pop()!,onRetry);},15_000);
    return ()=>{clearTimeout(timer);dismiss?.();};
  },[url,onRetry]);
  return null;
}

/** A stalled FileLoader promise is not a rejection. A deliberate retry needs a fresh
 * request key as well as a fresh suspense cache entry; do not loop on a slow mesh. */
export function GlbAsset({url,children}:{url:string;children:(effectiveUrl:string)=>ReactNode}){
  const [revision,setRevision]=useState(0);
  const effective=versionedAsset(revision?`${url}?retry=${revision}`:url);
  const next=useCallback(()=>{useGLTF.clear(effective);setRevision(n=>n+1);},[effective]);
  return <GlbErrorBoundary glbUrl={effective}><Suspense fallback={<WaitingForMesh url={url} onRetry={next}/>}>
    {children(effective)}
  </Suspense></GlbErrorBoundary>;
}
