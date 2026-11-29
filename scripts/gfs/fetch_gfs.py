#!/usr/bin/env python3
"""Fetch GFS 0.25 deg fields for the SoCal box from NOAA's open data, using the .idx files to download only the needed GRIB2 messages
(HTTP byte ranges), decode them with eccodes, crop to the box and write a compact binary + JSON for the model.

  python3 scripts/gfs/fetch_gfs.py OUTDIR [--hours 0,3,6,...,60] [--cycle YYYYMMDDHH]

Used ONLY for the initial state (hour 0) and for lateral-boundary frames. Nothing from GFS is inserted inside the domain after hour 0.
Env: GFS_BASES = comma separated base URLs (default: NOAA AWS open-data bucket, then NOMADS).
"""
import os, re, sys, json, time, argparse, datetime, urllib.request, urllib.error
import numpy as np
import eccodes as ec

BASES = os.environ.get('GFS_BASES', 'https://noaa-gfs-bdp-pds.s3.amazonaws.com,https://nomads.ncep.noaa.gov/pub/data/nccf/com/gfs/prod').split(',')
PLEVS = [1000, 975, 950, 925, 900, 850, 800, 750, 700, 650, 600, 550, 500, 450, 400, 350, 300, 250, 200, 150, 100, 70, 50]
BOX = dict(S=31.0, N=36.5, W=-122.0, E=-113.5)          # model box (32.25..35.25, -121..-114.5) plus ~1 deg margin for interpolation
# (idx variable, idx level) -> name used in the output.  3-D fields are named  t@500  etc.
SFC = {('PRES', 'surface'): 'sp', ('HGT', 'surface'): 'orog', ('TMP', '2 m above ground'): 't2m', ('RH', '2 m above ground'): 'rh2m',
       ('UGRD', '10 m above ground'): 'u10', ('VGRD', '10 m above ground'): 'v10', ('LAND', 'surface'): 'land', ('TMP', 'surface'): 'skt'}
V3 = {'TMP': 't', 'RH': 'rh', 'UGRD': 'u', 'VGRD': 'v', 'HGT': 'gh'}

def url_of(base, ymd, hh, fh): return f'{base}/gfs.{ymd}/{hh}/atmos/gfs.t{hh}z.pgrb2.0p25.f{fh:03d}'

def http(url, rng=None, retries=4):
    for a in range(retries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'socal-wx/1.0', **({'Range': f'bytes={rng[0]}-{rng[1] if rng[1] is not None else ""}'} if rng else {})})
            with urllib.request.urlopen(req, timeout=120) as r: return r.read()
        except urllib.error.HTTPError as e:
            if e.code in (403, 404): raise
            err = e
        except Exception as e: err = e
        time.sleep(2 * (a + 1))
    raise err

def parse_idx(text):
    """idx line:  msgnum:startbyte:d=YYYYMMDDHH:VAR:level:forecast:   -> list of (start, var, level)"""
    rows = []
    for ln in text.splitlines():
        p = ln.split(':')
        if len(p) >= 6 and p[1].isdigit(): rows.append((int(p[1]), p[3], p[4]))
    return rows

def select(rows):
    """pick wanted messages; returns merged byte ranges [(start, end|None)] in file order and the count of selected messages"""
    want = []
    for k, (start, var, lev) in enumerate(rows):
        m = re.fullmatch(r'(\d+) mb', lev)
        ok = (var in V3 and m and int(m.group(1)) in PLEVS) or (var, lev) in SFC
        if ok: want.append((start, rows[k + 1][0] - 1 if k + 1 < len(rows) else None))
    merged = []
    for s, e in want:
        if merged and merged[-1][1] is not None and merged[-1][1] + 1 == s: merged[-1] = (merged[-1][0], e)
        else: merged.append((s, e))
    return merged, len(want)

def find_cycle(forced, last_hour):
    now = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None).replace(minute=0, second=0, microsecond=0); now -= datetime.timedelta(hours=now.hour % 6)   # latest 6-hourly cycle
    cands = [datetime.datetime.strptime(forced, '%Y%m%d%H')] if forced else [now - datetime.timedelta(hours=6 * i) for i in range(6)]
    for c in cands:
        ymd, hh = c.strftime('%Y%m%d'), c.strftime('%H')
        for b in BASES:
            try: http(url_of(b, ymd, hh, last_hour) + '.idx'); http(url_of(b, ymd, hh, 0) + '.idx'); return c, b
            except Exception: continue
    raise SystemExit('no complete GFS cycle found (tried the last 36 h)')

