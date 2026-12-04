# Ayelet HaCarmel 3D Explorer — Lottery Project 1961 (איילת הכרמל • הגרלה 1961)

Interactive, georeferenced 3D terrain, building, and apartment explorer for **Ayelet HaCarmel, Tirat Carmel** — focused on **Housing Lottery 1961 (Complex 71087: 8 plots, 90 dwellings)** with **Lottery 1960 (Complex 71088: 9 plots, 160 dwellings)**, neighboring planned sites, existing Tirat Carmel, Mount Carmel, and the Mediterranean Sea coastline modeled at 1:1 true scale.

**Live site:** https://eitan-shteinberg.github.io/ayelet-hacarmel-3d/

## Highlights

- **Proposed street furniture**: Illustrative poles on Streets 5 and 3 use warm LED diffusers at dusk. A stone walk and stairs follow the modeled hillside through XPLAN public open-space cell 412, between plot 8 and civic plot 201. Plots 8 and 16 share a residential boundary; no second crossing is drawn there. Toggle these details in Layers; they are not surveyed fixtures or an accessibility design.
- **Hillside terrain**: The 3 m site mesh and ~30 m regional mesh share their boundary edges, elevations and shading normals. The 1,736 survey spots correct the Copernicus DEM locally: triangles spanning more than 75 m are discarded, and the remaining elevation *differences*, not absolute levels, fade to zero over 100 m outside the supported footprint. This leaves unsurveyed ridges intact. The survey fit is in-sample, and sheet-fit RMS is **horizontal registration**, not independent vertical accuracy. Proposed grades interpolate seven road levels from [sheet 4_3](https://apps.land.gov.il/IturTabotData/nispachim/haifa/3050783/4_3.pdf); section 5–5 marks 93.60 m on Street 5 and 100.80 m on Street 3. Grading between controls, curb heights and landscaping are illustrative.
- **Mount Carmel skyline**: The original coastal/urban mesh ends **1,990 m east** of the origin and peaks at **351.7 m ASL**. A separate mesh continues east to **7,150 m**, reaching **542.5 m ASL** using [Copernicus GLO-30](https://registry.opendata.aws/copernicus-dem/) tiles `N32_E034` and `N32_E035` at **1:1 elevation**. This is a ~30 m digital *surface* model and can include tree crowns, not a bare-earth survey. From the default uphill viewpoint at bearing 75°, the exported skyline rises from roughly **3.01° to 3.61°**; nearer slopes still dominate the view from Street 5.
- **Ground imagery and roads**: Concept mode opens with live Esri aerial imagery. While it loads, if it is unavailable, or when switched off in Layers (`?sat=0`), the site and region use the bundled 2021 Sentinel-2 composite. ESA WorldCover, slope and the mapped shoreline refine this offline surface; its close-up grain is procedural. Zoning always shows parcel colors and contours instead of the photograph.
- **City and vegetation**: OSM and the [Overture Maps 2026-11-18 buildings release](https://stac.overturemaps.org/2026-11-18.0/buildings/building/collection.json) provide mapped footprints. Explicit OSM height/levels take priority; matched Overture heights/floors, slope-guarded GLO-30 estimates and type/area estimates follow. A new footprint does not imply a known height; source counts are recorded in `scene-metadata.json`. CAD planting symbols and OSM streets and green spaces guide urban planting. East of Project 1960, simulated Aleppo pine and maquis follow the 2021 WorldCover tree-cover and shrubland classes. Density tapers across the ridge independently of terrain mesh boundaries; individual plants and species are illustrative, not a survey.
- **Terraced buildings**: CAD-derived envelopes and guiding 2019 prototypes inform the massing. Garage sills and apron ends meet proposed ground. Across the four variants, 12 of 38 modeled approaches reach a road edge. The other 26 show threshold paving only: no tested alignment met frontage, grade and obstacle checks. Each plot’s inspector explains the limitation. Access, façades, green roofs and interiors are illustrative; check the [Mordot HaCarmel permit search](https://www.mordotcarmel.org/iturbakashot/) for submitted drawings.
- **Online aerial view**: At the site, [Esri World Imagery](https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer) identifies a Vantor acquisition from **20 February 2025** in its **60 cm** layer (source record: **0.34 m**). Source dates and resolution can vary across the live mosaic. The regional export matches the mesh aspect exactly: 2,928 × 2,368 px on desktop or 2,013 × 1,628 px on mobile, subject to the GPU texture limit. The site and 480 m close-up tiles request 0.30 m/pixel; export sampling is not native resolution. In proposed mode the photograph is shown with one aligned road overlay, including sidewalks, island rings, twelve illustrative crossings and parking markings. Existing mode shows no proposed paving.
- **Honest, provenance-tagged Project 1961 apartment explorer**: Interactive floor-stack picker for all 90 apartment slots with explicit badges distinguishing **Verified Statutory Rights** (`355-0578310`), **2019 Guiding Appendix**, and **Scenario Estimates** (while permit status remains `הוגשה בקשה`).
- **Nearby / בסביבה**: Labels are on by default in daytime map and free views; the guide stays closed. Tools → Layers lets you turn labels off without opening the guide. Open the directory from Map, Tools → Layers, or a plot’s details. A selected plot stays the distance origin while you pan or change floors. With no plot selected, distances start at the documented neighborhood center. Pinning a place does not move the camera; **Show on map** is available only for places inside the 3D city model. Regional destinations appear in the north-up inset instead.
- **Distances and directions**: Nearby reports approximate straight-line distances in local ITM metres, not travel times. Google Maps and Waze links use an existing public road as the departure reference, never a proposed driveway. Road junctions reflect the cited map evidence, not live traffic or access conditions. The device remembers an explicit label preference. A shared view with labels off includes `?nearby=0`; the default needs no URL parameter.
- **Local evidence**: The guide distinguishes 32 existing streets from planned Streets 3 and 5, and includes 11 local landmarks and three mapped Route 4 junctions. MATAM, Sammy Ofer Stadium and Hof HaCarmel are represented by verified **public transit arrival points**, not inferred gates. For example, Plot 16 to the MATAM stop is about **4.4 km straight-line**. School and residential orientation markers offer no route or visitor-entry claim.
- **Buyer analysis tools**:
  - **Balcony POV** starts at deck center, 1.6 m above the modeled finished floor. The seven seaward rays originate at that eye. Turning inland changes the in-frame samples, not the deck or its seaward result; there is no invented east balcony.
  - **Sea check** tests seven directions across a 48° sector centered on the balcony’s outward normal, to water two regional cells beyond the [mapped shore](https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N32_00_E034_00_DEM/AUXFILES/Copernicus_DSM_COG_10_N32_00_E034_00_WBM.tif). The bars summarize structural gaps; the in-frame count considers camera angle and screen aspect. Estimated roof heights and intersecting modeled tree crowns are flagged separately. Missing buildings, weather and the distant horizon are not tested; a clear ray is not a guaranteed view.
  - **Existing vs. proposed**: Layers switches the site at the same camera pose without changing the planning scenario or layer preferences. Existing hides planned buildings, walls, infrastructure and proposed plantings; zoning can still show statutory parcels. The aerial acquisition date is not a construction or vegetation survey date. If higher ground requires a clearance adjustment, switching back restores the original viewpoint unless you navigate away.
  - **Solar and shadow simulator** (`suncalc` for `32.7513°N, 34.9776°E`): Morning is 08:30 and Day is 13:30 local time. Sunset places the descending sun **2.5° above the horizon** (17–19 minutes before the calculated upper-limb sunset on these dates); Dusk is 12 minutes after sunset. The lighting menu also plays a 12-second afternoon-to-dusk sweep. Pausing or choosing a preset updates the shareable `hour=` without writing history on animation frames.
  - **Morning sun**: The Sun panel estimates when the sun first clears the mapped eastern terrain, including the crest about 7 km from the neighborhood. It samples only where the meshes have coverage, using ground-level eye height or the modeled balcony eye. In low eastern light the shadow camera includes upstream crest terrain without widening the project shadow map. Individual buildings, vegetation and weather are not modeled for this estimate; the regional DSM itself can include canopy.
  - **Mediterranean panorama**: The water stays at +0.05 m and meets the regional mesh along the mapped shoreline. Its submerged shelf is for rendering, **not surveyed bathymetry**. Choose **Clear** or **Coastal haze** in Lighting or Sun; `?vis=hazy` shares the latter. At sunset, water haze begins around 3.8 km in clear air or 1.8 km in haze, independently of land fog. These are illustrative atmospheres, not weather forecasts or changes to the nearshore geometry check.
  - **Balcony controls**: Enter the highest modeled west-facing slot directly from a plot, or choose a particular floor. The mobile plot sheet can collapse to a peek. In balcony view the floor, aspect and light controls move into a bottom dock, leaving the horizon unobstructed.
  - **Free-flight navigation**: Move with **WASD** or the arrow keys; turn with **Q/E**. Movement keeps your viewing direction, even when the camera rises to clear a hill. Use **R/F** or **Space/C** for altitude up/down: tap for 16 m or hold to glide, with **Shift** to move faster. **Page Up/Down** change altitude unless a plot is selected, in which case they change floors. The camera keeps at least 2.2 m clearance over its terrain or sea footprint and stays below the 1,400 m ASL ceiling. Balcony views retain their modeled eye positions.
  - **Walk or fly**: Street viewpoints select a 1.8 m/s walk (4.8 m/s with Shift; 1.5 m per tap). Aerial viewpoints select a 12–340 m/s fly pace that increases with clearance and orbit distance. The navigation rail toggles pace on either device. Click **?** or press **H** for shortcuts.
  - **3D WebGL Section Clipping Plane + 2D Elevation Profile** aligned to official `4_3.pdf` Sections `3-3`–`6-6`.
- **Planning evidence**: Base statutory counts are 90 (1961) and 160 (1960). The 107-unit 1961 option is hypothetical. The preliminary SI 5281 record for 1960 reports **190 units, 9 floors, 42,434 m² in aggregate**, not approval of individual buildings or apartments. Estimated splits never replace statutory rights in the data.

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite 6, Three.js (`@react-three/fiber` + `@react-three/drei`), Tailwind CSS v4, Zustand, SunCalc, Vitest.
- **Offline GIS/3D Pipeline (`pipeline/`)**: Python (`pyproj`, `shapely`, `pymupdf`, `tifffile`, `numpy`, `scipy`, `trimesh`, `Pillow`).

## Development & Reproducible Pipeline

```bash
# Install frontend dependencies
npm install

# Run unit tests & build static GitHub Pages bundle
npm test
npm run build

# (Optional) Re-run the full offline GIS/PDF -> GLB compilation pipeline
python -m venv pipeline/.venv
pipeline/.venv/Scripts/pip install -r pipeline/requirements.txt
pipeline/.venv/Scripts/python pipeline/01_fetch_sources.py
pipeline/.venv/Scripts/python pipeline/02_extract_and_georef.py
pipeline/.venv/Scripts/python pipeline/02b_extract_cad_from_pdfs.py
pipeline/.venv/Scripts/python pipeline/03_build_terrain.py
pipeline/.venv/Scripts/python pipeline/03b_generate_pbr_textures.py
pipeline/.venv/Scripts/python pipeline/04_build_buildings_and_apartments.py
pipeline/.venv/Scripts/python pipeline/05_validate_scene.py
```

For a before/after terrain audit, run `python pipeline/terrain_checks.py --compare <commit>` with the pipeline environment. It measures the actual GLB triangles without checking out the older revision. The topology and cliff checks work on shipped assets alone; survey and DEM comparisons also need the local source inputs from stages 1–2.

## Disclaimer

ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium. The [land-cover map and Sentinel-2 composite](https://esa-worldcover.org/en/data-access) are used under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); this project crops, reprojects, tone-balances and annotates them. [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) supply the mapped streets, buildings and green spaces.

Overture Maps Foundation, [Buildings attribution](https://docs.overturemaps.org/attribution/#buildings), release `2026-11-18.0`. All contributing Overture records in this extract report ODbL-1.0; the more permissive licenses used by other Overture themes do not apply to these records. The extract adds footprints but no independent numeric building heights in this area. The Sources panel distinguishes heights from estimates and links the tallest modeled buildings to their OSM evidence.

The 2019 building layouts and sections are guiding planning documents (`מנחה`) and do not replace final approved permits (`גרמושקה`) or developer contract drawings. Regional imagery, modeled buildings and proposed construction represent different dates, not a simultaneous survey.
