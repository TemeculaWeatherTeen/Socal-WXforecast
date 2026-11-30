#!/usr/bin/env bash
# run.sh DIST HOURS : geogrid -> ungrib -> metgrid -> real -> wrf
set -euo pipefail
DIST=$(realpath "$1"); HOURS=$2; HERE=$(cd "$(dirname "$0")" && pwd); WORK=$HOME/wrfrun; GEOG=$HOME/WPS_GEOG; OUT=$HERE/../wrf-out
mkdir -p "$WORK" "$GEOG" "$OUT"
step() { echo; echo "=== $1 ($(date -u +%H:%M:%S)) ==="; }
fail() { tail -n 60 "$1"; echo "::error::$2 failed"; exit 1; }

step "HRRR download"
python3 "$HERE/prepare.py" "$HOURS" "$WORK" "$GEOG"

step "static terrain and land-use data"
for n in topo_gmted2010_30s modis_landuse_20class_30s_with_lakes soiltemp_1deg soiltype_top_30s soiltype_bot_30s albedo_modis greenfrac_fpar_modis lai_modis_10m maxsnowalb_modis orogwd_10m; do
  curl -fsSL --retry 4 "https://www2.mmm.ucar.edu/wrf/src/wps_files/$n.tar.bz2" -o "$GEOG/$n.tar.bz2"
  tar -xjf "$GEOG/$n.tar.bz2" -C "$GEOG"; rm "$GEOG/$n.tar.bz2"; echo "$n ok"
done
if [ -d "$GEOG/WPS_GEOG" ]; then mv "$GEOG"/WPS_GEOG/* "$GEOG"/; fi
du -sh "$GEOG"; df -h "$HOME"

cd "$WORK"
cp -r "$DIST"/wps/* .
cp "$HERE/Vtable.HRRR.prs" Vtable
step geogrid
./geogrid.exe > geogrid.out 2>&1 || true
[ -f geo_em.d01.nc ] || fail geogrid.out geogrid
step ungrib
./link_grib.csh hrrr/f*.grib2
./ungrib.exe > ungrib.out 2>&1 || true
grep -q "Successful completion" ungrib.out || fail ungrib.out ungrib
rm -rf hrrr GRIBFILE.*
step metgrid
./metgrid.exe > metgrid.out 2>&1 || true
grep -q "Successful completion" metgrid.out || fail metgrid.out metgrid
rm -f FILE:*

first=$(find . -maxdepth 1 -type f -name 'met_em.d01.*.nc' -print | sort | head -n 1)
[ -n "$first" ] || { echo "::error::No met_em.d01 files found"; exit 1; }

# real.exe validates the NUM_METGRID_SOIL_LEVELS global attribute.
# Do not use num_st_layers here: it is a different netCDF dimension.
# Read the NetCDF global attributes directly. Parsing ncdump text is
# brittle across netCDF versions and attribute formatting.
METGRID_LEVELS=$(python3 - "$first" <<'PY'
import sys
from netCDF4 import Dataset

path = sys.argv[1]
with Dataset(path) as ds:
    # WPS writes atmospheric levels as a dimension, not a global attribute.
    dim_name = "num_metgrid_levels"
    if dim_name not in ds.dimensions:
        raise SystemExit(
            f"Missing NetCDF dimension {dim_name} in {path}. "
            f"Dimensions: {', '.join(ds.dimensions.keys())}"
        )
    nlev = len(ds.dimensions[dim_name])

    # Soil levels are stored as a global attribute.
    soil_name = "NUM_METGRID_SOIL_LEVELS"
    attrs = {name.upper(): name for name in ds.ncattrs()}
    actual_soil_name = attrs.get(soil_name)
    if actual_soil_name is None:
        raise SystemExit(
            f"Missing global attribute {soil_name} in {path}. "
            f"Attributes: {', '.join(ds.ncattrs())}"
        )
    nsoil = int(ds.getncattr(actual_soil_name))

    if nlev < 1 or nsoil < 1:
        raise SystemExit(f"Invalid metgrid counts: levels={nlev}, soil={nsoil}")
    print(f"{nlev} {nsoil}")
PY
) || { echo "::error::Failed to read metgrid dimensions/attributes from $first"; exit 1; }
read -r NLEV NSOIL <<< "$METGRID_LEVELS"
[[ "$NLEV" =~ ^[0-9]+$ && "$NSOIL" =~ ^[0-9]+$ ]] || {
  echo "::error::Invalid metgrid counts returned for $first: $METGRID_LEVELS"
  exit 1
}
echo "metgrid levels=$NLEV soil levels=$NSOIL (atmospheric dimension + soil global attribute)"

sed -i "s/@NLEV@/$NLEV/; s/@NSOIL@/$NSOIL/" namelist.input
if grep -Eq '@(NLEV|NSOIL)@' namelist.input; then
  echo "::error::Unresolved metgrid-level placeholder in namelist.input"
  exit 1
fi

cp -rn "$DIST"/run/* .                      # -n keeps our namelist.input
cp namelist.input "$OUT/"
MPI="mpirun --use-hwthread-cpus -np $(nproc)"
ulimit -s unlimited
step real
$MPI ./real.exe > real.out 2>&1 || true
grep -q "SUCCESS COMPLETE REAL_EM" rsl.error.0000 || { cat real.out; fail rsl.error.0000 real; }
step wrf
start=$(date +%s)
# Run WRF in the background so the Actions log can report live model progress.
$MPI ./wrf.exe > wrf.out 2>&1 &
WRF_PID=$!

# WRF writes timestep progress to rsl.out.0000. Report the newest timestep
# once per minute without flooding the Actions log with every model step.
(
  last_progress=""
  while kill -0 "$WRF_PID" 2>/dev/null; do
    if [ -f rsl.out.0000 ]; then
      progress=$(tail -n 200 rsl.out.0000 | grep -E 'Timing for main: time|SUCCESS COMPLETE WRF' | tail -n 1 || true)
      if [ -n "$progress" ] && [ "$progress" != "$last_progress" ]; then
        echo "[WRF progress $(date -u +%H:%M:%S)] $progress"
        last_progress="$progress"
      fi
    fi
    sleep 60
  done
) &
MONITOR_PID=$!

wait "$WRF_PID" || true
kill "$MONITOR_PID" 2>/dev/null || true
wait "$MONITOR_PID" 2>/dev/null || true

grep -q "SUCCESS COMPLETE WRF" rsl.error.0000 || { cat wrf.out; fail rsl.error.0000 wrf; }
secs=$(( $(date +%s) - start ))
echo "WRF took $secs s for $HOURS forecast hours ($(( secs / HOURS )) s per forecast hour, including start-up)"
cp rsl.error.0000 "$OUT/wrf.log"
step summary
python3 "$HERE/summary.py" "$WORK" "$OUT"
