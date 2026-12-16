import { create } from 'zustand';

export type FlightBuilding = { plot: string; building: string };
export type FlightSurfaceHit = { instanceId?: number; faceIndex?: number | null };
export type FlightOwner = FlightBuilding | ((hit: FlightSurfaceHit) => FlightBuilding | undefined);
const identity = (owner: FlightBuilding) => ({plot:owner.plot,building:owner.building});
export function flightOwnerData(source: FlightOwner) {
  return {flightBuildingOwner: typeof source === 'function' ? (hit: FlightSurfaceHit) => {
    const owner=source(hit); return owner && identity(owner);
  } : identity(source)};
}
type Identify = (clientX: number, clientY: number) => FlightBuilding | null;
let identify: Identify | null = null;
export const useFlightIdentification = create<{ picked: FlightBuilding | null }>(() => ({picked:null}));
export function registerFlightIdentification(fn: Identify) {
  identify = fn;
  return () => {
    if (identify !== fn) return;
    identify = null; clearFlightIdentification();
  };
}
export const identifyFlightBuilding = (x: number, y: number) => identify?.(x,y) ?? null;
export function clearFlightIdentification() {
  if (useFlightIdentification.getState().picked) useFlightIdentification.setState({picked:null});
}
