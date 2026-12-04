import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import type { Language, VisibilityMode } from '../types';
import type { PhotoReference } from '../lib/photoMatch';
import { photos } from '../lib/photoReferences';
import './photoComparison.css';

interface Props {
  lang: Language; frame: RefObject<HTMLDivElement | null>; readyId: string | null;
  onSelect: (p: PhotoReference) => void; onClose: () => void;
  air: VisibilityMode; setAir: (mode: VisibilityMode) => void;
}

export default function PhotoComparison({lang,frame,readyId,onSelect,onClose,air,setAir}: Props) {
  const he = lang === 'he', dialog = useRef<HTMLDialogElement>(null), closer = useRef<HTMLButtonElement>(null);
  const [photo,setPhoto] = useState(photos[0]);
  const [cover,setCover] = useState(50), [loaded,setLoaded] = useState(''), [failed,setFailed] = useState('');
  const { camera:c } = photo, ready = readyId === photo.id, imageReady = loaded === photo.id;
  const lens = `${c.verticalFov.toFixed(2)}°`;
  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el) return;
    el.showModal(); closer.current?.focus({preventScroll:true});
    return () => { if (el.open) el.close(); };
  }, []);
  useLayoutEffect(() => { onSelect(photo); }, [photo,onSelect]);
  return <dialog ref={dialog} className="photo-study" dir={he ? 'rtl' : 'ltr'} aria-labelledby="photo-study-title"
    onCancel={e => { e.preventDefault(); onClose(); }}
    onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); onClose(); } }}>
    <header>
      <div><h2 id="photo-study-title">{he ? 'השוואה לתצלומי נוף' : 'Landscape photo comparison'}</h2>
        <p>{he ? 'אותה מסגרת · התאמה משוערת' : 'Same frame · approximate registration'}</p></div>
      <button ref={closer} type="button" onClick={onClose}>{he ? 'חזרה למבט שלי' : 'Back to my view'}</button>
    </header>
    <div className="photo-mat">
      <div className="photo-frame" ref={frame} style={{'--photo-ratio':photo.width/photo.height} as CSSProperties}>
        {!ready && <span className="photo-loading">{he ? 'המודל זמין לאחר טעינת תבליט הקרקע הקיימת.' : 'The model requires the existing terrain to load.'}</span>}
        <img key={photo.id} src={`${import.meta.env.BASE_URL}photo-references/${photo.image}`} alt={photo.caption[lang]} decoding="async"
          onLoad={() => setLoaded(photo.id)} onError={() => setFailed(photo.id)}
          style={{clipPath:`inset(0 ${ready ? 100-cover : 0}% 0 0)`,visibility:failed === photo.id ? 'hidden' : 'visible'}}/>
        {ready && imageReady && cover>0 && cover<100 && <div className="photo-divider" style={{left:`${cover}%`}}/>}
      </div>
    </div>
    <div className="photo-controls">
      <div role="group" aria-label={he ? 'בחירת תצלום' : 'Reference photograph'} className="photo-row">
        {photos.map(p => <button key={p.id} type="button" aria-pressed={p.id===photo.id}
          onClick={() => {setPhoto(p);setCover(50);setFailed('');}}>
          {p.id==='east' ? (he?'מזרח · רכס הכרמל':'East · Carmel ridge') : (he?'מערב · הים':'West · Mediterranean')}
        </button>)}
      </div>
      <div className="photo-row photo-slider">
        <button type="button" disabled={!imageReady} onClick={() => setCover(100)}>{he?'תצלום':'Photo'}</button>
        <input type="range" dir="ltr" min="0" max="100" step="1" value={cover} disabled={!ready || !imageReady}
          aria-label={he?'שיעור התצלום במסגרת':'Photo coverage'} aria-valuetext={`${cover}%`}
          onChange={e => setCover(Number(e.target.value))}/>
        <button type="button" disabled={!ready} onClick={() => setCover(0)}>{he?'מודל':'Model'}</button>
      </div>
      {failed===photo.id && <p role="alert">{he?'טעינת התצלום נכשלה. אפשר עדיין לבחון את המודל.':'Photo unavailable. The fixed model view can still be examined.'}</p>}
      {!ready && <p role="status">{he?'השוואת המודל דורשת תבליט קיים בנקודת הצילום.' : 'Model comparison is available once the existing terrain is ready at this station.'}</p>}
      <p className="photo-credit"><bdi>{photo.title} · {photo.taken.slice(0,10)} · {photo.author}</bdi>{' · '}
        <a href={photo.source} target="_blank" rel="noreferrer">{he?'מקור':'Source'}</a>{' · '}
        <a href={photo.licenseUrl} target="_blank" rel="noreferrer">{photo.license}</a>{' · '}
        {he?'עותק מוקטן ל־WebP, ללא חיתוך':'Resized WebP, uncropped'}</p>
      <details>
        <summary>{he?'איך הותאמו המבטים ומה אפשר להשוות?':'How were the views matched?'}</summary>
        <p>{photo.caption[lang]}. {photo.registration[lang]}</p>
        <p>{photo.limitations[lang]}</p>
        <p>{he?'גובה עין משוער מעל פני הים':'Estimated eye elevation ASL'} <bdi>{c.eyeASL.toFixed(2)} m</bdi>{' · '}
          {he?'כיוון רשת / הטיה':'Grid heading / pitch'} <bdi>{c.heading.toFixed(2)}° / {c.pitch.toFixed(2)}°</bdi>{' · '}
          {he?'שדה ראייה אנכי':'Vertical FOV'} <bdi>{lens}</bdi>{' · '}
          {he?'הנחת גלגול: 0°. לא נמדדו גובה חצובה או כיוון במצפן.':'Roll assumed 0°. Tripod height and compass orientation were not measured.'}</p>
        <p><bdi>{c.model} · {c.focalMm} mm · {photo.width} × {photo.height} · {photo.taken}</bdi>{' '}
          {he?'(זמן מקומי במצלמה)':'(camera-local time)'}{' · '}
          <a href={photo.station.source} target="_blank" rel="noreferrer">{he?'מקור למיקום':'Station evidence'}</a>{' · '}
          <a href={c.opticsSource} target="_blank" rel="noreferrer">{he?'נתוני העדשה והמצלמה':'Camera specifications'}</a>
          {photo.controls.map(s => <span key={s.url}>{' · '}<a href={s.url} target="_blank" rel="noreferrer">{s.name}</a></span>)}</p>
        <p><a href={photo.original} target="_blank" rel="noreferrer">{he?'התצלום המקורי ברזולוציה מלאה':'Full-resolution original photograph'}</a></p>
        <p>{he?'כיוון השמש חושב מזמן הצילום (שעון ישראל UTC+02), אך החשיפה והאובך להמחשה. המודל מציג תבליט קיים וצבעי קרקע משנת 2021. אין כאן אימות של בנייה, מיקום כל עץ או הראות לים ביום הצילום.'
          :'Sun direction uses the capture timestamp (Israel standard time, UTC+02). Exposure and haze are illustrative. Existing terrain, 2021 ground imagery, modeled buildings and trees do not verify construction or sea visibility on the capture date.'}</p>
        <div className="photo-row" role="group" aria-label={he?'ראות במודל בלבד':'Model visibility only'}>
          {(['clear','hazy'] as const).map(mode => <button type="button" key={mode} aria-pressed={air===mode} onClick={() => setAir(mode)}>
            {mode==='clear' ? (he?'מודל · בהיר':'Model · clear') : (he?'מודל · אובך':'Model · coastal haze')}</button>)}
        </div>
      </details>
    </div>
  </dialog>;
}
