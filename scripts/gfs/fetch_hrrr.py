#!/usr/bin/env python3
"""Fetch HRRR 3 km fields (wrfprs files) for the SoCal box from NOAA's open data and write the same binary + JSON layout as fetch_gfs.py,
so to_core.mjs reads either one. Only the needed GRIB2 messages are downloaded (byte ranges from the .idx files). HRRR is on a Lambert
conformal grid with grid-relative winds: fields are interpolated to a regular lat/lon grid and winds rotated to true east / north here.

  python3 scripts/gfs/fetch_hrrr.py OUTDIR [--hours 0,3,6,...,18] [--cycle YYYYMMDDHH]

HRRR runs every hour. 00/06/12/18Z reach +48 h, all other cycles +18 h. Exits non-zero if no usable cycle exists.
Env: HRRR_BASES = comma separated base URLs (default: NOAA AWS open-data bucket, then NOMADS).
"""
import os, re, json, argparse, datetime
from concurrent.futures import ThreadPoolExecutor
import numpy as np
import eccodes as ec
from fetch_gfs import http

BASES = os.environ.get('HRRR_BASES', 'https://noaa-hrrr-bdp-pds.s3.amazonaws.com,https://nomads.ncep.noaa.gov/pub/data/nccf/com/hrrr/prod').split(',')
PLEVS = [1000, 975, 950, 925, 900, 850, 800, 750, 700, 650, 600, 550, 500, 450, 400, 350, 300, 250, 200, 150, 100, 75, 50]   # HRRR has no 70 hPa
SFC = {('PRES', 'surface'): 'sp', ('HGT', 'surface'): 'orog', ('TMP', '2 m above ground'): 't2m', ('RH', '2 m above ground'): 'rh2m',
       ('UGRD', '10 m above ground'): 'u10', ('VGRD', '10 m above ground'): 'v10', ('LAND', 'surface'): 'land', ('TMP', 'surface'): 'skt'}
V3 = {'TMP': 't', 'RH': 'rh', 'UGRD': 'u', 'VGRD': 'v', 'HGT': 'gh'}
NAMES = sorted([f'{v}@{p}' for v in V3.values() for p in PLEVS] + list(SFC.values()))
# regular output grid covering the model box (32.25..35.25, -121..-114.5) with a small margin, ~3 km spacing
LAT = np.round(np.arange(31.95, 35.5501, 0.03), 4)
LON = np.round(np.arange(-121.30, -114.1999, 0.03), 4)

def url_of(base, c, fh): return f'{base}/hrrr.{c:%Y%m%d}/conus/hrrr.t{c:%H}z.wrfprsf{fh:02d}.grib2'

def select(text):
    """idx text -> {name: (start, end|None)} for the wanted messages"""
    rows = [(int(p[1]), p[3], p[4]) for p in (ln.split(':') for ln in text.splitlines()) if len(p) >= 6 and p[1].isdigit()]
    starts = sorted({r[0] for r in rows}); end = {s: (starts[i + 1] - 1 if i + 1 < len(starts) else None) for i, s in enumerate(starts)}
    out = {}
    for start, var, lev in rows:
        m = re.fullmatch(r'(\d+) mb', lev)
        name = f'{V3[var]}@{m.group(1)}' if m and var in V3 and int(m.group(1)) in PLEVS else SFC.get((var, lev))
        if name and name not in out: out[name] = (start, end[start])
    return out

class Lambert:
    """spherical tangent/secant Lambert conformal grid: lat/lon -> fractional grid indices, and the grid's rotation against true north"""
    def __init__(self, nx, ny, la1, lo1, lov, latin1, latin2, dx, dy, radius):
        self.nx, self.ny, self.dx, self.dy, self.lov, self.R = nx, ny, dx, dy, lov, radius
        p1, p2 = np.radians(latin1), np.radians(latin2); t = lambda p: np.tan(np.pi / 4 + p / 2)
        self.n = np.sin(p1) if abs(latin1 - latin2) < 1e-6 else np.log(np.cos(p1) / np.cos(p2)) / np.log(t(p2) / t(p1))
        self.F = np.cos(p1) * t(p1) ** self.n / self.n
        self.x0, self.y0 = self.xy(la1, lo1)
    def angle(self, lon): return self.n * np.radians((np.asarray(lon) - self.lov + 180) % 360 - 180)
    def xy(self, lat, lon):
        rho = self.R * self.F / np.tan(np.pi / 4 + np.radians(lat) / 2) ** self.n; th = self.angle(lon)
        return rho * np.sin(th), -rho * np.cos(th)
    def index(self, lat, lon):
        x, y = self.xy(lat, lon); return (x - self.x0) / self.dx, (y - self.y0) / self.dy

