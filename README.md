# Ayelet HaCarmel 3D Explorer — Lottery Project 1961 (איילת הכרמל • הגרלה 1961)

Interactive, georeferenced 3D terrain, building, and apartment explorer for **Ayelet HaCarmel, Tirat Carmel** — focused on **Housing Lottery 1961 (Complex 71087: 8 plots, 90 dwellings)** with **Lottery 1960 (Complex 71088: 9 plots, 160 dwellings)**, neighboring planned sites, existing Tirat Carmel, Mount Carmel, and the Mediterranean Sea coastline modeled at 1:1 true scale.

**Live site:** https://eitan-shteinberg.github.io/ayelet-hacarmel-3d/

## Highlights

- **Survey-grade dual hillside terrain**: 1,736 licensed-surveyor spot elevations extracted directly from georeferenced 1:1250 statutory zoning sheets (`RMS < 2 cm` in ITM `EPSG:2039`) fused with proposed road grades from `4_3.pdf` Sections `3-3`–`6-6`, seamlessly blended into Copernicus GLO-30 out to Mount Carmel ridge (`352 m`) and the Mediterranean Sea (`0.0 m`). Switch live between **Proposed Graded** and **Existing Natural** ground.
- **Architecturally faithful terraced buildings**: Models the actual Knafo Klimor 2019 planning prototypes (`E6-DW` twin buildings on Plot 1, `A8.3/10.3/12.3-DW` twin-wing downhill terraces on Plots 3–7, `B10/14-UP` uphill wedge terraces on Plots 8 & 16, `O16-UP` on Project 1960 including Double Plot 33, plus civic/commercial landmarks `801` & `201`) with curved vaulted roofs, recessed garden terraces, aluminum pergolas, and parking podiums. Switch between **2019 Architectural Concept** and **Schematic Zoning Envelopes**.
- **Honest, provenance-tagged Project 1961 apartment explorer**: Interactive floor-stack picker for all 90 apartment slots with explicit badges distinguishing **Verified Statutory Rights** (`355-0578310`), **2019 Guiding Appendix**, and **Scenario Estimates** (while permit status remains `הוגשה בקשה`).
- **Buyer analysis tools**:
  - **Step onto Balcony POV** at exact `finishedFloor + 1.6 m` eye height with live `▲ Floor Up / ▼ Floor Down` elevator stepping and West (Sea) / East (Carmel) aspect toggle.
  - **Real-time 3D Mediterranean Sea Sightline Raycaster** testing occlusion against terrain, planned buildings, and 865 existing Tirat Carmel OSM buildings.
  - **Real Solar & Shadow Simulator** (`suncalc` for `32.7513°N, 34.9776°E`) across summer, equinox, and winter.
  - **3D WebGL Section Clipping Plane + 2D Elevation Profile** aligned to official `4_3.pdf` Sections `3-3`–`6-6`.
- **Desktop & mobile bilingual UX**: Hebrew RTL default with instant English LTR toggle, desktop collapsible sidebar, mobile 3-state bottom sheet, touch-optimized camera controls, and shareable URL state.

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
pipeline/.venv/Scripts/python pipeline/03_build_terrain.py
pipeline/.venv/Scripts/python pipeline/04_build_buildings_and_apartments.py
pipeline/.venv/Scripts/python pipeline/05_validate_scene.py
```

## Disclaimer

This model is compiled solely from public official sources (Statutory Plan `355-0578310`, XPLAN/MOCH GIS, Copernicus DEM, and OpenStreetMap). The 2019 building layouts and sections are guiding planning documents (`מנחה`) and do not replace final approved permits (`גרמושקה`) or developer contract drawings.
