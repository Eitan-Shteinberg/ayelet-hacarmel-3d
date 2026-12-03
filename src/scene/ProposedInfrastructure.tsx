import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useLoader } from '@react-three/fiber';
import * as THREE from 'three';
import { duskEmission, lampGeometries, stoneWalkGeometry, type Infrastructure } from './infrastructureGeometry';

export function ProposedInfrastructure({ altitude, clippingPlanes }: {
  altitude: number; clippingPlanes: THREE.Plane[];
}) {
  const raw = useLoader(THREE.FileLoader, `${import.meta.env.BASE_URL}data/proposed-infrastructure.json`);
  const data = useMemo(() => JSON.parse(raw as string) as Infrastructure, [raw]);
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
