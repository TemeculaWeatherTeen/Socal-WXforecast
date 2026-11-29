#!/usr/bin/env bash
# Compiles WRF (em_real, MPI) and WPS with gfortran and collects what a run needs into $1.
set -euo pipefail
DIST=$(realpath -m "$1"); WORK=$HOME/wrfbuild; mkdir -p "$WORK" "$DIST"; cd "$WORK"
export NETCDF=$WORK/netcdf NETCDF_classic=1 WRFIO_NCD_LARGE_FILE_SUPPORT=1 WRF_DIR=$WORK/WRF
mkdir -p "$NETCDF"/{include,lib,bin}
ln -sf /usr/include/netcdf* /usr/include/*.mod /usr/include/*.inc "$NETCDF/include/"
ln -sf /usr/lib/x86_64-linux-gnu/libnetcdf* "$NETCDF/lib/"
ln -sf /usr/bin/nc-config /usr/bin/nf-config "$NETCDF/bin/"

git clone --depth 1 --branch v4.7.1 --recurse-submodules --shallow-submodules https://github.com/wrf-model/WRF.git
git clone --depth 1 --branch v4.6.0 https://github.com/wrf-model/WPS.git

cd "$WRF_DIR"
printf '34\n1\n' | ./configure            # 34 = GNU dmpar, 1 = basic nesting
./compile -j 4 em_real > compile.log 2>&1 || true
if [ ! -x main/wrf.exe ] || [ ! -x main/real.exe ]; then grep -nE "Error|error:" compile.log | head -40; tail -n 60 compile.log; exit 1; fi

cd "$WORK/WPS"
echo 1 | ./configure --build-grib2-libs   # 1 = gfortran serial
./compile > compile.log 2>&1 || true
for e in geogrid ungrib metgrid; do
  if [ ! -e "$e.exe" ]; then echo "$e.exe was not built"; grep -nE "Error|error:|undefined" compile.log | head -40; tail -n 60 compile.log; exit 1; fi
done

cp -rL "$WRF_DIR/run" "$DIST/run"          # executables and lookup tables (dereferences the symlinks)
mkdir -p "$DIST/wps/geogrid" "$DIST/wps/metgrid"
cp -L geogrid.exe ungrib.exe metgrid.exe link_grib.csh "$DIST/wps/"
cp -L geogrid/GEOGRID.TBL "$DIST/wps/geogrid/"
cp -L metgrid/METGRID.TBL "$DIST/wps/metgrid/"
du -sh "$DIST"
