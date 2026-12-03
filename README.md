# Ayelet HaCarmel 3D Explorer — Lottery Project 1961 (איילת הכרמל • הגרלה 1961)

Interactive, georeferenced 3D terrain, building, and apartment explorer for **Ayelet HaCarmel, Tirat Carmel** — focused on **Housing Lottery 1961 (Complex 71087: 8 plots, 90 dwellings)** with **Lottery 1960 (Complex 71088: 9 plots, 160 dwellings)**, neighboring planned sites, existing Tirat Carmel, Mount Carmel, and the Mediterranean Sea coastline modeled at 1:1 true scale.

**Live site:** https://eitan-shteinberg.github.io/ayelet-hacarmel-3d/

## Highlights

- **Hillside terrain**: The 3 m site mesh interpolates 1,736 elevation spots and blends into the ~30 m Copernicus regional surface. The centimetre-scale sheet-fit residual is **horizontal registration**, not vertical terrain accuracy. Proposed grades interpolate seven road levels from [sheet 4_3](https://apps.land.gov.il/IturTabotData/nispachim/haifa/3050783/4_3.pdf). Its approximately registered key-plan traces cross XPLAN cells 501 (Street 5) and 502 (Street 3); for example, section 5–5 marks 93.60 m and 100.80 m respectively. Grading between controls, curb heights and landscaping are illustrative.
- **Ground imagery and roads**: Concept mode uses a single georeferenced 2021 Sentinel-2 median RGB composite for the site and regional terrain. ESA WorldCover, slope, and the mapped shoreline refine rock and sand; close-up grain is procedural, not measured sub-metre imagery. Proposed paving is drawn across parcel boundaries as one road network, with continuous roundabout approaches. Switch to planning mode for parcel colors and contours.
- **City and vegetation**: The expanded OSM window includes Route 4, Tirat Carmel neighborhoods and mapped parks. Building height uses explicit OSM height or floor counts first. Only resolved roofs with sufficient nearby low-slope ground get a 30 m DSM estimate; other buildings use type/area estimates. WorldCover tree and shrub classes, planning-appendix tree symbols and OSM green spaces guide placement. Individual crowns, species, façades and roof treatments are illustrative.
- **Terraced buildings**: CAD-derived envelopes and guiding 2019 prototypes inform the massing. Stair cores, podiums, apartments, balconies, windows and finishes are modeled, not measured construction or permit drawings. Concept mode shows ground cover and proposed paving; planning mode adds zoning colors, parcel lines and contours. Optional Esri imagery uses the terrain mesh’s actual ITM extent and aspect ratio.
- **Honest, provenance-tagged Project 1961 apartment explorer**: Interactive floor-stack picker for all 90 apartment slots with explicit badges distinguishing **Verified Statutory Rights** (`355-0578310`), **2019 Guiding Appendix**, and **Scenario Estimates** (while permit status remains `הוגשה בקשה`).
- **Buyer analysis tools**:
  - **Balcony POV** starts at deck center, 1.6 m above the modeled finished floor. West-facing rays originate at that same eye. Turning inland keeps you on the same deck, so the facade can block the view; there is no invented east balcony.
  - **Sea check** tests seven rays to water two regional cells beyond the approximate shore from the [Copernicus GLO-30 water-body mask](https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N32_00_E034_00_DEM/AUXFILES/Copernicus_DSM_COG_10_N32_00_E034_00_WBM.tif) (ocean class 1). No result is shown until all enabled structural layers are mounted. Trees, unmapped buildings, weather and the distant horizon are not tested; a clear ray is not a guaranteed sea view.
  - **Real Solar & Shadow Simulator** (`suncalc` for `32.7513°N, 34.9776°E`) across summer, equinox, and winter.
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

## Disclaimer

ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium. The [land-cover map and Sentinel-2 composite](https://esa-worldcover.org/en/data-access) are used under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); this project crops, reprojects, tone-balances and annotates them. [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) supply the mapped streets, buildings and green spaces.

The 2019 building layouts and sections are guiding planning documents (`מנחה`) and do not replace final approved permits (`גרמושקה`) or developer contract drawings. Regional imagery, modeled buildings and proposed construction represent different dates, not a simultaneous survey.
