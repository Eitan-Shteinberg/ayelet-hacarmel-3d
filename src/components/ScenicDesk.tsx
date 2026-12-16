import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {X} from 'lucide-react';
import type {Project1961Data} from '../types';
import type {NearbyDirectory} from '../lib/nearby';
import {SCENIC_STOPS} from '../lib/scenicStops';
import {compositionKey,enableNotes,noteObservation,noteStill,resetNotes,useFieldNotes} from '../lib/fieldNotes';
import {postcardLink} from '../lib/postcard';
import {getSeasonSolarPresets} from '../lib/solar';
import {useSceneIssues} from '../lib/sceneIssues';
import {ExplorePlaces} from './ExplorePlaces';
import {RegionalInsetMap} from './RegionalInsetMap';
import './nearby.css';
import {canJumpToPlace,type ExplorePlace} from '../lib/explorePlaces';
import {useAppStore} from '../store/useAppStore';
import {useDrone} from '../store/drone';
import {useFlightGuide,type StopId} from '../store/flightGuide';
import {backToFlight,closeSurface,initialExploreSearch,inspectionHeight,openSurface,showProjects,startExploration,useExploration} from '../store/exploration';
import type {BoundsEN} from '../lib/geo';
import './scenic.css';

function Sheet({title,children,onClose,compose=false}:{title:string;children:ReactNode;onClose:()=>void;compose?:boolean}) {
  const ref=useRef<HTMLDialogElement>(null),he=useAppStore(s=>s.lang==='he');
  useLayoutEffect(()=>{
    const el=ref.current!,previous=document.activeElement;
    if(typeof el.showModal==='function')el.showModal();else el.setAttribute('open','');
    return ()=>{el.close?.();if(previous instanceof HTMLElement&&previous.isConnected)previous.focus({preventScroll:true});};
  },[]);
  return <dialog ref={ref} className="scenic-dialog" data-compose={compose||undefined} aria-labelledby="scenic-dialog-title"
    onCancel={e=>{e.preventDefault();onClose();}} onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();onClose();}}}>
    <header><h2 id="scenic-dialog-title">{title}</h2><button aria-label={he?'חזרה':'Back'} onClick={onClose}><X size={18}/></button></header>
    <div className="scenic-dialog-body">{children}</div>
  </dialog>;
}
async function copyLink(url:string) {
  try{if(navigator.clipboard){await navigator.clipboard.writeText(url);return true;}}catch{/* Selectable link remains available. */}
  return false;
}
function SavedLink({link}:{link:{url:string;copied:boolean}|null}) {
  const he=useAppStore(s=>s.lang==='he');
  if(!link)return null;
  return <label role="status">{link.copied?(he?'הקישור הועתק':'Link copied'):(he?'קישור להעתקה':'Link to copy')}
    <input id="postcard-link" readOnly dir="ltr" value={link.url} onFocus={e=>e.target.select()}/></label>;
}
function FieldNotes() {
  const lang=useAppStore(s=>s.lang),he=lang==='he',{enabled,progress:p,durable}=useFieldNotes();
  const proposed=useAppStore(s=>s.terrainMode==='proposed');
  const fix=useFlightGuide(s=>s.fix);
  const stop=fix&&SCENIC_STOPS.find(s=>['ridge','sea','bend'].includes(s.id)&&Math.hypot(s.point[0]-fix.position[0],s.point[2]-fix.position[2])<=200);
  const [recorded,setRecorded]=useState<boolean|null>(null);
  return <><p>{he?'שלוש תצפיות לבחירה. היומן נשמר רק כאן; אין ניקוד, מעקב אחר מסלול או צורך לפתוח תחנות.':'Three optional observations, saved only on this device. No scores, route history or locked places.'}</p>
    {!enabled?<button id="notes-enable" onClick={()=>enableNotes(true)}>{he?'פתיחת יומן מקומי':'Start local notes'}</button>:<>
      <ul className="scenic-notes-list">{[
        [p.hill&&p.water,he?'שני אופקים':'Two horizons',he?'הביטו לים מהרכס ולכרמל מהמים.':'Look out to sea from the ridge and inland from the water.'],
        [p.bend,he?'מצאו את העיקול':'Find the bend',he?'זהו את הכיכר המתוכננת בין שורות הבינוי.':'Find the proposed roundabout between the terraces.'],
        [p.light,he?'אותו נוף, אור אחר':'Same place, different light',he?'שמרו קישור לאותו מבט באור יום ובשקיעה.':'Save the same composition in daylight and at sunset.'],
      ].map(([done,name,descr])=><li key={String(name)}><strong>{done?'✓ ':''}{name} · {done?(he?'נרשם':'Recorded'):(he?'פתוח':'Open')}</strong>{descr}</li>)}</ul>
      {stop&&fix&&<button disabled={stop.id==='bend'&&!proposed} onClick={()=>setRecorded(noteObservation(stop.id,fix,stop.point,false,proposed))}>{he?'רישום התצפית הנוכחית':'Record this observation'}</button>}
      {recorded!==null&&<p role="status">{recorded?(he?'התצפית נרשמה':'Observation recorded'):(he?'כוונו את המבט לכיוון המתואר, או קראו את התחנה הנייחת.':'Face the subject described above, or read the stationary stop.')}</p>}
      {!durable&&<p role="status">{he?'האחסון חסום; היומן זמין לביקור זה.':'Storage is unavailable; notes work for this visit.'}</p>}
      <div className="scenic-row"><button onClick={resetNotes}>{he?'איפוס היומן':'Reset notes'}</button>
        <button onClick={()=>enableNotes(false)}>{he?'כיבוי ומחיקה':'Turn off and erase'}</button></div>
    </>}
    <button onClick={()=>openSurface('stops')}>{he?'קריאת התחנות ללא תנועה':'Read the stationary stops'}</button></>;
}
function StopReader({directory,crest}:{directory:NearbyDirectory|null;crest?:BoundsEN}) {
  const lang=useAppStore(s=>s.lang),he=lang==='he',offline=useExploration(s=>s.noRenderer),flying=useDrone(s=>s.active);
  const notes=useFieldNotes(s=>s.enabled);
  const q=new URLSearchParams(initialExploreSearch);
  const [id,select]=useState<StopId>(()=>SCENIC_STOPS.find(s=>s.id===q.get('chapter'))?.id??'ridge');
  const [proposed,showProposal]=useState(()=>q.has('chapter')&&q.has('studyTerrain')?
    q.get('studyTerrain')==='proposed':useAppStore.getState().terrainMode==='proposed');
  const [mood,setMood]=useState<'day'|'sunset'>(q.get('light')==='sunset'?'sunset':'day');
  const [link,setLink]=useState<{url:string;copied:boolean}|null>(null),[recorded,record]=useState(false);
  const stop=SCENIC_STOPS.find(s=>s.id===id)!;
  return <><p>{he?'חמישה מבטים ללא אנימציה. בחרו תחנה לקריאה; הטיסה נפתחת רק בבחירה מפורשת.':'Five stationary views. Choose a chapter to read; flight starts only when you choose it.'}</p>
    <div className="scenic-stops">{SCENIC_STOPS.map((s,i)=><button key={s.id} data-static-stop={s.id} aria-pressed={id===s.id}
      onClick={()=>{select(s.id);setLink(null);record(false);}}><bdi>{String(i+1).padStart(2,'0')}</bdi>{s.name[lang]}</button>)}</div>
    <section aria-live="polite"><h3><strong>{stop.name[lang]}</strong></h3><p>{id==='bend'&&!proposed?
      (he?'במצב הקיים אין כאן כיכר מתוכננת. אפשר לקרוא על החלופה בלי לשנות את סצנת הטיסה.':'The proposed roundabout is not part of the existing scene. Read the proposal without changing your flight scene.'):stop.description[lang]}</p>
      {id==='bend'&&!proposed&&<button id="read-proposed-bend" onClick={()=>showProposal(true)}>{he?'קריאת התחנה המוצעת':'Read the proposed stop'}</button>}</section>
    {offline&&directory&&<RegionalInsetMap directory={directory} bounds={directory.regional_bounds_local} crest={crest} coast={directory.coastline}
      origin={{name:stop.name[lang],pos:[stop.point[0],-stop.point[2]]}} selected={null} lang={lang}/>}
    {!offline&&<button onClick={e=>{if(flying){closeSurface();useFlightGuide.getState().send({kind:'stop',stop:id});}
      else startExploration({kind:'stop',stop:id},e.currentTarget);}}>{he?'מעבר למבט הסטטי בתלת־ממד':'Open this still stop in 3D'}</button>}
    {notes&&<>
      {['ridge','sea','bend'].includes(id)&&<button id="static-observe" disabled={id==='bend'&&!proposed} onClick={()=>record(noteObservation(id,null,stop.point,true,proposed))}>{recorded?(he?'נרשם':'Recorded'):(he?'רישום התצפית ביומן':'Record this observation')}</button>}
      <div className="scenic-row">{(['day','sunset'] as const).map(m=><button key={m} aria-pressed={mood===m}
        onClick={()=>{setMood(m);setLink(null);}}>{m==='day'?(he?'אור יום':'Daylight'):(he?'שקיעה':'Sunset')}</button>)}</div>
      <p>{mood==='sunset'?(he?'תרחיש שקיעה: השמש נמוכה מעל הים במערב.':'Sunset study: the sun is low over the Mediterranean to the west.'):(he?'תרחיש יום: אור גבוה יותר חושף את הטופוגרפיה של המדרון.':'Daylight study: a higher sun reveals the slope of the terraces.')}</p>
      <button onClick={async()=>{const u=new URL(location.pathname,location.origin);u.search=new URLSearchParams({explore:'1',chapter:id,light:mood,studyTerrain:proposed?'proposed':'existing',lang}).toString();
        noteStill(`static:${id}`,mood);setLink({url:u.href,copied:await copyLink(u.href)});}}>{he?'שמירת קישור לתחנה':'Save a stationary chapter link'}</button>
      <SavedLink link={link}/><button onClick={()=>openSurface('notes')}>{he?'ליומן השטח':'View Field Notes'}</button>
    </>}
  </>;
}
function Compose() {
  const s=useAppStore(),he=s.lang==='he',fix=useFlightGuide(g=>g.fix),stop=useFlightGuide(g=>g.stop),reason=useFlightGuide(g=>g.reason);
  const clean=useFlightGuide(g=>g.clean),[link,setLink]=useState<{url:string;copied:boolean}|null>(null);
  const light=getSeasonSolarPresets(s.season),mood=Math.abs(s.sunHour-light.sunset)<.02?'sunset':Math.abs(s.sunHour-light.day)<.02?'day':null;
  const url=fix&&!reason?postcardLink(location.href,fix,{...s,stop,clean}):null;
  return <><div className="scenic-row">{(['day','sunset'] as const).map(m=><button key={m} aria-pressed={mood===m}
      onClick={()=>{s.setLightingMood(m);setLink(null);}}>{m==='day'?(he?'אור יום':'Daylight'):(he?'שקיעה':'Sunset')}</button>)}
      <button aria-pressed={clean} onClick={()=>{useFlightGuide.setState({clean:!clean});setLink(null);}}>{he?'ללא רחפן בתמונה':'Clean framing'}</button></div>
    <button id="save-postcard" disabled={!url} onClick={async()=>{if(!url||!fix)return;if(mood)noteStill(compositionKey(fix),mood);
      setLink({url,copied:await copyLink(url)});}}>{he?'שמירת קישור לגלויה':'Save postcard link'}</button>
    {!url&&<p role="status">{he?'אין עדיין מבט פנוי ומאומת לשיתוף.':'No validated clear viewpoint is available to share yet.'}</p>}<SavedLink link={link}/>
    <small>{s.terrainMode==='existing'?(he?'שטח קיים במודל':'Modeled existing terrain'):(he?'בינוי מוצע להמחשה':'Illustrative proposed construction')}
      {' · '}{s.planMode==='base_2019'?(he?'זכויות סטטוטוריות':'Statutory allocation'):(he?'חלופת בינוי מורחבת, לא היתר':'Expanded scenario, not a permit')}
      {s.aerialVisible&&' · © Esri World Imagery · Vantor'}</small>
  </>;
}
type Props={project:Project1961Data;directory:NearbyDirectory|null;directoryError:boolean;retryDirectory:()=>void;crest?:BoundsEN};
export default function ScenicDesk({project,directory,directoryError,retryDirectory,crest}:Props){
  const {surface,inspecting,noRenderer}=useExploration(),lang=useAppStore(s=>s.lang),he=lang==='he',flying=useDrone(s=>s.active);
  const reason=useFlightGuide(s=>s.reason),fix=useFlightGuide(s=>s.fix);
  const flightStatus=useDrone(s=>s.telemetry.status),missing=useSceneIssues(s=>s.layers);
  const rejected=!!reason&&(reason!=='layers'||flightStatus==='blocked');
  const [place,choose]=useState<ExplorePlace|null>(null);
  useEffect(()=>{if(surface!=='places')choose(null);},[surface]);
  if(inspecting)return <div className="scenic-return"><button id="back-to-flight" onClick={backToFlight}>{he?'חזרה לרחפן':'Back to flight'} · <bdi>{Math.round(inspectionHeight()??0)} m ASL</bdi></button></div>;
  if(!surface)return null;
  if(surface==='received')return <section className="scenic-received" aria-live="polite">
    <strong>{rejected?(he?'המבט השמור חסום':'Saved view unavailable'):!fix?(he?'בדיקת המבט…':'Checking the viewpoint…'):(he?'גלויה מטירת כרמל':'A postcard from Tirat Carmel')}</strong>
    <p>{rejected?(he?'המודל לא אישר מרווח בטוח. בחרו תחנה במקום.':'The modeled scene could not clear this pose. Choose a stop instead.'):
      (he?'מבט נייח מהמודל · לא תצלום':'Stationary model view · not a photograph')}</p>
    {reason==='layers'&&[...missing].map(([file,retry])=><button key={file} onClick={retry}>{he?'ניסיון נוסף':'Retry'} · <bdi>{file}</bdi></button>)}
    <div className="scenic-row">{fix&&!reason&&<button id="postcard-fly" onClick={closeSurface}>{he?'טיסה מכאן':'Fly from here'}</button>}
      <button onClick={()=>openSurface('stops')}>{he?'תחנות':'Stops'}</button><button onClick={()=>{useDrone.getState().exit();closeSurface();}}>{he?'יציאה':'Exit'}</button></div>
    </section>;
  const titles={places:he?'גילוי מקומות':'Discover places',stops:he?'מהרכס לים':'Ridge to Sea',notes:he?'יומן שטח':'Field Notes',
    compose:he?'גלויה מהמודל':'Compose a postcard',invalid:he?'המבט לא זוהה':'Unrecognized postcard'};
  return <Sheet title={titles[surface]} onClose={closeSurface} compose={surface==='compose'}>
    {surface==='places'&&<><ExplorePlaces lang={lang} directory={directory} project={project} onChoose={choose}/>
      {directoryError&&<button onClick={retryDirectory}>{he?'טעינה מחדש של מדריך המקומות':'Retry the place directory'}</button>}
      {place&&<section aria-live="polite"><h3><strong>{place.name[lang]}</strong></h3><p>{place.description[lang]}</p>
        {!canJumpToPlace(place)&&directory&&<RegionalInsetMap directory={directory} bounds={directory.regional_bounds_local} crest={crest}
          coast={directory.coastline} origin={{name:directory.neighborhood_center[he?'name_he':'name_en'],pos:directory.neighborhood_center.pos_local}}
          selected={directory.places.find(p=>p.id===place.id)??null} lang={lang}/>}
        <div className="scenic-row">{canJumpToPlace(place)&&!noRenderer&&<button id="place-jump" onClick={e=>startExploration(place.stop?{kind:'stop',stop:place.stop}:{kind:'jump',point:place.point},e.currentTarget)}>{he?'קפיצה למבט במודל':'Jump to a modeled view'}</button>}
          {place.plot&&<button onClick={()=>{showProjects();useAppStore.getState().selectPlot(place.plot!,null,'half',place.building);}}>{he?'בדיקת המגרש':'Inspect plot'}</button>}</div></section>}
    </>}
    {surface==='stops'&&<StopReader directory={directory} crest={crest}/>}{surface==='notes'&&<FieldNotes/>}{surface==='compose'&&flying&&<Compose/>}
    {surface==='invalid'&&<><p>{he?'נתוני הגלויה אינם תקינים. לא הוחלף המבט במיקום אחר.':'This link does not describe a valid still. No substitute viewpoint was selected.'}</p>
      <button onClick={()=>openSurface('stops')}>{he?'בחירת תחנה':'Choose a stop'}</button></>}
  </Sheet>;
}
