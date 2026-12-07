import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { fetchJsonWithRetry } from '../lib/fetchRetry';
import { duskEmission, lampGeometries, stoneWalkGeometry, type Infrastructure } from './infrastructureGeometry';

type Props = {altitude: number; clippingPlanes: THREE.Plane[]};
let cached: Infrastructure | null = null;

export function ProposedInfrastructure(props: Props) {
  const [data, setData] = useState(cached);
  useEffect(() => {
    if (data) return;
    const controller = new AbortController();
    const {signal} = controller;
    fetchJsonWithRetry<Infrastructure>(`${import.meta.env.BASE_URL}data/proposed-infrastructure.json`, {signal})
      .then(result => {if (!signal.aborted) {cached = result; setData(result);}})
      .catch(error => {if (!signal.aborted) console.warn('Proposed infrastructure unavailable', error);});
    return () => controller.abort();
  }, [data]);
  return data && <InfrastructureMeshes {...props} data={data}/>;
}

function InfrastructureMeshes({data, altitude, clippingPlanes}: Props & {data: Infrastructure}) {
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
  return <group name="illustrative-proposed-infrastructure">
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
