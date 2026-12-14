import { MathUtils, type PerspectiveCamera } from 'three';
import { clearSceneRect, measureSceneViewport, type CanvasSize } from '../lib/sceneViewport';
import './mapScale.css';

export function mapScale(range:number,fov:number,height:number) {
  const mPerPixel=2*range*Math.tan(MathUtils.degToRad(fov/2))/height;
  const max=mPerPixel*84,decade=10**Math.floor(Math.log10(max));
  const metres=(max>=5*decade?5:max>=2*decade?2:1)*decade;
  return {metres,pixels:metres/mPerPixel};
}

export function paintMapScale(camera:PerspectiveCamera,range:number,size:CanvasSize,flat:boolean) {
  const el=document.getElementById('top-map-scale');
  if(!el)return;
  const available=flat?clearSceneRect(measureSceneViewport(size,el)):null;
  if(!available||available.right-available.left<110||available.bottom-available.top<70){el.hidden=true;return;}
  const {metres,pixels}=mapScale(range,camera.getEffectiveFOV(),size.height);
  el.hidden=false;
  el.style.left=`${Math.round((size.left??0)+available.left+8)}px`;
  el.style.top=`${Math.round((size.top??0)+available.bottom-36)}px`;
  el.style.setProperty('--map-ruler',`${pixels.toFixed(2)}px`);
  const label=el.firstElementChild!;
  const text=`${Number(metres.toPrecision(3))} ${el.dataset.unit}`;
  if(label.textContent!==text)label.textContent=text;
}

export function MapScale({he}:{he:boolean}) {
  const title=he?'קנה מידה משוער בגובה מוקד המפה':'Approximate scale at map focus elevation';
  return <div id="top-map-scale" className="glass-panel" data-unit={he?'מ׳':'m'} aria-label={title} title={title} hidden>
    <span dir="auto"/><i aria-hidden="true"/>
  </div>;
}
