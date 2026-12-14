import type { KeyboardEvent } from 'react';
import type { Project1961Data } from '../types';
import { useAppStore } from '../store/useAppStore';
import { ProjectFocus } from './TopBar';
import { deckGroup,seaClass,useDeckStudy } from '../lib/apartmentViews';

export function PlotPicker({p1961,p1960,isMobile}:{p1961:Project1961Data;p1960:Project1961Data;isMobile:boolean}) {
  const he=useAppStore(s=>s.lang==='he'), scope=useAppStore(s=>s.activeProject), select=useAppStore(s=>s.selectPlot);
  const plan=useAppStore(s=>s.planMode),expanded=plan==='sheves_2026';
  const {index,error,retry}=useDeckStudy();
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
        {p.plots.map(plot=>{
          const group=deckGroup(index,p.lottery_id,plan);
          const views=plot.apartments.map(a=>group?.get(a.id));
          const clear=views.filter(v=>v&&seaClass(v)==='clear').length,partial=views.filter(v=>v&&seaClass(v)==='partial').length;
          const unknown=views.filter(v=>!v||seaClass(v)==='unknown').length,glimpse=views.filter(v=>v?.clear===1).length;
          const score=group?`${clear} ${he?'פתוחות':'clear'} · ${partial} ${he?'חלקיות':'partial'} · ${glimpse} ${he?'הצצות':'glimpses'}${unknown?` · ${unknown} ${he?'לא ידועות':'unknown'}`:''}`:undefined;
          return <button type="button" key={plot.plot} aria-label={`${he?'מגרש':'Plot'} ${plot.plot} · ${p.lottery_id}`}
            aria-description={score} onClick={()=>select(plot.plot)}><strong>{plot.plot}</strong><small>{expanded?'≈':''}{plot.apartments.length} {he?'יח״ד':'units'}</small>
            {score&&<small className="plot-sea-score"><i className="view-dot" data-verdict={clear?'clear':partial?'partial':glimpse?'glimpse':'blocked'}/>{score}</small>}
          </button>;
        })}
      </div>
    </section>)}
    <small>{he?'מים ב־60 מ׳: פתוח 5–7, חלקי 2–4, הצצה 1. לפי כל הבינוי בתרחיש הפעיל.':'At 60 m past shore: clear 5–7, partial 2–4, glimpse 1. Includes all buildings in this scenario.'}</small>
    {error&&<p role="status">{he?'מדדי הים לא נטענו.':'Sea ratings unavailable.'} <button onClick={retry}>{he?'נסו שוב':'Retry'}</button></p>}
  </div>;
}
