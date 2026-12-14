import {Component,useEffect,useState,type ReactNode} from 'react';

type Props={children:ReactNode;he:boolean;retry:()=>void};
export class StudyPanelBoundary extends Component<Props,{failed:boolean}> {
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  componentDidCatch(error:Error){console.warn('Apartment panel unavailable',error);}
  render(){
    return this.state.failed?<p role="alert">{this.props.he?'לא ניתן לפתוח את כלי הדירות.':'The apartment tools could not open.'}
      {' '}<button type="button" onClick={this.props.retry}>{this.props.he?'נסו שוב':'Retry'}</button></p>:this.props.children;
  }
}

export function StudyPanelPending({he,retry}:{he:boolean;retry:()=>void}){
  const [delayed,setDelayed]=useState(false);
  useEffect(()=>{const timer=window.setTimeout(()=>setDelayed(true),8000);return ()=>clearTimeout(timer);},[]);
  return <p role="status">{delayed?(he?'כלי הדירות עדיין בטעינה.':'Apartment tools are still loading.'):(he?'טוען…':'Loading…')}
    {delayed&&<> <button type="button" onClick={retry}>{he?'נסו שוב':'Retry'}</button></>}</p>;
}