def decode(blob, out, state):
    """decode a concatenation of GRIB2 messages; fill out[name] = (nlat, nlon) float32 cropped to the box, south->north, west->east"""
    import tempfile
    with tempfile.NamedTemporaryFile(suffix='.grb2') as tf:
        tf.write(blob); tf.flush()
        with open(tf.name, 'rb') as f:
            while True:
                h = ec.codes_grib_new_from_file(f)
                if h is None: break
                try:
                    sn, tol, lev = ec.codes_get(h, 'shortName'), ec.codes_get(h, 'typeOfLevel'), ec.codes_get(h, 'level')
                    if tol == 'isobaricInhPa': name = {'t': 't', 'r': 'rh', 'u': 'u', 'v': 'v', 'gh': 'gh'}.get(sn); name = f'{name}@{lev}' if name else None
                    else: name = {('sp', 'surface'): 'sp', ('orog', 'surface'): 'orog', ('gh', 'surface'): 'orog', ('2t', 'heightAboveGround'): 't2m', ('t', 'heightAboveGround'): 't2m',
                                  ('2r', 'heightAboveGround'): 'rh2m', ('r', 'heightAboveGround'): 'rh2m', ('10u', 'heightAboveGround'): 'u10', ('u', 'heightAboveGround'): 'u10',
                                  ('10v', 'heightAboveGround'): 'v10', ('v', 'heightAboveGround'): 'v10', ('lsm', 'surface'): 'land', ('t', 'surface'): 'skt', ('skt', 'surface'): 'skt'}.get((sn, tol))
                    if name is None or (tol == 'isobaricInhPa' and lev not in PLEVS): continue
                    if 'lat' not in state:
                        ni, nj = ec.codes_get(h, 'Ni'), ec.codes_get(h, 'Nj')
                        la = ec.codes_get_array(h, 'latitudes').reshape(nj, ni)[:, 0]; lo = ec.codes_get_array(h, 'longitudes').reshape(nj, ni)[0, :]
                        lo = np.where(lo > 180, lo - 360, lo)
                        ja = np.where((la >= BOX['S']) & (la <= BOX['N']))[0]; ia = np.where((lo >= BOX['W']) & (lo <= BOX['E']))[0]
                        jo, io = ja[np.argsort(la[ja])], ia[np.argsort(lo[ia])]
                        state.update(lat=la[jo], lon=lo[io], jo=jo, io=io, ni=ni, nj=nj)
                    v = ec.codes_get_values(h).reshape(state['nj'], state['ni'])
                    out[name] = v[np.ix_(state['jo'], state['io'])].astype(np.float32)
                finally: ec.codes_release(h)

def main():
    ap = argparse.ArgumentParser(); ap.add_argument('out'); ap.add_argument('--hours', default=','.join(str(h) for h in range(0, 61, 3))); ap.add_argument('--cycle', default='')
    a = ap.parse_args(); hours = [int(x) for x in a.hours.split(',')]; os.makedirs(a.out, exist_ok=True)
    cyc, base = find_cycle(a.cycle, hours[-1]); ymd, hh = cyc.strftime('%Y%m%d'), cyc.strftime('%H'); print(f'GFS cycle {ymd} {hh}Z from {base}')
    state, frames, names = {}, [], None
    for fh in hours:
        u = url_of(base, ymd, hh, fh); rows = parse_idx(http(u + '.idx').decode()); ranges, n = select(rows)
        if n == 0: raise SystemExit(f'f{fh:03d}: idx lists none of the wanted fields (format change?)')
        blob = b''.join(http(u, r) for r in ranges); fr = {}; decode(blob, fr, state)
        missing = [k for k in ([f'{v}@{p}' for v in V3.values() for p in PLEVS] + list(SFC.values())) if k not in fr]
        if missing: raise SystemExit(f'f{fh:03d}: missing fields after decode: {missing[:8]}{"..." if len(missing) > 8 else ""}')
        if names is None: names = sorted(fr)
        with open(os.path.join(a.out, f'f{fh:03d}.bin'), 'wb') as f:
            for k in names: f.write(np.ascontiguousarray(fr[k], dtype='<f4').tobytes())
        frames.append({'fh': fh, 'file': f'f{fh:03d}.bin'}); print(f'f{fh:03d}: {n} messages, {len(blob) / 1e6:.1f} MB downloaded')
    json.dump({'cycle': cyc.strftime('%Y-%m-%dT%H:00:00Z'), 'ymdh': ymd + hh, 'lat': state['lat'].tolist(), 'lon': state['lon'].tolist(), 'plevs': PLEVS, 'names': names, 'frames': frames},
              open(os.path.join(a.out, 'meta.json'), 'w'))
    print('done')

if __name__ == '__main__': main()
