#!/usr/bin/env python3
"""Picks the newest HRRR cycle reaching +HOURS, downloads its hourly pressure-level files and fills the two namelists.
  prepare.py HOURS DIST_WORKDIR GEOG_DIR"""
import sys, os, re, shutil, datetime, urllib.request

BASE = 'https://noaa-hrrr-bdp-pds.s3.amazonaws.com'
hours, work, geog = int(sys.argv[1]), sys.argv[2], sys.argv[3]
here = os.path.dirname(os.path.abspath(__file__))
url = lambda c, f: f'{BASE}/hrrr.{c:%Y%m%d}/conus/hrrr.t{c:%H}z.wrfprsf{f:02d}.grib2'

def exists(u):
    try: urllib.request.urlopen(urllib.request.Request(u, method='HEAD'), timeout=60); return True
    except Exception: return False

now = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None, minute=0, second=0, microsecond=0)
for i in range(30):
    c = now - datetime.timedelta(hours=i)
    if hours <= (48 if c.hour % 6 == 0 else 18) and exists(url(c, hours) + '.idx'): break
else: raise SystemExit('no usable HRRR cycle found')
print(f'HRRR cycle {c:%Y-%m-%d %H}Z', flush=True)
os.makedirs(f'{work}/hrrr', exist_ok=True)
for f in range(hours + 1):
    with urllib.request.urlopen(url(c, f), timeout=600) as r, open(f'{work}/hrrr/f{f:02d}.grib2', 'wb') as o: shutil.copyfileobj(r, o, 1 << 20)
    print(f'f{f:02d}: {os.path.getsize(f"{work}/hrrr/f{f:02d}.grib2") / 1e6:.0f} MB', flush=True)
end = c + datetime.timedelta(hours=hours)
vals = dict(START=f'{c:%Y-%m-%d_%H}:00:00', END=f'{end:%Y-%m-%d_%H}:00:00', GEOG=geog, HOURS=hours, SY=c.year, SM=c.month, SD=c.day, SH=c.hour,
            EY=end.year, EM=end.month, ED=end.day, EH=end.hour)
for name in ('namelist.wps', 'namelist.input'):
    s = open(f'{here}/{name}').read()
    for k, v in vals.items(): s = s.replace(f'@{k}@', str(v))
    open(f'{work}/{name}', 'w').write(s)
