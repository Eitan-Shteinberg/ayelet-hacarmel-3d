import { useEffect, useRef, useState } from 'react';
import { Check, Share2, X } from 'lucide-react';
import { copyViewLink, type CopyViewResult } from '../lib/sceneClock';
import { useAppStore } from '../store/useAppStore';

export function CopyViewAction({ onCopy = copyViewLink, className = 'scene-control' }: {
  onCopy?: () => Promise<CopyViewResult>; className?: string;
}) {
  const he = useAppStore(s => s.lang === 'he');
  const [result, setResult] = useState<CopyViewResult | 'pending' | null>(null);
  const field = useRef<HTMLInputElement>(null), button = useRef<HTMLButtonElement>(null);
  const label = he ? 'העתקת קישור למבט' : 'Copy view link';
  const feedback = !result || result === 'pending' ? '' : result.status === 'copied'
    ? (he ? 'הקישור הועתק' : 'Link copied') : result.status === 'manual'
      ? (he ? 'העתיקו את הקישור הבא:' : 'Copy this view link:')
      : (he ? 'לא ניתן לשתף את המבט כרגע. נסו שוב מתוך אזור המודל.' : 'View not ready to share. Try again within the model.');
  useEffect(() => {
    if (!result || result === 'pending') return;
    if (result.status === 'manual') {
      field.current?.focus({preventScroll:true}); field.current?.select();
      return;
    }
    const timer = window.setTimeout(() => setResult(null), 3000);
    return () => window.clearTimeout(timer);
  }, [result]);
  function dismiss() { setResult(null); button.current?.focus({preventScroll:true}); }
  return <>
    <button type="button" ref={button} className={className} aria-label={label} title={label}
      disabled={result === 'pending'} onClick={async () => {
        setResult('pending');
        try { setResult(await onCopy()); } catch { setResult({status:'unavailable'}); }
      }}>
      {result && result !== 'pending' && result.status === 'copied' ? <Check aria-hidden="true" size={16}/> : <Share2 aria-hidden="true" size={16}/>}
    </button>
    <div className={feedback ? 'scene-share-feedback glass-panel pointer-events-auto z-50' : 'sr-only'}>
      <p role="status" aria-atomic="true">{feedback}</p>
      {result && result !== 'pending' && result.status === 'manual' && <div className="flex items-center gap-1">
        <input ref={field} type="url" readOnly dir="ltr" value={result.url} aria-label={label}
          className="w-56 max-w-[65vw] rounded bg-slate-950 p-1 text-slate-100"
          onFocus={e => e.currentTarget.select()} onKeyDown={e => {
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); dismiss(); }
          }} />
        <button type="button" className="scene-control" aria-label={he ? 'סגירה' : 'Dismiss link'} onClick={dismiss}>
          <X size={15} aria-hidden="true"/>
        </button>
      </div>}
    </div>
  </>;
}
