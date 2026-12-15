import {useEffect,useMemo} from 'react';
import {useFrame} from '@react-three/fiber';
import * as T from 'three';
import {mergeGeometries} from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {useDrone} from '../store/drone';

type Point=[number,number,number];
type Finish='body'|'metal'|'lens'|'light'|'blade';
const pearl='#f4eee3',graphite='#26333c',rubber='#172026',alloy='#89959a',amber='#efaa4e';

/** Beveled cross-sections along the nose-to-tail axis, in scene metres. */
function fairing(sections:readonly [z:number,halfWidth:number,bottom:number,top:number][]) {
  const points:number[]=[],indices:number[]=[];
  for(const [z,w,b,t] of sections){
    const h=t-b;
    for(const [x,y] of [[.72*w,t],[-.72*w,t],[-w,t-.24*h],[-w,b+.28*h],[-.70*w,b],[.70*w,b],[w,b+.28*h],[w,t-.24*h]])
      points.push(x,y,z);
  }
  for(let n=0;n<sections.length-1;n++)for(let i=0;i<8;i++){
    const a=8*n+i,b=8*n+((i+1)%8);indices.push(a,b,b+8,a,b+8,a+8);
  }
  const last=8*(sections.length-1);
  for(let i=1;i<7;i++)indices.push(0,i+1,i,last,last+i,last+i+1);
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(points,3));g.setIndex(indices);g.computeVertexNormals();return g;
}

