import {ArrowUpRight,Compass,MapPin,Mountain,Route,Search,Waypoints} from 'lucide-react';
import {useAppStore} from '../store/useAppStore';
import {openSurface,showProjects,startExploration,startRidgeTour,useExploration} from '../store/exploration';
import './scenic.css';
import {SatelliteControl} from './SatelliteControl';

export function ScenicOpening(){
  const he=useAppStore(s=>s.lang==='he'),proposed=useAppStore(s=>s.terrainMode==='proposed');
  const offline=useExploration(s=>s.noRenderer);
  return <section className="scenic-overlook" id="scenic-opening" aria-labelledby="scenic-title">
    <header className="scenic-mast">
      <div className="scenic-mast-place"><Mountain size={21} aria-hidden="true"/>{he?'אטלס הכרמל':'Carmel atlas'}</div>
      <nav aria-label={he?'ניווט בסביבה':'Explore the area'}>
        <button id="scenic-places" onClick={()=>openSurface('places')}><Search size={16}/>{he?'מקומות':'Places'}</button>
        <button id="scenic-projects" onClick={showProjects}>{he?'פרויקטים':'Projects'}</button>
        <button lang={he?'en':'he'} onClick={()=>useAppStore.getState().toggleLang()}>{he?'EN':'עברית'}</button>
      </nav>
    </header>
    <div className="scenic-map-control"><SatelliteControl/></div>
    <div className="scenic-caption">
      <p className="scenic-kicker"><MapPin size={14}/>{he?'טירת כרמל · חוף הים התיכון':'Tirat Carmel · Mediterranean coast'}</p>
      <h1 id="scenic-title">{he?'בין ההר לים':'Where the Carmel meets the sea'}</h1>
      <p className="scenic-intro">{he?'המדרגות של איילת הכרמל, העיר וקו החוף — נוף אחד שאפשר לגלות בקצב שלכם.':'Follow the terraces of Ayelet HaCarmel down through the city to the shoreline.'}</p>
      <div className="scenic-actions">
        {!offline&&<button className="scenic-primary" id="scenic-fly" onClick={e=>startExploration(undefined,e.currentTarget)}><Compass size={18}/>{he?'טיסה חופשית':'Fly freely'}</button>}
        <button id="scenic-tour" onClick={e=>offline?openSurface('stops'):startRidgeTour(e.currentTarget)}><Route size={18}/>{he?'סיור מהרכס לים':'Take the tour'}</button>
      </div>
      <div className="scenic-foot"><span>{proposed?(he?'בינוי מוצע · המחשה בלבד':'Proposed buildings · illustrative'):(he?'מצב קיים במודל':'Modeled existing terrain')}</span>
        <button id="scenic-stops" onClick={()=>openSurface('stops')}>{he?'תחנות לקריאה':'Read the stops'}<ArrowUpRight size={14}/></button>
        <button id="scenic-notes" onClick={()=>openSurface('notes')}><Waypoints size={14}/>{he?'יומן שטח':'Field Notes'}</button></div>
    </div>
  </section>;
}
