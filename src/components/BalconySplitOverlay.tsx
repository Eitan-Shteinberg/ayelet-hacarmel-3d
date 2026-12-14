import { useLayoutEffect, useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { GripVertical } from 'lucide-react';
import { t } from '../i18n/translations';
import { COMPARISON_LETTERS } from '../lib/balconyComparison';
import { closeSplit, MAX_WIPE, MIN_WIPE, setSplitWipe, useBalconySplit } from '../store/balconySplit';
import type { ApartmentSlot, Language } from '../types';
import { SeaViewReadout } from './SeaViewReadout';
import {DeckWaterStudy} from './DeckWaterStudy';
import {slotIdentity} from '../lib/deckReading';
import {useAppStore} from '../store/useAppStore';

export function BalconySplitOverlay({ decks, lang }: { decks: readonly [ApartmentSlot, ApartmentSlot]; lang: Language }) {
  const wipe = useBalconySplit(s => s.wipe), evidence = useBalconySplit(s => s.evidence), he = lang === 'he';
  const plan=useAppStore(s=>s.planMode);
  const slider = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    slider.current?.focus({ preventScroll: true });
    const escape = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || (e.target instanceof Element && e.target.closest('dialog,[role=dialog],input'))) return;
      e.preventDefault(); e.stopPropagation(); closeSplit();
      document.querySelector<HTMLButtonElement>('.ab-split-toggle')?.focus({ preventScroll: true });
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, []);
  const name = he ? 'קו ההשוואה בין מרפסת A למרפסת B' : 'Balcony A/B wipe position';
  const adjust = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.parentElement!.getBoundingClientRect();
    if (rect.width > 0) setSplitWipe(100 * (event.clientX - rect.left) / rect.width);
  };
  function key(event: KeyboardEvent<HTMLDivElement>) {
    const delta = event.shiftKey ? 10 : 1;
    const next = { ArrowRight: wipe + delta, ArrowUp: wipe + delta, ArrowLeft: wipe - delta, ArrowDown: wipe - delta,
      Home: MIN_WIPE, End: MAX_WIPE, PageUp: wipe + 10, PageDown: wipe - 10 }[event.key];
    if (next !== undefined) { event.preventDefault(); event.stopPropagation(); setSplitWipe(next); }
  }
  return <div className="balcony-split-overlay" style={{ '--balcony-wipe': `${wipe}%` } as CSSProperties}>
    {decks.map((apt, i) => {
      const letter = COMPARISON_LETTERS[i], result = evidence?.[i], real = result?.aptId === apt.id ? result : null;
      return <section key={letter} className="balcony-side-card glass-panel" data-side={letter}
        aria-label={he ? `מרפסת ${letter}` : `Balcony ${letter}`}>
        <strong><bdi>{letter}</bdi> · {slotIdentity(apt,plan,lang)}</strong>
        <span>{t(lang,'eyeElevation')}: <bdi>{apt.eye_height_asl_m.toFixed(1)}</bdi> {t(lang,'aslShort')}</span>
        <DeckWaterStudy plot={apt.plot} aptId={apt.id} compact/>
        <details><summary>{he?'מה אם? שכבות מוצגות':'What if? Visible layers'}</summary>
          {real ? <SeaViewReadout result={real} lang={lang}/> : <span>{he ? 'מדידת קווי מבט לים אינה זמינה' : 'Sea sightline unavailable'}</span>}</details>
      </section>;
    })}
    <div ref={slider} className="balcony-wipe" role="slider" tabIndex={0} dir="ltr" aria-orientation="horizontal"
      aria-valuemin={MIN_WIPE} aria-valuemax={MAX_WIPE} aria-valuenow={wipe} aria-valuetext={`A ${wipe}% · B ${100-wipe}%`}
      aria-label={name} title={name} onKeyDown={key}
      onPointerDown={e => { if (e.button !== 0) return; e.currentTarget.focus(); e.currentTarget.setPointerCapture(e.pointerId); adjust(e); }}
      onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) adjust(e); }}>
      <span><GripVertical size={17} aria-hidden="true"/></span>
    </div>
  </div>;
}
