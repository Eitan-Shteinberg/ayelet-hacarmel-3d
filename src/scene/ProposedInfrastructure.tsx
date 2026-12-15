import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useSceneAsset } from '../lib/useSceneAsset';
import {useOccluder} from './Occluders';
import {useDrone} from '../store/drone';
import { duskEmission, lampGeometries, stoneWalkGeometry, type Infrastructure } from './infrastructureGeometry';

type Props = {altitude: number; clippingPlanes: THREE.Plane[]};
let cached: Infrastructure | null = null;

export function ProposedInfrastructure(props: Props) {
  const data=useSceneAsset<Infrastructure>('proposed-infrastructure.json',true,cached);
  useEffect(()=>{if(data)cached=data;},[data]);
  return data && <InfrastructureMeshes {...props} data={data}/>;
}

function InfrastructureMeshes({data, altitude, clippingPlanes}: Props & {data: Infrastructure}) {
  const occluder=useOccluder('proposed-infrastructure');
  const flying=useDrone(s=>s.active);
  const lamps = useMemo(() => [...data.lamps['501'], ...data.lamps['502']], [data]);
  const [posts, leds] = useMemo(lampGeometries, []);
  const stone = useMemo(() => stoneWalkGeometry(data.walk), [data]);
  useEffect(() => () => { posts.dispose(); leds.dispose(); stone.dispose(); }, [posts, leds, stone]);
  const post = useRef<THREE.InstancedMesh>(null), led = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const transform = new THREE.Object3D();
    for (const batch of [post.current, led.current]) {
      if (!batch) continue;
      lamps.forEach(([x, y, z, yaw], i) => {
        transform.position.set(x, y, z);
        transform.rotation.y = yaw;
        transform.updateMatrix();
        batch.setMatrixAt(i, transform.matrix);
      });
      batch.instanceMatrix.needsUpdate = true;
      batch.computeBoundingSphere();
    }
  }, [lamps]);
  return <group name="illustrative-proposed-infrastructure" ref={flying?occluder:undefined}>
    <instancedMesh ref={post} name="graphite-streetlight-posts" args={[posts, undefined, lamps.length]} receiveShadow>
      <meshStandardMaterial color="#494d50" metalness={.5} roughness={.53} clippingPlanes={clippingPlanes} />
    </instancedMesh>
    <instancedMesh ref={led} name="warm-led-diffusers" args={[leds, undefined, lamps.length]}>
      <meshStandardMaterial color="#ffecd2" emissive="#ffdaab" emissiveIntensity={duskEmission(altitude)}
        roughness={.67} clippingPlanes={clippingPlanes} />
    </instancedMesh>
    <mesh geometry={stone} name="illustrative-stone-walk-xplan-412" receiveShadow>
      <meshStandardMaterial vertexColors roughness={.88} clippingPlanes={clippingPlanes} />
    </mesh>
  </group>;
}
