export type Language = 'he' | 'en';
export type ProjectId = '1961' | '1960';
export type ProjectScope = '1961' | '1960' | 'both';
export type TerrainMode = 'proposed' | 'existing';
export type TravelPace = 'walk' | 'fly';
export type VisualStyle = 'concept' | 'zoning';
export type PlanMode = 'base_2019' | 'sheves_2026';
export type SeasonId = 'summer' | 'equinox' | 'winter';
export type VisibilityMode = 'clear' | 'hazy';
export type SidebarTab = 'plots' | 'layers' | 'sun' | 'sections';
export type NavigationAction = 'forward' | 'back' | 'left' | 'right' | 'rotateLeft' | 'rotateRight' | 'altitudeUp' | 'altitudeDown';
export type CameraActionType = 'zoomIn' | 'zoomOut' | 'alignNorth' | 'resetView' | NavigationAction;
export type SheetSnap = 'peek' | 'half' | 'full';
export type CameraPresetId =
  | 'overview'
  | 'west_uphill'
  | 'carmel_outlook'
  | 'focus_1961'
  | 'focus_1960'
  | 'east_to_sea'
  | 'street3_eye'
  | 'street5_eye'
  | 'balcony_west'
  | 'balcony_east'
  | 'section';

export type ConfidenceTier =
  | 'statutory_verified'
  | 'planning_appendix_2019'
  | 'scenario_estimate'
  | 'registry_record'
  | 'context_dem';

export interface BuildingBounds {
  u0: number;
  u1: number;
  v0: number;
  v1: number;
  y0: number;
  y1: number;
}

export interface GarageApproach {
  road_cell: '501' | '502';
  extent: 'road_edge' | 'retaining_wall' | 'steep_grade' | 'frontage_limit' | 'fixture_conflict';
  confidence: 'scenario_estimate';
  role: 'illustrative_curb_link' | 'threshold_transition_only';
  limitation_en?: string;
  limitation_he?: string;
  turn_deg: number; // tested curb alignment; partial paving may stop before that heading
  peak_grade_pct: number;
  peak_crossfall_pct: number;
  clear_width_m: number;
  search: {
    tested: number; oblique_tested: number; within_frontage: number; wall_clear: number;
    fixture_clear: number; grade_ok_ignoring_walls: number; feasible: number;
    distinct_curb_stations: number; best_peak_grade_pct: number | null;
    grade_limit_pct: number; crossfall_limit_pct: number;
  };
  edges_uv: [number, number, number, number][]; // low-side u,v and high-side u,v, at each station
  stations: [number, number, number, number, number, number, number][]; // five paving heights, two buried toes
}

export interface BuildingVolume extends Omit<BuildingBounds, 'y1'> {
  kind: 'foundation' | 'parking' | 'podium_green_roof' | 'core' | 'unit_slab' | 'vault_roof';
  y1?: number;
  arch_h?: number;
  slot_id?: string;
  floor?: number;
  balcony_u0?: number;
  balcony_u1?: number;
  has_pergola?: boolean;
  garage_side?: 'east' | 'west';
  garage?: GarageApproach;
  garage_recess?: BuildingBounds;
}

export interface Building1961 {
  id: string;
  code: string;
  name_he: string;
  name_en: string;
  prototype: string;
  units: number;
  floors: number;
  datum_00_asl_m: number;
  street_asl_m: number;
  roof_peak_asl_m: number;
  height_above_datum_m: number;
  center_local: [number, number];
  angle_rad: number;
  volumes: BuildingVolume[];
}

export interface ApartmentSlot {
  id: string;
  plot: string;
  building: string;
  floor: number;
  rel_street_floors: number;
  elevation_asl_m: number;
  eye_height_asl_m: number;
  wing: 'N' | 'S' | 'C' | 'full';
  label_he: string;
  label_en: string;
  slot_type: 'garden' | 'terraced' | 'small_20pct' | 'penthouse';
  primary_aspect: string;
  secondary_aspects: string[];
  est_rooms: string;
  est_net_sqm_band: string;
  terrace_depth_m: number;
  balcony_world_3js: [number, number, number];
  confidence: ConfidenceTier;
}

