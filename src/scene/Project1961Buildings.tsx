import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import type { Building1961, BuildingVolume, Plot1961, Project1961Data } from '../types';
import { useAppStore } from '../store/useAppStore';

interface Project1961BuildingsProps {
  data: Project1961Data;
  clippingPlanes: THREE.Plane[];
}

function createVaultGeometry(du: number, dv: number, archH: number, segments = 10): THREE.BufferGeometry {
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
  geo.computeVertexNormals();
  return geo;
}

function VaultRoofMesh({
  vol,
  color,
  clippingPlanes,
}: {
  vol: BuildingVolume;
  color: string;
  clippingPlanes: THREE.Plane[];
}) {
  const du = vol.u1 - vol.u0;
  const dv = vol.v1 - vol.v0;
  const uc = 0.5 * (vol.u0 + vol.u1);
  const vc = 0.5 * (vol.v0 + vol.v1);
  const archH = vol.arch_h ?? 3.2;

  const geo = useMemo(() => createVaultGeometry(du, dv, archH, 10), [du, dv, archH]);

  return (
    <mesh position={[uc, vol.y0, -vc]} geometry={geo} castShadow receiveShadow>
      <meshStandardMaterial
        color={color}
        roughness={0.55}
        metalness={0.18}
        clippingPlanes={clippingPlanes}
        clipShadows
      />
    </mesh>
  );
}

