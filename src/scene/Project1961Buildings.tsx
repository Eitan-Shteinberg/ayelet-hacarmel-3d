import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import type { Building1961, BuildingVolume, Plot1961, Project1961Data } from '../types';
import { useAppStore } from '../store/useAppStore';
import { useArchTextures, type ArchTextures } from './useArchTextures';

interface Project1961BuildingsProps {
  data: Project1961Data;
  clippingPlanes: THREE.Plane[];
}

function createVaultGeometry(du: number, dv: number, archH: number, segments = 12): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-du / 2, 0);
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const u = -du / 2 + t * du;
    const y = archH * Math.pow(Math.sin(Math.PI * t), 0.85) * (0.75 + 0.35 * t);
    shape.lineTo(u, y);
  }
  shape.lineTo(du / 2, 0);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: dv,
    bevelEnabled: false,
    curveSegments: 1,
  });
  geo.translate(0, 0, -dv / 2);
  // Normalize UVs into architectural standing-seam scale (~0.18 repeats per meter)
  const uv = geo.attributes.uv;
  if (uv) {
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) * 0.14, uv.getY(i) * 0.14);
    }
    uv.needsUpdate = true;
  }
  geo.computeVertexNormals();
  return geo;
}

function VaultRoofMesh({
  vol,
  color,
  roofTex,
  isZoning,
  clippingPlanes,
}: {
  vol: BuildingVolume;
  color: string;
  roofTex: THREE.Texture | null;
  isZoning: boolean;
  clippingPlanes: THREE.Plane[];
}) {
  const du = vol.u1 - vol.u0;
  const dv = vol.v1 - vol.v0;
  const uc = 0.5 * (vol.u0 + vol.u1);
  const vc = 0.5 * (vol.v0 + vol.v1);
  const archH = vol.arch_h ?? 3.2;

  const geo = useMemo(() => createVaultGeometry(du, dv, archH, 12), [du, dv, archH]);

  return (
    <mesh position={[uc, vol.y0, -vc]} geometry={geo} castShadow receiveShadow>
      <meshStandardMaterial
        color={isZoning ? color : '#d8cfc4'}
        map={isZoning ? null : roofTex}
        roughness={isZoning ? 0.5 : 0.52}
        metalness={isZoning ? 0.1 : 0.24}
        clippingPlanes={clippingPlanes}
        clipShadows
      />
    </mesh>
  );
}

