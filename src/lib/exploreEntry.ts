import type {CameraPose} from './cameraPose';

const projectKeys=['project','plot','apt','building','wing','view','pose','pin','slotA','slotB','cut','layers','category','guide','futrisk','approved','pace'];
export function exploreEntry(search:string,rollout:boolean) {
  const q=new URLSearchParams(search);
  const enabled=q.has('explore')?q.get('explore')==='1':rollout;
  const exact=projectKeys.some(k=>q.has(k));
  const postcard=enabled&&!exact&&q.has('card');
  const panorama=enabled&&!exact&&(postcard||!['plan','terrain','style','hour','season','vis'].some(k=>q.has(k)));
  return {enabled,panorama,postcard};
}

// Interpolate the two surveyed-scene compositions, not screen coordinates: portrait
// keeps a few terraces large while wider frames reveal the full neighborhood.
export function panoramaPose(width:number,height:number):CameraPose {
  const aspect=width/Math.max(1,height);
  const t=Math.max(0,Math.min(1,(aspect-.46)/(1.78-.46)));
  const mix=(a:number,b:number)=>a+(b-a)*t;
  return {eye:[mix(345,410),mix(272,290),mix(138,215)],
    target:[mix(-52,-120),mix(144,174),mix(-7,130)],fov:mix(64,46)+Math.min(5,Math.max(0,aspect-1.78)*6)};
}