export function makeDroneModel(){
  const root=new T.Group();root.name='Explorer quadcopter';
  const parts:Record<Finish,T.BufferGeometry[]>={body:[],metal:[],lens:[],light:[],blade:[]};
  function part(f:Finish,g:T.BufferGeometry,color:string,pos:Point=[0,0,0]){
    const geom=g.index?g.toNonIndexed():g;
    if(geom!==g)g.dispose();
    geom.deleteAttribute('uv');geom.translate(...pos);
    const tint=new T.Color(color),colors=new Float32Array(geom.getAttribute('position').count*3);
    for(let i=0;i<colors.length;i+=3)tint.toArray(colors,i);
    geom.setAttribute('color',new T.Float32BufferAttribute(colors,3));parts[f].push(geom);
  }
  function strut(f:Finish,from:Point,to:Point,foot:number,tip:number,color:string,sides=8){
    const a=new T.Vector3(...from),b=new T.Vector3(...to),dir=b.clone().sub(a);
    const g=new T.CylinderGeometry(tip,foot,dir.length(),sides);
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),dir.normalize()));
    part(f,g,color,a.lerp(b,.5).toArray());
  }
  function ellipsoid(f:Finish,pos:Point,scale:Point,color:string){
    part(f,new T.SphereGeometry(1,12,8).scale(...scale),color,pos);
  }
  part('body',fairing([[-.235,.065,-.048,.02],[-.14,.135,-.073,.07],[.10,.137,-.075,.064],[.212,.084,-.04,.018]]),graphite);
  part('body',fairing([[-.234,.065,.016,.034],[-.125,.133,.056,.105],[.09,.135,.052,.098],[.213,.084,.013,.046]]),pearl);
  part('body',fairing([[-.042,.07,.092,.103],[.01,.094,.093,.122],[.13,.073,.064,.104],[.16,.061,.052,.066]]),'#46565e');
  for(const x of [-.062,0,.062])part('metal',new T.BoxGeometry(.035,.008,.052),graphite,[x,.090,.119]);
  // The aft marker identifies the pilot-facing side without flashing or casting lights.
  part('light',new T.BoxGeometry(.115,.015,.009),'#ffc36b',[0,.012,.215]);
  const hubs:Point[]=[];
  for(const side of [-1,1]){
    for(const fore of [-1,1]){
      const x=side*.392,z=fore*.312;
      strut('body',[side*.099,.018,fore*.087],[x,.059,z],.05,.029,graphite);
      strut('body',[side*.145,.047,fore*.128],[x,.078,z],.035,.023,pearl);
      strut('metal',[x,.033,z],[x,.106,z],.047,.041,graphite,12);
      strut('metal',[x,.087,z],[x,.100,z],.044,.044,alloy,12);
      strut('metal',[x,.106,z],[x,.133,z],.020,.014,alloy);
      part('light',new T.BoxGeometry(.022,.014,.026),fore===1?'#ffb34e':side<0?'#e26f69':'#7edaca',[x+side*.038,.061,z]);
      hubs.push([x,.124,z]);
    }
    // Paired landing runners and an underslung, articulated camera.
    for(const z of [-.115,.105])strut('metal',[side*.112,-.04,z],[side*.173,-.142,z+.025],.013,.011,graphite);
    strut('metal',[side*.173,-.144,-.149],[side*.173,-.144,.170],.016,.016,rubber);
    strut('metal',[side*.173,-.144,-.149],[side*.173,-.125,-.184],.016,.012,rubber);
    strut('metal',[side*.056,-.045,-.142],[side*.056,-.090,-.162],.013,.014,alloy);
  }
  ellipsoid('metal',[0,-.086,-.163],[.057,.05,.058],graphite);
  strut('metal',[0,-.089,-.197],[0,-.089,-.239],.037,.033,alloy,16);
  strut('lens',[0,-.089,-.240],[0,-.089,-.246],.027,.023,'#39616e',16);
  for(const dir of [-1,1]){
    // A swept paddle with a contrasting tip stays readable at rest and reduced motion.
    const prop=new T.Shape();
    prop.moveTo(0,-.010);prop.lineTo(.06,-.024);prop.quadraticCurveTo(.140,-.028,.168,-.010);
    prop.lineTo(.174,.002);prop.quadraticCurveTo(.118,.017,.05,.014);prop.lineTo(0,.009);prop.closePath();
    const paddle=new T.ExtrudeGeometry(prop,{depth:.006,bevelEnabled:false,curveSegments:4});
    paddle.rotateX(-Math.PI/2).rotateY(dir<0?Math.PI:0);
    part('blade',paddle,graphite);
    part('blade',new T.BoxGeometry(.019,.003,.021),amber,[dir*.151,.007,0]);
  }
  const materials={
    body:new T.MeshStandardMaterial({vertexColors:true,metalness:.18,roughness:.48}),
    metal:new T.MeshStandardMaterial({vertexColors:true,metalness:.48,roughness:.52}),
    lens:new T.MeshStandardMaterial({vertexColors:true,metalness:.64,roughness:.17}),
    light:new T.MeshBasicMaterial({vertexColors:true,toneMapped:false}),
    blade:new T.MeshStandardMaterial({vertexColors:true,metalness:.12,roughness:.6}),
  };
  function batch(f:Finish){
    const merged=mergeGeometries(parts[f]);for(const g of parts[f])g.dispose();return merged;
  }
  for(const f of ['body','metal','lens','light'] as const){
    const m=new T.Mesh(batch(f),materials[f]);m.name=`Quadcopter ${f}`;
    m.castShadow=f==='body';m.receiveShadow=f==='body'||f==='metal';root.add(m);
  }
  const rotors=new T.InstancedMesh(batch('blade'),materials.blade,4);
  rotors.name='Four propellers';root.add(rotors);
  const transform=new T.Matrix4();
  function spin(phase:number){
    hubs.forEach(([x,y,z],i)=>{
      transform.makeRotationY((i===0||i===3?1:-1)*phase+.42+i*1.17);
      transform.setPosition(x,y,z);rotors.setMatrixAt(i,transform);
    });rotors.instanceMatrix.needsUpdate=true;
  }
  spin(0);
  // Swept radius includes any blade orientation throughout the animation.
  rotors.boundingSphere=new T.Sphere(new T.Vector3(0,.124,0),.69);
  return {root,spin,dispose(){
    for(const m of root.children as T.Mesh[])m.geometry.dispose();
    for(const material of Object.values(materials))material.dispose();
    rotors.dispose();
  }};
}

export function DroneModel({reducedMotion}:{reducedMotion:boolean}){
  const model=useMemo(makeDroneModel,[]);
  useEffect(()=>()=>model.dispose(),[model]);
  useFrame(({clock})=>{
    if(!reducedMotion&&!useDrone.getState().paused)model.spin(clock.elapsedTime*23);
  });
  return <primitive object={model.root}/>;
}
