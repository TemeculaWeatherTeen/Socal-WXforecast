# 2.5 km 3-D forecast and hourly website updates

## What changed

- The model and map grid now use 2.5 km spacing over the same Southern California box.
- The grid is 241 × 133 cells (32,053 horizontal columns), with 32 vertical levels by default.
- Terrain is averaged over a footprint sized for the 2.5 km grid.
- `forecast3d.mjs` writes `data/manifest.json` after every completed hour.
- The 3-D workflow publishes the site to the `gh-pages` branch after hour +0 and after every completed forecast hour.
- An already-open map checks for a newer manifest every 60 seconds and advances automatically while it is in follow mode.
- The legacy 2-D workflow is now manual and artifact-only so it cannot overwrite the hourly 3-D site.

## One-time GitHub Pages setting

In the repository on GitHub:

1. Open **Settings → Pages**.
2. Under **Build and deployment**, set **Source** to **Deploy from a branch**.
3. Select branch **gh-pages** and folder **/(root)**, then save.
4. Under **Settings → Actions → General → Workflow permissions**, ensure workflows have permission to read and write repository contents. The 3-D workflow requests `contents: write`.

The first successful 3-D workflow run creates the `gh-pages` branch if it does not already exist. GitHub Pages may take a few minutes to publish each branch update.

## Run

Open **Actions → forecast3d → Run workflow**, choose the forecast length (default 24 hours), and start it.

The GFS fetch happens before model integration starts. Once the initial frame is prepared, the website is published at hour +0 and then refreshed after each completed hour. The workflow also retains a downloadable artifact at the end.

## Runtime and numerical settings

The first 2.5 km benchmark deliberately keeps the existing `DT=20` seconds and `NSUB=12` gravity-wave substeps. This avoids changing the time integration at the same time as the grid. The smaller grid has about 36% as many horizontal columns as the former 1.5 km grid; actual runtime must be measured because boundary processing, terrain, and output work also contribute.

Do not assume that a larger timestep is stable just because the horizontal grid is coarser. Benchmark and validate the first run before changing `DT` or `NSUB`.