function Building1961Group({
  plot,
  bldg,
  clippingPlanes,
}: {
  plot: Plot1961;
  bldg: Building1961;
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

  // Colorblind-safe Royal Cobalt for Project 1961 zoning envelopes, warm white Carmel plaster for 2019 Concept
  const baseWallColor = isZoning
    ? plot.statutory.zone.includes('ג')
      ? '#4338ca'
      : '#2563eb'
    : isPlotSelected
      ? '#fbfaf6'
      : '#f3efe6';

  const roofColor = isZoning ? '#1d4ed8' : isPlotSelected ? '#3b82f6' : '#78869a';
  const podiumColor = isZoning ? '#1e3a8a' : '#cfc5b4';
  const deckColor = isZoning ? '#60a5fa' : '#dfd4c1';

  const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
    downPosRef.current = { x: e.clientX, y: e.clientY };
  };

  const handleSelectSlot = (e: ThreeEvent<MouseEvent>, slotId?: string) => {
    e.stopPropagation();
    if (downPosRef.current) {
      const dist = Math.hypot(e.clientX - downPosRef.current.x, e.clientY - downPosRef.current.y);
      if (dist > 8) return; // Ignore orbit drag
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
                color="#b8ae9c"
                roughness={0.95}
                clippingPlanes={clippingPlanes}
                clipShadows
              />
            </mesh>
          );
        }

        if (vol.kind === 'parking') {
          const garageX = vol.garage_side === 'west' ? vol.u0 - 0.06 : vol.u1 + 0.06;
          return (
            <group key={`park-${idx}`}>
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
                  roughness={0.86}
                  clippingPlanes={clippingPlanes}
                  clipShadows
                />
              </mesh>
              {/* Single <=5.5m wide garage entrance portal per Takanon §4.1.2.ד.ב */}
              {!isZoning && (
                <mesh position={[garageX, vol.y0 + 1.3, -vc]}>
                  <boxGeometry args={[0.18, 2.5, Math.min(5.2, dv * 0.35)]} />
                  <meshStandardMaterial color="#1f2937" roughness={0.8} clippingPlanes={clippingPlanes} />
                </mesh>
              )}
              {/* Planted/green parking roof deck per Takanon §6.1.י */}
              {!isZoning && (
                <mesh position={[uc, y1 + 0.08, -vc]} receiveShadow>
                  <boxGeometry args={[du - 0.6, 0.16, dv - 0.6]} />
                  <meshStandardMaterial color="#7ea36d" roughness={0.9} clippingPlanes={clippingPlanes} />
                </mesh>
              )}
            </group>
          );
        }

        if (vol.kind === 'core') {
          return (
            <mesh key={`core-${idx}`} position={[uc, yc, -vc]} castShadow receiveShadow>
              <boxGeometry args={[du, dy, dv]} />
              <meshStandardMaterial
                color={isZoning ? '#1e40af' : '#e5dfd3'}
                roughness={0.82}
                clippingPlanes={clippingPlanes}
                clipShadows
              />
            </mesh>
          );
        }

        // Interactive Unit Slab (one of the 90 Project 1961 apartment slots!)
        const isSelected = vol.slot_id === selectedAptId;
        const isHovered = vol.slot_id === hoveredAptId;
        const slabColor = isSelected
          ? '#0284c7'
          : isHovered
            ? '#38bdf8'
            : baseWallColor;
        const emissive = isSelected ? '#0369a1' : isHovered ? '#0284c7' : '#000000';
        const emissiveIntensity = isSelected ? 0.35 : isHovered ? 0.2 : 0;

        const hasBalcony = vol.balcony_u0 !== undefined && vol.balcony_u1 !== undefined;
        const bDu = hasBalcony ? vol.balcony_u1! - vol.balcony_u0! : 0;
        const bUc = hasBalcony ? 0.5 * (vol.balcony_u0! + vol.balcony_u1!) : 0;

        return (
          <group key={vol.slot_id ?? `slab-${idx}`}>
            {/* Main enclosed apartment volume */}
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
              <boxGeometry args={[du, dy - 0.08, dv]} />
              <meshStandardMaterial
                color={slabColor}
                emissive={emissive}
                emissiveIntensity={emissiveIntensity}
                roughness={isZoning ? 0.45 : 0.72}
                transparent={isZoning && !isSelected && !isHovered}
                opacity={isZoning && !isSelected && !isHovered ? 0.82 : 1.0}
                clippingPlanes={clippingPlanes}
                clipShadows
              />
            </mesh>

            {/* Floor slab accent band (gives crisp horizontal architectural articulation) */}
            <mesh position={[uc, vol.y0 + 0.14, -vc]}>
              <boxGeometry args={[du + 0.16, 0.24, dv + 0.16]} />
              <meshStandardMaterial
                color={isSelected ? '#38bdf8' : isPlotSelected ? '#3b82f6' : '#d6cfc2'}
                roughness={0.65}
                clippingPlanes={clippingPlanes}
              />
            </mesh>

            {/* West-facing panoramic recessed glazing band (Concept mode) */}
            {!isZoning && (
              <mesh position={[vol.u0 - 0.04, vol.y0 + dy * 0.54, -vc]}>
                <boxGeometry args={[0.1, dy * 0.52, dv * 0.76]} />
                <meshStandardMaterial
                  color={isSelected ? '#7dd3fc' : '#26465e'}
                  roughness={0.22}
                  metalness={0.45}
                  clippingPlanes={clippingPlanes}
                />
              </mesh>
            )}

            {/* Open Stepped West Garden Terrace / Balcony Deck + Solid Parapet + Glass Rail + Pergola */}
            {hasBalcony && bDu > 0.5 && (
              <group>
                {/* Terrace floor deck */}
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
                    roughness={0.82}
                    clippingPlanes={clippingPlanes}
                    clipShadows
                  />
                </mesh>
                {/* West front parapet wall (matching Knafo Klimor crisp white horizontal balconies!) */}
                <mesh position={[vol.balcony_u0! + 0.12, vol.y0 + 0.68, -vc]} castShadow>
                  <boxGeometry args={[0.24, 0.95, dv]} />
                  <meshStandardMaterial
                    color={isSelected ? '#0ea5e9' : slabColor}
                    roughness={0.75}
                    clippingPlanes={clippingPlanes}
                  />
                </mesh>
                {/* Side parapet returns */}
                <mesh position={[bUc, vol.y0 + 0.68, -(vol.v1 - 0.1)]}>
                  <boxGeometry args={[bDu, 0.95, 0.2]} />
                  <meshStandardMaterial color={slabColor} roughness={0.75} clippingPlanes={clippingPlanes} />
                </mesh>
                <mesh position={[bUc, vol.y0 + 0.68, -(vol.v0 + 0.1)]}>
                  <boxGeometry args={[bDu, 0.95, 0.2]} />
                  <meshStandardMaterial color={slabColor} roughness={0.75} clippingPlanes={clippingPlanes} />
                </mesh>
                {/* Uniform aluminum pergola overhang (Takanon §4.1.2.ב.ט) */}
                {!isZoning && vol.has_pergola && (
                  <mesh position={[vol.u0 - bDu * 0.35, y1 - 0.12, -vc]} castShadow>
                    <boxGeometry args={[bDu * 0.7, 0.14, dv * 0.85]} />
                    <meshStandardMaterial
                      color="#475569"
                      roughness={0.45}
                      metalness={0.5}
                      clippingPlanes={clippingPlanes}
                    />
                  </mesh>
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
  if (!show1961) return null;

  return (
    <group name="project-1961-buildings">
      {data.plots.map((plot) =>
        plot.buildings.map((bldg) => (
          <Building1961Group
            key={`${plot.plot}-${bldg.id}`}
            plot={plot}
            bldg={bldg}
            clippingPlanes={clippingPlanes}
          />
        ))
      )}
    </group>
  );
}