export interface Plot1961 {
  plot: string;
  mavat_name: string;
  dira_objectid: number | null;
  area_m2: number;
  centroid_3js: [number, number, number];
  ew_angle_deg: number;
  ground_z_west_m: number;
  ground_z_center_m: number;
  ground_z_east_m: number;
  statutory: {
    zone: string;
    units: number;
    primary_sqm: number;
    service_above_sqm: number;
    service_below_sqm: number;
    total_sqm: number;
    avg_primary_sqm_per_unit: number;
    max_height_m: number;
    max_floors: number;
    max_buildings: number;
    setbacks_m: number[];
    small_units_min_20pct: number;
    terraced_units_min_60pct: number;
    confidence: ConfidenceTier;
  };
  appendix_2019: {
    prototype: string;
    step_direction: 'DW' | 'UP';
    buildings_illustrated: number;
    parking_access_he: string;
    parking_access_en: string;
    confidence: ConfidenceTier;
  };
  buildings: Building1961[];
  apartments: ApartmentSlot[];
}

export interface ShevesScenarioData {
  total_units: number;
  bonus_units: number;
  bonus_pct: number;
  lottery_units: number;
  market_units: number;
  filing_stage?: 'preliminary';
  si5281_pid?: number;
  reported_floors?: number;
  reported_area_sqm?: number;
  energy_rating?: string;
  basis_he: string;
  basis_en: string;
  plots: Plot1961[];
}

export interface Project1961Data {
  lottery_id: string;
  complex_id: string;
  developer: string;
  developer_en: string;
  permit_status_he: string;
  permit_status_en: string;
  total_plots: number;
  total_units: number;
  lottery_units: number;
  market_units: number;
  price_per_sqm_nis: number;
  plots: Plot1961[];
  sheves_scenario?: ShevesScenarioData;
}

export interface PermitRegistryEntry {
  id: string;
  project_he: string;
  project_en: string;
  developer_he: string;
  developer_en: string;
  base_units: number | null;
  reported_units: number | null;
  projected_sheves_units: number | null;
  floors_above_ground: string;
  floors_above_ground_en: string;
  status_he: string;
  status_en: string;
  updated: string;
  certificate_date?: string;
  building_updated?: string;
  designation_updated?: string;
  source_url: string;
  confidence: ConfidenceTier;
}

export interface PlotBadge {
  plot: string;
  group: string;
  units: number;
  prototype: string;
  pos_3js: [number, number, number];
}

export interface SectionProfile {
  id: string;
  label_he: string;
  label_en: string;
  n_local_m: number;
  north_per_east: number;
  z_3js: number;
  samples: [number, number, number][]; // [x, z_proposed, z_existing]
  markers: { plot: string; x: number; z: number; group: string }[];
}

export interface ProvenanceEntry {
  layer_he: string;
  layer_en: string;
  confidence: ConfidenceTier;
  source: string;
  url: string;
  license_url?: string;
  notes_he: string;
  notes_en: string;
}