function Building1961Group({
  plot,
  bldg,
  textures,
  clippingPlanes,
}: {
  plot: Plot1961;
  bldg: Building1961;
  textures: ArchTextures;
  clippingPlanes: THREE.Plane[];
}) {
  const selectedPlot = useAppStore((s) => s.selectedPlot);
  const selectedAptId = useAppStore((s) => s.selectedAptId);
  const hoveredAptId = useAppStore((s) => s.hoveredAptId);
  const visualStyle = useAppStore((s) => s.visualStyle);
  const selectPlot = useAppStore((s) => s.selectPlot);
  const selectApt = useAppStore((s) => s.selectApt);
  const setHoveredApt = useAppStore((s) => s.setHoveredApt);

  const downPosRef = useRef<{ x: number; y: number } | null>(null);
  const isPlotSelected = selectedPlot === plot.plot;
  const isZoning = visualStyle === 'zoning';

  const baseWallColor = isZoning
    ? plot.statutory.zone.includes('ג')
      ? '#4338ca'
      : '#2563eb'
    : isPlotSelected
      ? '#ffffff'
      : '#f7f3eb';

  const roofColor = isZoning ? '#1d4ed8' : isPlotSelected ? '#3b82f6' : '#8a7f74';
  const podiumColor = isZoning ? '#1e3a8a' : '#e6decb';
  const deckColor = isZoning ? '#60a5fa' : '#ede6d8';
  const frameColor = '#334155'; // Architectural dark bronze/graphite aluminum frames

  const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
    downPosRef.current = { x: e.clientX, y: e.clientY };
  };

  const handleSelectSlot = (e: ThreeEvent<MouseEvent>, slotId?: string) => {
    e.stopPropagation();
    if (downPosRef.current) {
      const dist = Math.hypot(e.clientX - downPosRef.current.x, e.clientY - downPosRef.current.y);
      if (dist > 8) return;
    }
    if (selectedPlot !== plot.plot) {
      selectPlot(plot.plot, slotId ?? null);
    } else if (slotId) {
      selectApt(slotId, false);
    }
  };

  const [cx, cn] = bldg.center_local;

  return (
    <group
      name={`p1961-${plot.plot}-${bldg.code}`}
      position={[cx, 0, -cn]}
      rotation={[0, bldg.angle_rad, 0]}
    >
      {bldg.volumes.map((vol, idx) => {
        const du = vol.u1 - vol.u0;
        const dv = vol.v1 - vol.v0;
        const uc = 0.5 * (vol.u0 + vol.u1);
        const vc = 0.5 * (vol.v0 + vol.v1);

        if (vol.kind === 'vault_roof') {
          return (
            <VaultRoofMesh
              key={`roof-${idx}`}
              vol={vol}
              color={roofColor}
              roofTex={textures.roofTiles}
              isZoning={isZoning}
              clippingPlanes={clippingPlanes}
            />
          );
        }

        const y1 = vol.y1 ?? vol.y0 + 3.0;
        const dy = Math.max(0.2, y1 - vol.y0);
        const yc = 0.5 * (vol.y0 + y1);

        if (vol.kind === 'foundation') {
          return (
            <mesh key={`fnd-${idx}`} position={[uc, yc, -vc]} castShadow receiveShadow>
              <boxGeometry args={[du, dy, dv]} />
              <meshStandardMaterial
                color={isZoning ? '#1e3a8a' : '#ddd4c1'}
                map={isZoning ? null : textures.stone}
                bumpMap={isZoning ? null : textures.stoneBump}
                bumpScale={0.14}
                roughness={0.92}
                clippingPlanes={clippingPlanes}
                clipShadows
              />
            </mesh>
          );
        }

        if (vol.kind === 'parking') {
          const garageX = vol.garage_side === 'west' ? vol.u0 - 0.08 : vol.u1 + 0.08;
          const portalW = Math.min(5.2, dv * 0.34);
          return (
            <group key={`park-${idx}`}>
              {/* Carmel sawn limestone parking podium (>=50% solid wall per Takanon §4.1.2.ד.א) */}
              <mesh
                position={[uc, yc, -vc]}
                castShadow
                receiveShadow
                onPointerDown={handlePointerDown}
                onClick={(e) => handleSelectSlot(e)}
              >
                <boxGeometry args={[du, dy, dv]} />
                <meshStandardMaterial
                  color={podiumColor}
                  map={isZoning ? null : textures.stone}
                  bumpMap={isZoning ? null : textures.stoneBump}
                  bumpScale={0.16}
                  roughness={0.86}
                  clippingPlanes={clippingPlanes}
                  clipShadows
                />
              </mesh>
              {/* Single <=5.5m wide framed garage portal + architectural ventilation louvers */}
              {!isZoning && (
                <>
                  <mesh position={[garageX, vol.y0 + 1.32, -vc]}>
                    <boxGeometry args={[0.24, 2.45, portalW]} />
                    <meshStandardMaterial color="#171e29" roughness={0.85} clippingPlanes={clippingPlanes} />
                  </mesh>
                  {/* Stone/concrete lintel frame around garage entry */}
                  <mesh position={[garageX, vol.y0 + 2.62, -vc]}>
                    <boxGeometry args={[0.36, 0.24, portalW + 0.6]} />
                    <meshStandardMaterial color="#d8d0c0" roughness={0.8} clippingPlanes={clippingPlanes} />
                  </mesh>
                  {/* Side architectural ventilation louver grilles */}
                  {dv > 14 &&
                    [-0.34, 0.34].map((vf) => (
                      <mesh key={vf} position={[garageX, vol.y0 + 1.85, -(vc + vf * dv)]}>
                        <boxGeometry args={[0.16, 0.95, dv * 0.2]} />
                        <meshStandardMaterial
                          color="#3b4754"
                          roughness={0.5}
                          metalness={0.45}
                          clippingPlanes={clippingPlanes}
                        />
                      </mesh>
                    ))}
                  {/* Planted green roof garden over parking podium per Takanon §6.1.י */}
                  <mesh position={[uc, y1 + 0.1, -vc]} receiveShadow>
                    <boxGeometry args={[du - 0.7, 0.2, dv - 0.7]} />
                    <meshStandardMaterial color="#6e9958" roughness={0.94} clippingPlanes={clippingPlanes} />
                  </mesh>
                </>
              )}
            </group>
          );
        }

        if (vol.kind === 'core') {
          return (
            <mesh key={`core-${idx}`} position={[uc, yc, -vc]} castShadow receiveShadow>
              <boxGeometry args={[du, dy, dv]} />
              <meshStandardMaterial
                color={isZoning ? '#1e40af' : '#dfd6c5'}
                map={isZoning ? null : textures.stone}
                bumpMap={isZoning ? null : textures.stoneBump}
                bumpScale={0.12}
                roughness={0.84}
                clippingPlanes={clippingPlanes}
                clipShadows
              />
            </mesh>
          );
        }

        // Interactive Project 1961 Apartment Slot!
        const isSelected = vol.slot_id === selectedAptId;
        const isHovered = vol.slot_id === hoveredAptId;
        const slabColor = isSelected ? '#0284c7' : isHovered ? '#38bdf8' : baseWallColor;
        const emissive = isSelected ? '#0369a1' : isHovered ? '#0284c7' : '#000000';
        const emissiveIntensity = isSelected ? 0.32 : isHovered ? 0.18 : 0;

        const hasBalcony = vol.balcony_u0 !== undefined && vol.balcony_u1 !== undefined;
        const bDu = hasBalcony ? vol.balcony_u1! - vol.balcony_u0! : 0;
        const bUc = hasBalcony ? 0.5 * (vol.balcony_u0! + vol.balcony_u1!) : 0;
        const glassW = dv * 0.8;
        const glassH = dy * 0.74;
        const glassY = vol.y0 + 0.28 + glassH * 0.5;

        return (
          <group key={vol.slot_id ?? `slab-${idx}`}>
            {/* Main mineral-plaster enclosed residential volume */}
            <mesh
              name={`apt-${vol.slot_id}`}
              position={[uc, yc, -vc]}
              castShadow
              receiveShadow
              onPointerDown={handlePointerDown}
              onClick={(e) => handleSelectSlot(e, vol.slot_id)}
              onPointerOver={(e) => {
                e.stopPropagation();
                if (vol.slot_id) setHoveredApt(vol.slot_id);
                document.body.style.cursor = 'pointer';
              }}
              onPointerOut={() => {
                setHoveredApt(null);
                document.body.style.cursor = 'auto';
              }}
            >
              <boxGeometry args={[du, dy - 0.06, dv]} />
              <meshStandardMaterial
                color={slabColor}
                map={isZoning || isSelected || isHovered ? null : textures.plaster}
                emissive={emissive}
                emissiveIntensity={emissiveIntensity}
                roughness={isZoning ? 0.45 : 0.78}
                transparent={isZoning && !isSelected && !isHovered}
                opacity={isZoning && !isSelected && !isHovered ? 0.82 : 1.0}
                clippingPlanes={clippingPlanes}
                clipShadows
              />
            </mesh>

            {/* Crisp floor slab cornice band */}
            <mesh position={[uc, vol.y0 + 0.14, -vc]}>
              <boxGeometry args={[du + 0.2, 0.24, dv + 0.2]} />
              <meshStandardMaterial
                color={isSelected ? '#38bdf8' : isPlotSelected ? '#3b82f6' : '#e0d8c8'}
                roughness={0.68}
                clippingPlanes={clippingPlanes}
              />
            </mesh>

            {/* Architectural Concept Fenestration: Multi-panel Panoramic West Sliding Doors + Side Windows */}
            {!isZoning && (
              <group>
                {/* Warm softly lit living-room alcove behind panoramic glazing */}
                <mesh position={[vol.u0 + 0.04, glassY, -vc]}>
                  <boxGeometry args={[0.14, glassH - 0.12, glassW - 0.16]} />
                  <meshStandardMaterial
                    color="#d9cbb3"
                    emissive="#f5deb3"
                    emissiveIntensity={0.14}
                    roughness={0.9}
                    clippingPlanes={clippingPlanes}
                  />
                </mesh>
                {/* Reflective sky-mirroring architectural glass pane */}
                <mesh position={[vol.u0 - 0.05, glassY, -vc]}>
                  <boxGeometry args={[0.05, glassH, glassW]} />
                  <meshPhysicalMaterial
                    color={isSelected ? '#38bdf8' : '#1e3a52'}
                    roughness={0.08}
                    metalness={0.15}
                    reflectivity={0.92}
                    transparent
                    opacity={0.78}
                    clippingPlanes={clippingPlanes}
                  />
                </mesh>
                {/* Dark aluminum top/bottom window frame rails */}
                <mesh position={[vol.u0 - 0.07, vol.y0 + 0.28 + glassH, -vc]}>
                  <boxGeometry args={[0.12, 0.1, glassW + 0.12]} />
                  <meshStandardMaterial color={frameColor} roughness={0.4} metalness={0.65} clippingPlanes={clippingPlanes} />
                </mesh>
                <mesh position={[vol.u0 - 0.07, vol.y0 + 0.28, -vc]}>
                  <boxGeometry args={[0.12, 0.08, glassW + 0.12]} />
                  <meshStandardMaterial color={frameColor} roughness={0.4} metalness={0.65} clippingPlanes={clippingPlanes} />
                </mesh>
                {/* Vertical sliding-door aluminum mullions (3-panel panoramic vitrina) */}
                {[-0.5, -0.17, 0.17, 0.5].map((mf) => (
                  <mesh key={mf} position={[vol.u0 - 0.07, glassY, -(vc + mf * glassW)]}>
                    <boxGeometry args={[0.1, glassH, 0.08]} />
                    <meshStandardMaterial color={frameColor} roughness={0.4} metalness={0.65} clippingPlanes={clippingPlanes} />
                  </mesh>
                ))}
                {/* North & South elevation bedroom windows */}
                {du > 6 && (
                  <>
                    <mesh position={[uc, vol.y0 + dy * 0.58, -(vol.v1 + 0.04)]}>
                      <boxGeometry args={[du * 0.36, dy * 0.44, 0.08]} />
                      <meshPhysicalMaterial
                        color="#203c54"
                        roughness={0.1}
                        metalness={0.2}
                        reflectivity={0.9}
                        clippingPlanes={clippingPlanes}
                      />
                    </mesh>
                    <mesh position={[uc, vol.y0 + dy * 0.58, -(vol.v0 - 0.04)]}>
                      <boxGeometry args={[du * 0.36, dy * 0.44, 0.08]} />
                      <meshPhysicalMaterial
                        color="#203c54"
                        roughness={0.1}
                        metalness={0.2}
                        reflectivity={0.9}
                        clippingPlanes={clippingPlanes}
                      />
                    </mesh>
                  </>
                )}
              </group>
            )}

            {/* Open Stepped West Garden Terrace: Travertine Pavers + Glass Balustrade + Planter + Slatted Pergola */}
            {hasBalcony && bDu > 0.5 && (
              <group>
                {/* Travertine tiled terrace floor deck */}
                <mesh
                  position={[bUc, vol.y0 + 0.14, -vc]}
                  castShadow
                  receiveShadow
                  onPointerDown={handlePointerDown}
                  onClick={(e) => handleSelectSlot(e, vol.slot_id)}
                >
                  <boxGeometry args={[bDu, 0.28, dv]} />
                  <meshStandardMaterial
                    color={isSelected ? '#38bdf8' : deckColor}
                    map={isZoning || isSelected ? null : textures.deck}
                    roughness={0.82}
                    clippingPlanes={clippingPlanes}
                    clipShadows
                  />
                </mesh>

                {/* Low white plaster curb (0.28m) + translucent tinted glass balustrade (0.82m) + slim aluminum rail */}
                <mesh position={[vol.balcony_u0! + 0.12, vol.y0 + 0.4, -vc]} castShadow>
                  <boxGeometry args={[0.24, 0.28, dv]} />
                  <meshStandardMaterial color={isSelected ? '#0ea5e9' : slabColor} roughness={0.76} clippingPlanes={clippingPlanes} />
                </mesh>
                {isZoning ? (
                  <mesh position={[vol.balcony_u0! + 0.12, vol.y0 + 0.85, -vc]}>
                    <boxGeometry args={[0.18, 0.65, dv]} />
                    <meshStandardMaterial color={slabColor} roughness={0.6} clippingPlanes={clippingPlanes} />
                  </mesh>
                ) : (
                  <>
                    {/* Clear/tinted architectural glass balustrade (preserves unobstructed sea view in Balcony POV!) */}
                    <mesh position={[vol.balcony_u0! + 0.12, vol.y0 + 0.92, -vc]}>
                      <boxGeometry args={[0.04, 0.78, dv - 0.16]} />
                      <meshPhysicalMaterial
                        color="#9cc6dc"
                        roughness={0.06}
                        metalness={0.12}
                        transparent
                        opacity={0.34}
                        depthWrite={false}
                        clippingPlanes={clippingPlanes}
                      />
                    </mesh>
                    {/* Slim dark aluminum top handrail */}
                    <mesh position={[vol.balcony_u0! + 0.12, vol.y0 + 1.32, -vc]}>
                      <boxGeometry args={[0.08, 0.06, dv]} />
                      <meshStandardMaterial color={frameColor} roughness={0.35} metalness={0.7} clippingPlanes={clippingPlanes} />
                    </mesh>
                    {/* Built-in Mediterranean limestone planter box with shrubs along outer terrace rim */}
                    <mesh position={[vol.balcony_u0! + 0.42, vol.y0 + 0.46, -vc]} castShadow receiveShadow>
                      <boxGeometry args={[0.42, 0.36, dv * 0.72]} />
                      <meshStandardMaterial color="#d8cfbe" roughness={0.88} clippingPlanes={clippingPlanes} />
                    </mesh>
                    <mesh position={[vol.balcony_u0! + 0.42, vol.y0 + 0.72, -vc]} castShadow>
                      <boxGeometry args={[0.38, 0.24, dv * 0.68]} />
                      <meshStandardMaterial color="#588142" roughness={0.94} clippingPlanes={clippingPlanes} />
                    </mesh>
                  </>
                )}

                {/* Side privacy wing returns */}
                <mesh position={[bUc, vol.y0 + 0.68, -(vol.v1 - 0.1)]}>
                  <boxGeometry args={[bDu, 0.95, 0.2]} />
                  <meshStandardMaterial color={slabColor} roughness={0.76} clippingPlanes={clippingPlanes} />
                </mesh>
                <mesh position={[bUc, vol.y0 + 0.68, -(vol.v0 + 0.1)]}>
                  <boxGeometry args={[bDu, 0.95, 0.2]} />
                  <meshStandardMaterial color={slabColor} roughness={0.76} clippingPlanes={clippingPlanes} />
                </mesh>

                {/* Slatted Uniform Aluminum Pergola (Takanon §4.1.2.ב.ט — casts real striped shadows!) */}
                {!isZoning && vol.has_pergola && (
                  <group>
                    {/* Outer perimeter beams */}
                    <mesh position={[vol.u0 - bDu * 0.72, y1 - 0.1, -vc]} castShadow>
                      <boxGeometry args={[0.14, 0.16, dv * 0.86]} />
                      <meshStandardMaterial color={frameColor} roughness={0.4} metalness={0.62} clippingPlanes={clippingPlanes} />
                    </mesh>
                    {[-0.43, 0.43].map((sf) => (
                      <mesh key={sf} position={[vol.u0 - bDu * 0.36, y1 - 0.1, -(vc + sf * dv)]} castShadow>
                        <boxGeometry args={[bDu * 0.74, 0.16, 0.14]} />
                        <meshStandardMaterial color={frameColor} roughness={0.4} metalness={0.62} clippingPlanes={clippingPlanes} />
                      </mesh>
                    ))}
                    {/* 5 spaced aluminum louver slats */}
                    {[0.14, 0.28, 0.42, 0.56, 0.68].map((lf) => (
                      <mesh key={lf} position={[vol.u0 - bDu * lf, y1 - 0.08, -vc]} castShadow>
                        <boxGeometry args={[0.1, 0.1, dv * 0.84]} />
                        <meshStandardMaterial color="#475569" roughness={0.45} metalness={0.55} clippingPlanes={clippingPlanes} />
                      </mesh>
                    ))}
                  </group>
                )}
              </group>
            )}
          </group>
        );
      })}
    </group>
  );
}

export function Project1961Buildings({ data, clippingPlanes }: Project1961BuildingsProps) {
  const show1961 = useAppStore((s) => s.layers.p1961);
  const textures = useArchTextures();
  if (!show1961) return null;

  return (
    <group name="project-1961-buildings">
      {data.plots.map((plot) =>
        plot.buildings.map((bldg) => (
          <Building1961Group
            key={`${data.total_units}-${plot.plot}-${bldg.id}`}
            plot={plot}
            bldg={bldg}
            textures={textures}
            clippingPlanes={clippingPlanes}
          />
        ))
      )}
    </group>
  );
}
