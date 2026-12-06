import type { KeyboardEvent } from 'react';
import type { Project1961Data } from '../types';
import { useAppStore } from '../store/useAppStore';
import { ProjectFocus } from './TopBar';

export function PlotPicker({p1961,p1960,isMobile}:{p1961:Project1961Data;p1960:Project1961Data;isMobile:boolean}) {
  const he=useAppStore(s=>s.lang==='he'), scope=useAppStore(s=>s.activeProject), select=useAppStore(s=>s.selectPlot);
  const expanded=useAppStore(s=>s.planMode==='sheves_2026');
  function keys(e:KeyboardEvent<HTMLDivElement>) {
    const buttons=[...e.currentTarget.querySelectorAll<HTMLButtonElement>('.plot-grid button')], i=buttons.indexOf(e.target as HTMLButtonElement);
    if(i<0||!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
    e.preventDefault();e.stopPropagation();
    const step=(e.key==='ArrowRight')!==he?1:-1;
    buttons[e.key==='Home'?0:e.key==='End'?buttons.length-1:Math.max(0,Math.min(buttons.length-1,i+step))]?.focus();
  }
  return <div className="plot-picker" onKeyDown={keys}>
    {isMobile&&<div className="picker-scope"><ProjectFocus/><button type="button" id="mobile-choose-project"
      onClick={()=>useAppStore.getState().setChooserOpen(true)}>{he?'מידע על הפרויקטים':'Project info'}</button></div>}
    <h2>{he?'בחרו מגרש':'Choose a plot'}</h2><p>{he?'בחרו מגרש כדי לעיין בקומות ולצאת למרפסת.':'Choose a plot to explore its floors and balcony views.'}</p>
    {[p1961,p1960].filter(p=>scope==='both'||String(p.lottery_id)===scope).map(p=><section key={p.lottery_id}>
      <h3>{he?'פרויקט':'Project'} <bdi>{p.lottery_id}</bdi></h3>
      <div role="group" className="plot-grid" data-project={p.lottery_id} aria-label={`${he?'מגרשי הגרלה':'Plots in project'} ${p.lottery_id}`}>
        {p.plots.map(plot=><button type="button" key={plot.plot} aria-label={`${he?'מגרש':'Plot'} ${plot.plot} · ${p.lottery_id}`}
          onClick={()=>select(plot.plot)}><strong>{plot.plot}</strong><small>{expanded?'≈':''}{plot.apartments.length} {he?'יח״ד':'units'}</small></button>)}
      </div>
    </section>)}
  </div>;
}