export interface ElevationErrors {
  n:number; mae_m:number|null; rmse_m:number|null; median_bias_m:number|null; p95_abs_m:number|null;
}
interface CanopyComparisons {
  all:ElevationErrors; low_canopy:ElevationErrors; forest:ElevationErrors; canopy_pearson:{n:number;r:number|null};
}
export interface ElevationAudit {
  survey_cv:{folds:number;block_m:number;all:ElevationErrors;supported:ElevationErrors};
  atl08:{doi:string; bbox_segments:number; geoid_range_m:number[]; observed_rgts:number[];
    surfaces:Record<'existing'|'regional'|'crest',CanopyComparisons & {before_uncertainty_screen:CanopyComparisons}>};
  road_controls:{url:string;rows:{cell:string;section:number;elevation_m:number;proposed_m:number;error_m:number}[]};
  summit:{lon_lat:[number,number];published_asl_m:number;mesh_at_point_m:number;difference_m:number;elevation_url:string};
}
export interface BuildingTruth {
  row_count:number; stage_counts:Record<string,number>; m_per_floor:number; source_url:string;
  completed:{building_id:number;osm_id?:number|string;decision:string;floors:number;source_url:string;street?:string;number?:string;
    edge_distance_m?:number;floor_area_ratio?:number;parcel_matches_registry?:boolean;parcel_plausible_footprints?:number}[];
  addressed_stage_a:{street:string;number:string;floors:number;source_url:string}[];
  osm:{building_count:number;height_count:number;levels_count:number;roof_shape_count:number;entrance_tag_count:number;url:string};
  plan:{url:string};
}

export interface SceneMetadata {
  generated_utc: string;
  osm_city: {
    height_distribution?:{before:CityHeightDistribution;after:CityHeightDistribution;added_footprints:number};
    statutory_towers?:{applied:number;by_neighborhood:Record<string,number>;by_plan:Record<string,number>;
      sightline_comparison:{rays:number;before:Record<string,number>;after:Record<string,number>};
      reviewed_plans?:{plan:string;status:string;reason:string;takanon_url:string;pdf_sha256:string|null}[];
      references:{plan:string;cell:string;neighborhood:string;neighborhood_he?:string;floors:number;height_m:number;pdf_url:string;page:number}[]};
    tower_geometry?:{exact_footprints:number;schematic_cores:number};
    orthophoto_roof_color_counts?:Record<string,number>;
    roof_evidence?:{photo:{source:string;attribution:string;acquisition_date:string;license:string;rights_reference:string}|null;
      source_review:{world_imagery:{layer_terms:string;city_intersecting_acquisitions:string[];site_acquisition:string}}};
    west_corridor?:{west_intersecting_rows:number;confirmed_new_footprints:number};
    atlas_study?:{
      private_build:boolean; public_ml_heights:number; delivered_geometry_pairs:number;
      direct_id_check:{city_way_ids:number; matching_native_ids:number};
      experiment:{eligible_ml:number; research_distribution:CityHeightDistribution;
        reference_errors:Record<'mapped_height_m'|'mapped_levels_x_3_1m'|'si5281_floors_x_3_1m',AtlasValidation>;
        atl08:{segments_intersecting_city_footprints:number;segments_intersecting_at_least_35m:number}};
    };
    building_truth: BuildingTruth;
    overture: { attribution_url: string };
    top_sightline_blockers: {
      osm_id: string | number; height_source: string; height_m: number;
      blocked_rays: number; affected_apartments: number; osm_url?: string;
      xplan?:[string,string];
    }[];
    top_sightline_blockers_scope: { city_footprints_with_first_hits: number; cohorts: Record<string, {
      rays: number; city_first: number; city_first_by_height_source: Record<string, number>;
    }> };
    tall_height_audit_at_least_35m: {
      osm_id: string | number;
      osm_url?: string;
      height_source: string;
      height_m: number;
      gba_id?: string;
      gba_var?: number;
      plan_rights?:{plan:string;cell:string;floors:number;height_m:number;pdf_url:string;page:number};
      osm_tags: { 'building:levels'?: string } | null;
      floor_estimate_m_not_a_measurement?: number;
    }[];
  };
  site: {
    name_he: string;
    name_en: string;
    plan_number: string;
    plan_version: number;
    lat: number;
    lon: number;
    crs: {
      source_gis: string;
      projected: string;
      origin_itm: { E0: number; N0: number; Z0: number };
      threejs_axis_mapping: string;
    };
  };
  terrain: {
    elevation_audit: ElevationAudit;
    site_bounds_local: [number, number, number, number];
    site_grid_step_m: number;
    proposed_stats: { site_z_existing_range: [number, number]; site_z_proposed_range: [number, number] };
    rim_normals_xz_1000: [east: number, north: number, normalXMilli: number, normalZMilli: number][];
    roads_overlay: { bounds_local: [number, number, number, number]; pixel_size_m: number; size_px: [number, number] };
    regional_bounds_local: [number, number, number, number];
    regional_grid_step_m: number;
    carmel_crest: {
      bounds_local: [number, number, number, number];
      grid_step_m: number;
      glb: string;
      albedo: string;
      peak_m: number;
      attribution: string;
      peak_local_en: [number, number];
      interior_high_point: { local_en: [number, number]; m: number };
      triangles: number;
      seam_normals_xz_10000: [number, number][];
      skyline_audit: {
        columns: string[];
        receivers: Record<'west_uphill' | 'street5_eye', {
          eye_3js: [number, number, number];
          samples: [bearing: number, beforeDeg: number, afterDeg: number, beforeM: number, afterM: number][];
        }>;
      };
    };
    coastline_local_en: [number, number][];
    carmel_peak_m: number;
  };
  georeferencing: {
    sheet_1: { rms_e_m: number; rms_n_m: number; raw_spot_count: number };
    sheet_2: { rms_e_m: number; rms_n_m: number; raw_spot_count: number };
    clean_survey_spot_count: number;
    survey_vs_copernicus_median_offset_m: number;
  };
  plot_badges: PlotBadge[];
  permit_registry?: PermitRegistryEntry[];
  sections: SectionProfile[];
  camera_presets: Record<string, { pos: [number, number, number]; target: [number, number, number] }>;
  provenance: ProvenanceEntry[];
}

