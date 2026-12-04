import { useEffect, useRef } from 'react';
import { ArrowLeft, ArrowRight, Building2, FileText, Layers, Languages, Mountain, Sunset, X } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import type { ProjectScope } from '../types';
import './sceneNavigation.css';

export function WelcomeChooser() {
  const lang = useAppStore((s) => s.lang);
  const toggleLang = useAppStore((s) => s.toggleLang);
  const chooserOpen = useAppStore((s) => s.chooserOpen);
  const setActiveProject = useAppStore((s) => s.setActiveProject);
  const setChooserOpen = useAppStore((s) => s.setChooserOpen);
  const setLightingMood = useAppStore((s) => s.setLightingMood);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (chooserOpen && dialog.current && !dialog.current.open) {
      dialog.current.showModal();
      heading.current?.focus({ preventScroll: true });
    }
  }, [chooserOpen]);

  if (!chooserOpen) return null;

  const isHe = lang === 'he';
  const ArrowIcon = isHe ? ArrowLeft : ArrowRight;

  const pick = (scope: ProjectScope) => {
    setActiveProject(scope, true);
  };

  return (
    <dialog
      ref={dialog}
      className="project-welcome"
      aria-labelledby="project-question"
      aria-describedby="project-guidance"
      onCancel={(event) => { event.preventDefault(); setChooserOpen(false); }}
      onKeyDown={(event) => event.stopPropagation()}
      onClick={(event) => { if (event.target === event.currentTarget) setChooserOpen(false); }}
    >
      <div
        className="project-welcome-panel glass-panel custom-scroll rounded-3xl w-full max-w-[460px] p-4 sm:p-6 shadow-2xl border border-slate-500/35 space-y-4"
      >
        {/* Top Row: Brand + Instant Language Switch */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="w-8 h-8 rounded-2xl bg-gradient-to-br from-blue-500 to-sky-400 flex items-center justify-center shadow-lg shadow-sky-500/25 shrink-0">
              <Mountain className="w-4 h-4 text-white" />
            </div>
            <div>
              <h1 className="text-sm sm:text-base font-bold text-white leading-tight">
                {isHe ? 'איילת הכרמל • טירת כרמל' : 'Ayelet HaCarmel • Tirat Carmel'}
              </h1>
              <p className="text-[11px] text-slate-300 leading-tight mt-0.5">
                {isHe ? (
                  <>
                    מודל תלת־ממדי אינטראקטיבי · תב״ע{' '}
                    <span dir="ltr" className="inline-block whitespace-nowrap">
                      355-0578310
                    </span>
                  </>
                ) : (
                  'Interactive 3D Hillside Model · Plan 355-0578310'
                )}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button type="button" onClick={toggleLang}
              aria-label={isHe ? 'החלפה לאנגלית' : 'Switch to Hebrew'}
              className="min-h-10 min-w-10 px-2 rounded-full text-xs font-bold bg-slate-800/90 hover:bg-slate-700 text-sky-300 border border-slate-600/60 flex items-center justify-center gap-1 cursor-pointer">
              <Languages className="w-3.5 h-3.5" />
              <span lang={isHe ? 'en' : 'he'}>{isHe ? 'EN' : 'עב'}</span>
            </button>
            <button type="button" onClick={() => setChooserOpen(false)}
              aria-label={isHe ? 'סגירת בחירת הפרויקט' : 'Close project chooser'}
              className="scene-control">
              <X size={15} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Core First Question */}
        <div className="space-y-1">
          <h2 ref={heading} id="project-question" tabIndex={-1} className="text-base sm:text-lg font-extrabold text-white">
            {isHe ? 'באיזו הגרלה תרצו לצפות?' : 'Which project would you like to explore?'}
          </h2>
          <p id="project-guidance" className="text-xs text-slate-300">
            {isHe
              ? 'בחרו פרויקט, מגרש וקומה לביקור במרפסת. החלפת פרויקט אינה משנה את תרחיש התכנון.'
              : 'Choose a project, plot and floor to visit a model balcony. Switching projects keeps your planning scenario.'}
          </p>
        </div>

        {/* 3 Clear Tactile Project Choices */}
        <div className="project-choices space-y-2.5">
          {/* Option 1: Project 1961 */}
          <button
            type="button"
            onClick={() => pick('1961')}
            className="w-full text-start rounded-2xl p-3.5 bg-slate-900/75 hover:bg-blue-950/65 border border-blue-400/35 hover:border-blue-400 transition-all group cursor-pointer shadow-md"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-blue-500 ring-2 ring-blue-300/50 shrink-0" />
                <span className="text-sm sm:text-base font-bold text-white">
                  {isHe ? 'הגרלה 1961' : 'Project 1961'}
                </span>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-blue-500/20 text-blue-200 border border-blue-400/30">
                  {isHe ? 'מתחם 71087' : 'Complex 71087'}
                </span>
              </div>
              <ArrowIcon className="choice-arrow w-4 h-4 text-blue-300 shrink-0" />
            </div>
            <div className="mt-1.5 text-xs text-slate-200 flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>
                {isHe ? (
                  <>
                    8 מגרשים (<span dir="ltr" className="inline-block">1, 3–8, 16</span>)
                  </>
                ) : (
                  '8 plots (1, 3–8, 16)'
                )}
              </span>
              <span className="text-slate-500">·</span>
              <span>
                {isHe ? (
                  <>
                    90 יח״ד (שבס משוער <span dir="ltr" className="inline-block">~107</span>)
                  </>
                ) : (
                  '90 base (~107 Sheves est.)'
                )}
              </span>
              <span className="text-slate-500">·</span>
              <span>{isHe ? 'עד 8 קומות' : 'Up to 8 floors'}</span>
            </div>
          </button>

          {/* Option 2: Project 1960 */}
          <button
            type="button"
            onClick={() => pick('1960')}
            className="w-full text-start rounded-2xl p-3.5 bg-slate-900/75 hover:bg-amber-950/55 border border-amber-400/35 hover:border-amber-400 transition-all group cursor-pointer shadow-md"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-400 ring-2 ring-amber-200/50 shrink-0" />
                <span className="text-sm sm:text-base font-bold text-white">
                  {isHe ? 'הגרלה 1960' : 'Project 1960'}
                </span>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-amber-500/20 text-amber-200 border border-amber-400/30">
                  {isHe ? 'מתחם 71088' : 'Complex 71088'}
                </span>
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-emerald-500/20 text-emerald-200 border border-emerald-400/35">
                  <FileText className="w-3 h-3" />
                  {isHe ? 'רישום מקדמי: 190' : 'Preliminary filing: 190'}
                </span>
              </div>
              <ArrowIcon className="choice-arrow w-4 h-4 text-amber-300 shrink-0" />
            </div>
            <div className="mt-1.5 text-xs text-slate-200 flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>
                {isHe ? (
                  <>
                    9 מגרשים (<span dir="ltr" className="inline-block">29–37</span>)
                  </>
                ) : (
                  '9 plots (29–37)'
                )}
              </span>
              <span className="text-slate-500">·</span>
              <span>{isHe ? '160 יח״ד בתב״ע' : '160 statutory units'}</span>
              <span className="text-slate-500">·</span>
              <span>{isHe ? '9 קומות ברישום המקדמי' : '9 floors in preliminary filing'}</span>
            </div>
          </button>

          {/* Option 3: Both 1961 + 1960 */}
          <button
            type="button"
            onClick={() => pick('both')}
            className="w-full text-start rounded-2xl p-3.5 bg-gradient-to-r from-blue-950/60 via-slate-900/80 to-amber-950/55 hover:from-blue-900/70 hover:to-amber-900/60 border border-slate-500/45 hover:border-sky-300/70 transition-all group cursor-pointer shadow-md"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-sky-300 shrink-0" />
                <span className="text-sm sm:text-base font-bold text-white">
                  {isHe ? (
                    <>
                      שניהם יחד (<span dir="ltr" className="inline-block">1961 + 1960</span>)
                    </>
                  ) : (
                    'Both Projects (1961 + 1960)'
                  )}
                </span>
              </div>
              <ArrowIcon className="choice-arrow w-4 h-4 text-slate-200 shrink-0" />
            </div>
            <div className="mt-1 text-xs text-slate-300 flex items-center gap-2">
              <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>
                {isHe
                  ? 'כל 17 המגרשים יחד • השוואת גבהים, צללים וקווי ראייה במודל'
                  : 'All 17 plots together • Compare elevations, shadows and modeled sightlines'}
              </span>
            </div>
          </button>
        </div>

        <div className="border-t border-slate-700/60 pt-1.5">
          <button type="button"
            className="inline-flex min-h-10 items-center gap-2 rounded-xl px-2 text-xs font-semibold text-amber-200 hover:bg-amber-950/40 cursor-pointer"
            onClick={() => { setLightingMood('sunset'); pick('both'); }}>
            <Sunset size={16} aria-hidden="true" />
            {isHe ? 'שני הפרויקטים באור שקיעה' : 'Preview both in sunset light'}
          </button>
        </div>
        <div className="text-[11px] text-slate-300 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <span>
            {isHe ? '1,736 נקודות מדידה • קנה מידה 1:1' : '1,736 survey spots • 1:1 true scale'}
          </span>
          <span>{isHe ? 'המבטים מהמרפסות להמחשה' : 'Balcony views are illustrative'}</span>
        </div>
      </div>
    </dialog>
  );
}