class Regrid:
    """bilinear interpolation from the Lambert grid to the (LAT, LON) grid"""
    def __init__(self, g):
        lon, lat = np.meshgrid(LON, LAT); x, y = g.index(lat, lon)
        if x.min() < 0 or y.min() < 0 or x.max() > g.nx - 1 or y.max() > g.ny - 1: raise SystemExit('output box falls outside the HRRR grid')
        i, j = np.minimum(x.astype(int), g.nx - 2), np.minimum(y.astype(int), g.ny - 2); fx, fy = x - i, y - j
        self.k, self.nx = j * g.nx + i, g.nx
        self.w = ((1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy)
        a = g.angle(lon); self.cos, self.sin = np.cos(a), np.sin(a)
    def __call__(self, v):
        k, n, w = self.k, self.nx, self.w
        return v[k] * w[0] + v[k + 1] * w[1] + v[k + n] * w[2] + v[k + n + 1] * w[3]
    def to_earth(self, u, v): return self.cos * u + self.sin * v, -self.sin * u + self.cos * v

def grid_of(h):
    if ec.codes_get(h, 'gridType') != 'lambert': raise SystemExit('unexpected HRRR grid type (not lambert)')
    if ec.codes_get(h, 'iScansNegatively') or not ec.codes_get(h, 'jScansPositively') or ec.codes_get(h, 'jPointsAreConsecutive'):
        raise SystemExit('unexpected HRRR scanning order')
    k = lambda n: ec.codes_get(h, n)
    return Lambert(k('Nx'), k('Ny'), k('latitudeOfFirstGridPointInDegrees'), k('longitudeOfFirstGridPointInDegrees'), k('LoVInDegrees'),
                   k('Latin1InDegrees'), k('Latin2InDegrees'), k('DxInMetres'), k('DyInMetres'), k('radius'))

def decode(blobs, state):
    """{name: GRIB2 message bytes} -> {name: (nlat, nlon) float32}, winds rotated to earth coordinates"""
    out, relative = {}, False
    for name, blob in blobs.items():
        h = ec.codes_new_from_message(blob)
        try:
            if 'regrid' not in state: state['regrid'] = Regrid(grid_of(h))
            if name.startswith(('u@', 'v@')) or name in ('u10', 'v10'): relative = bool(ec.codes_get(h, 'uvRelativeToGrid'))
            out[name] = state['regrid'](ec.codes_get_values(h))
        finally: ec.codes_release(h)
    if relative:
        for u, v in [('u10', 'v10')] + [(f'u@{p}', f'v@{p}') for p in PLEVS]: out[u], out[v] = state['regrid'].to_earth(out[u], out[v])
    return {k: v.astype(np.float32) for k, v in out.items()}

def find_cycle(forced, last_hour):
    now = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None, minute=0, second=0, microsecond=0)
    cands = [datetime.datetime.strptime(forced, '%Y%m%d%H')] if forced else [now - datetime.timedelta(hours=i) for i in range(30)]
    for c in cands:
        if last_hour > (48 if c.hour % 6 == 0 else 18): continue
        for b in BASES:
            try: http(url_of(b, c, last_hour) + '.idx'); http(url_of(b, c, 0) + '.idx'); return c, b
            except Exception: continue
    raise SystemExit(f'no HRRR cycle reaching +{last_hour} h found')

def main():
    ap = argparse.ArgumentParser(); ap.add_argument('out'); ap.add_argument('--hours', default=','.join(str(h) for h in range(0, 19, 3))); ap.add_argument('--cycle', default='')
    a = ap.parse_args(); hours = [int(x) for x in a.hours.split(',')]; os.makedirs(a.out, exist_ok=True)
    cyc, base = find_cycle(a.cycle, hours[-1]); print(f'HRRR cycle {cyc:%Y%m%d %H}Z from {base}', flush=True)
    state, frames = {}, []
    for fh in hours:
        u = url_of(base, cyc, fh); want = select(http(u + '.idx').decode())
        missing = [k for k in NAMES if k not in want]
        if missing: raise SystemExit(f'f{fh:02d}: idx is missing {missing[:8]}')
        with ThreadPoolExecutor(8) as pool: blobs = dict(zip(want, pool.map(lambda r: http(u, r), want.values())))
        fr = decode(blobs, state)
        with open(os.path.join(a.out, f'f{fh:03d}.bin'), 'wb') as f:
            for k in NAMES: f.write(np.ascontiguousarray(fr[k], dtype='<f4').tobytes())
        frames.append({'fh': fh, 'file': f'f{fh:03d}.bin'}); print(f'f{fh:02d}: {len(blobs)} messages, {sum(map(len, blobs.values())) / 1e6:.1f} MB downloaded', flush=True)
    json.dump({'source': 'HRRR', 'cycle': f'{cyc:%Y-%m-%dT%H}:00:00Z', 'ymdh': f'{cyc:%Y%m%d%H}', 'lat': LAT.tolist(), 'lon': LON.tolist(), 'plevs': PLEVS, 'names': NAMES, 'frames': frames},
              open(os.path.join(a.out, 'meta.json'), 'w'))
    print('done')

if __name__ == '__main__': main()