export interface CityHeightDistribution {
  n:number; min_m:number; q25_m:number; median_m:number; q75_m:number; p90_m:number; p95_m:number; max_m:number; mean_m:number;
  at_least_m:{'15':number;'25':number;'35':number};
}

interface AtlasValidation {
  available:number;n:number;mae_m:number|null;median_signed_m:number|null;rmse_m:number|null;pearson_r:number|null;
}

export interface OsmBuildingInstance {
  height_source: string;
  pos: [number, number, number];
  size: [number, number, number];
  rotY: number;
  h: number;
  core?: [x:number, z:number, width:number, depth:number];
  light_roof?: boolean;
  roof_style?: 'flat' | 'solar' | 'terracotta';
  roof_rise?: number;
}

export type TreeTuple = [x: number, proposedY: number, z: number, crownRadius: number,
  height: number, species: number, source?: number, existingY?: number];

export interface SightlineRay {
  bearingDeg: number; // Compass bearing, clockwise from north.
  clear: boolean;
  blockerKind: 'terrain' | 'city' | 'project' | 'context' | null;
  estimatedHeight: boolean;
  heightSource: string | null;
  treeOnClearRay: boolean;
}

export interface SightlineResult {
  aptId: string;
  rays: SightlineRay[];
  treesChecked: boolean;
  treesInClearRays: number;
  verdict: 'clear' | 'partial' | 'glimpse' | 'blocked';
  clearRays: number;
  totalRays: number;
  nearestBlockerDistM: number | null;
  blockerSummary: string | null;
  coastDistanceKm: number;
  // Absent unless requested; null until the optional statutory records are available.
  futureRisk?: { crossingClearRays: number; plans: string[]; plansByRay: string[][] } | null;
}

export interface LayerVisibility {
  p1961: boolean;
  p1960: boolean;
  otherPlanned: boolean;
  publicSites: boolean;
  retainingWalls: boolean;
  proposedInfrastructure: boolean;
  osmExisting: boolean;
  trees: boolean;
  plotBadges: boolean;
  contextBadges: boolean;
}
