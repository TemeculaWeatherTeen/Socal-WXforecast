# 2.5 km 3-D forecast and hourly website updates

## What changed

- The model and map grid now use 2.5 km spacing over the same Southern California box.
- The grid is 241 × 133 cells (32,053 horizontal columns), with 32 vertical levels by default.
- Terrain is averaged over a footprint sized for the 2.5 km grid.
- `forecast3d.mjs` writes `data/manifest.json` after every completed hour.
- After hour +0 and after every completed forecast hour, the 3-D workflow deploys the site itself with GitHub Actions. No `gh-pages` branch is used.
- An already-open map checks for a newer manifest every 60 seconds and advances automatically while it is in follow mode.
- The legacy 2-D workflow is manual and artifact-only so it cannot overwrite the hourly 3-D site.

## One-time GitHub Pages setting

In the repository on GitHub:

1. Open **Settings → Pages**.
2. Under **Build and deployment**, set **Source** to **GitHub Actions**.

## Input data

The initial state is the hour-0 HRRR (3 km) analysis, and the lateral boundaries come from later forecast hours of the same HRRR run, every 3 hours (`scripts/gfs/fetch_hrrr.py`). HRRR runs every hour; only the 00/06/12/18Z runs go past 18 hours, so asking for more than 18 hours uses one of those, which can be several hours older. If the HRRR fetch fails, the workflow uses GFS instead and shows a warning.

## Run

The workflow runs on a schedule every 3 hours (00, 03, 06 ... 21 UTC) with an 18-hour forecast. To run by hand, open **Actions → forecast3d → Run workflow** and choose the length (1 to 48 hours).

The input fetch happens before model integration starts. Once the initial frame is prepared, the site is deployed at hour +0 and after each completed hour. The workflow also retains a downloadable artifact at the end.

## Runtime and numerical settings

Defaults now scale with the grid spacing (`dx`), so changing `DX` in `js/config.js` keeps the run stable:

- Advective time step `DT` = `dx / 62.5` seconds, so 40 s at 2.5 km (20 s at 1.5 km). Override with the `DT` environment variable.
- Gravity-wave substeps `NSUB` = 12, so the fast step is `DT / 12` = 3.3 s at 2.5 km. It must stay under about 3.5 s at 2.5 km (about 2 s at 1.5 km), or the run goes unstable. Do not raise `DT` without raising `NSUB` to match.
- Lateral relaxation zone `bw` = 36 km worth of cells (14 cells at 2.5 km). The old fixed 20 cells was 50 km at 2.5 km, which pulled ~30% of the domain toward GFS instead of letting the model's own physics run.

Measured on a synthetic 241 x 133 x 32 grid in a 1-core sandbox: ~1.5 s per 40 s step, about 2.5 minutes per forecast hour. The GitHub runner will differ; check the first run's log.

Validated at 2.5 km / 40 s with moist sheared flow, Coriolis and the full physics (4 h), and with a uniform 30 m/s wind (3 h, winds to 47 m/s). Test scripts are in `test3d/`.

## Physics in the core

Hydrostatic terrain-following dynamics, WRF Kessler warm rain (T >= 0 C), WRF WSM3 cold-phase ice/snow processes (T < 0 C), implicit vertical mixing, and a land-surface energy balance (solar angle, longwave, bulk heat and moisture fluxes, slab skin temperature; ocean uses the sea-surface temperature from the input model). Not yet included: a boundary-layer scheme beyond the mixing above, radiation through cloud layers, and CAPE / CIN / lifted-index / gust fields (these show as blank in the viewer).
