import { PerspectiveCamera, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { labelRect, layoutNearby, nearbyCandidates, NearbyRoadIndex, type PlacedLabel } from './nearbyLabels';
import type { ExistingPlace, LocalEN, NearbyDirectory, PlannedPlace } from './nearby';

const place = (id: string,kind: ExistingPlace['kind'],pos_local: LocalEN): ExistingPlace => ({
  id,kind,pos_local,status:'existing',name_en:id,name_he:id,in_model:true,y_asl_m:0,source:'fixture',
  source_url:'https://example.org/',verified_date:'2026-01-01',lat:0,lon:0,
});
const street = (id: string,line: LocalEN[]): ExistingPlace => ({
  ...place(id,'street',line[0]),road_paths:[line],road_anchor:line.map(([x,n]) => [x,n,0]),
});
const named = street('named',[[0,-100],[0,200]]);
const planned: PlannedPlace = {...place('planned-street-3','street',[14,20]),
  status:'planned',in_model:true,kind:'street',surface:[[[12,-30],[20,-30],[20,70],[12,70]]]};
function directory(items: ExistingPlace[], extra: Partial<NearbyDirectory> = {}): NearbyDirectory {
  return {verified_date:named.verified_date,places:items,planned_streets:[],unnamed_roads:[],unnamed_surfaces:[],neighborhood_center:named,
    departure:named,regional_bounds_local:[-300,-300,300,300],coastline:[],route4:[],attribution:'fixture',...extra};
}

it('uses nearest segments, not a town-wide street centroid or a chord across disconnected ways', () => {
  const across = street('across',[[80,0],[80,30]]), directoryData = directory([
    {...named,pos_local:[0,0],road_paths:[[[-220,0],[-200,0]],[[200,0],[220,0]]]}, across,
  ]);
  const roads = new NearbyRoadIndex(directoryData);
  expect(roads.nearest(0,0,0,1)?.id).toBe('across');
  expect(new NearbyRoadIndex(directory([named])).nearest(120,0,0,1)?.id).toBe('named');
  expect(new NearbyRoadIndex(directory([named])).nearest(120.01,0,0,1)).toBeNull();
  const intersection = new NearbyRoadIndex(directory([named,street('east-west',[[-150,0],[150,0]])]));
  expect(intersection.nearest(1,2,0,1)).toBeNull();
  expect(intersection.nearest(1,20,0,1)?.id).toBe('named');
});

it('respects unnamed roads and authoritative planned polygons, including unlabelled road cells', () => {
  const roads = new NearbyRoadIndex(directory([named],{planned_streets:[planned],
    unnamed_roads:[[[35,-50],[35,80]]], unnamed_surfaces:[[[2,40],[7,40],[7,60],[2,60]]]}));
  expect(roads.nearest(17,0,0,1)).toEqual({id:'planned-street-3',pos:[17,28]});
  expect(roads.nearest(21,0,0,1)).toBeNull(); // outside the cell, but closer to it than to the named road
  expect(roads.nearest(35,0,0,1)).toBeNull();
  expect(roads.nearest(4,50,0,1)).toBeNull();
  expect(roads.nearest(0,0,0,1)?.id).toBe('named');
});

it('admits the verified near street plus an expressly previewed or pinned landmark at low height', () => {
  const data = directory([named,place('park','landmark',[0,65]),place('other','landmark',[6,60]),
    place('gate','entrance',[2,50]),{...place('away','destination',[1,60]),in_model:false}],
    {planned_streets:[planned]});
  const camera = new PerspectiveCamera(65,1.3,.1,10000), roads = new NearbyRoadIndex(data);
  function candidates(x: number,selected: string | null,hovered: string|null=null) {
    camera.position.set(x,2,0); camera.lookAt(x,2,-40); camera.updateMatrixWorld();
    return nearbyCandidates(data,roads,camera,() => 0,500,400,false,40,selected,hovered,new Map()).map(c=>c.id);
  }
  expect(candidates(0,null)).toEqual(['named']);
  expect(candidates(0,'park')).toEqual(['named','park']);
  expect(candidates(0,'park','other')).toEqual(['named','other']);
  expect(candidates(0,'park','away')).toEqual(['named','park']);
  expect(candidates(16,'park')).toEqual(['park','planned-street-3']);
  expect(candidates(16,'away')).toEqual(['planned-street-3']);
});

it('uses visible GIS anchors within street zoom/range, skips behind-camera and out-of-model places', () => {
  const data = directory([{...named,road_anchor:[[0,-500,0],[0,450,0]]},
    {...named,id:'too-far',road_anchor:[[0,1400,0]]},place('gate','entrance',[10,450]),
    place('behind','landmark',[0,-300]),{...place('outside','destination',[0,498]),in_model:false}]);
  const camera = new PerspectiveCamera(65,1.3,.1,10000);
  camera.position.set(0,230,0); camera.lookAt(0,0,-450); camera.updateMatrixWorld();
  const candidates = (range: number) => nearbyCandidates(data,new NearbyRoadIndex(data),camera,() => 0,
    500,400,false,range,'outside',null,new Map());
  expect(candidates(1100).map(c=>c.id)).toEqual(['named','gate']);
  expect(candidates(1100)[0].world.toArray()).toEqual([0,2.2,-450]);
  expect(candidates(1100.1).map(c=>c.id)).toEqual(['gate']);
});

const badge = (id: string,x: number,distance=300,kind: PlacedLabel['kind']='street'): PlacedLabel =>
  ({id,kind,x,y:120,width:50,height:25,world:new Vector3(),distance});

it('retains a visible street anchor across adjacent segments, but not after it leaves the viewport', () => {
  const data = directory([{...named,road_anchor:[[0,300,0],[0,410,0]]}]);
  const roads = new NearbyRoadIndex(data), camera = new PerspectiveCamera(65,1.3,.1,10000);
  const farther = {...badge('named',250),world:new Vector3(0,2.2,-410)};
  const previous = new Map([['named',farther]]);
  const chosen = () => nearbyCandidates(data,roads,camera,() => 0,500,400,false,400,null,null,previous)[0];
  camera.position.set(0,60,0); camera.lookAt(farther.world); camera.updateMatrixWorld();
  expect(chosen().world.equals(farther.world)).toBe(true);
  camera.position.set(0,60,-355); camera.lookAt(0,2.2,-300); camera.updateMatrixWorld();
  expect(chosen().world.z).toBe(-300);
});

it('keeps stable overlap winners, notifies caps only after clipping/HUD/occlusion, and reserves civic precedence', () => {
  const original = badge('old',90,108), close = badge('new',91,101);
  const previous = new Map([[original.id,original]]);
  const arranged = (labels: PlacedLabel[], mobile: boolean, selected: string|null, hovered: string|null) =>
    [...layoutNearby(labels,1200,400,mobile,selected,hovered,previous,
      [{left:135,right:225,top:85,bottom:140}],c => c.id!=='blocked',true).keys()];
  expect(arranged([close,original],true,null,null)).toEqual(['old']);
  expect(arranged([close,{...original,distance:135}],true,null,null)).toEqual(['new']);
  const moving = (clear: (p: PlacedLabel) => boolean) => [...layoutNearby([close,{...original,distance:135}],1200,400,true,
    null,null,previous,[],clear,true,true).keys()];
  expect(moving(() => true)).toEqual(['old']);
  expect(moving(p => p.id !== 'old')).toEqual(['new']);
  expect(labelRect(original)).toEqual({left:65, right:115, top:107.5, bottom:132.5});
  const several = [original,close,badge('edge',10),badge('hud',195),badge('blocked',310),
    badge('civic',405,900,'landmark'),badge('gate',485,1000,'entrance'),badge('pin',570,1100),
    ...[660,750,840,930,1020].map((x,i)=>badge(`s${i}`,x,150+i))];
  expect(arranged(several,true,null,null)).toEqual(['civic','gate','old']);
  expect(arranged(several,true,'pin',null)).toEqual(['pin','civic','gate','old']);
  expect(arranged(several,false,'pin','s3')).toHaveLength(7);
  expect(arranged(several,false,'hud',null)).toHaveLength(6);
  expect(arranged(several,false,'blocked',null)).not.toContain('blocked');
});
