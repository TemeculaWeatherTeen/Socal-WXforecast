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
mapfile -t METGRID_LEVELS < <(python3 - "$first" <<'PY'
import sys
from netCDF4 import Dataset

path = sys.argv[1]
with Dataset(path) as ds:
    # NetCDF attribute names are case-sensitive. Normalize names so this
    # works with WPS builds that write lowercase or uppercase variants.
    attrs = {name.upper(): name for name in ds.ncattrs()}
    values = []
    for wanted in ("NUM_METGRID_LEVELS", "NUM_METGRID_SOIL_LEVELS"):
        actual = attrs.get(wanted)
        if actual is None:
            print(
                f"ERROR: {wanted} not found in {path}. "
                f"Global attributes: {', '.join(ds.ncattrs())}",
                file=sys.stderr,
            )
            raise SystemExit(2)
        value = int(ds.getncattr(actual))
        if value < 1:
            raise SystemExit(f"Invalid {actual}={value} in {path}")
        values.append(value)
    for value in values:
        print(value)
PY
)
NLEV="${METGRID_LEVELS[0]:-}"
NSOIL="${METGRID_LEVELS[1]:-}"

[[ "$NLEV" =~ ^[0-9]+$ ]] || { echo "::error::Could not read NUM_METGRID_LEVELS from $first; see attribute diagnostic above"; exit 1; }
[[ "$NSOIL" =~ ^[0-9]+$ ]] || { echo "::error::Could not read NUM_METGRID_SOIL_LEVELS from $first; see attribute diagnostic above"; exit 1; }
echo "metgrid levels=$NLEV soil levels=$NSOIL (read directly from NetCDF global attributes)"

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
$MPI ./wrf.exe > wrf.out 2>&1 || true
grep -q "SUCCESS COMPLETE WRF" rsl.error.0000 || { cat wrf.out; fail rsl.error.0000 wrf; }
secs=$(( $(date +%s) - start ))
echo "WRF took $secs s for $HOURS forecast hours ($(( secs / HOURS )) s per forecast hour, including start-up)"
cp rsl.error.0000 "$OUT/wrf.log"
step summary
python3 "$HERE/summary.py" "$WORK" "$OUT"
