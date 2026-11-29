#!/usr/bin/env python3
"""Write a small fake NOAA-style GFS tree (GRIB2 + .idx, 0.5 deg global) so the fetch/decode/interpolation chain can be tested offline."""
import sys, os, numpy as np, eccodes as ec
root, ymd, hh = sys.argv[1], sys.argv[2], sys.argv[3]
hours = [int(x) for x in sys.argv[4].split(',')]
PL = [1000,975,950,925,900,850,800,750,700,650,600,550,500,450,400,350,300,250,200,150,100,70,50,40,30,20,10]
NX, NY = 720, 361
lat = np.linspace(90, -90, NY)[:, None] * np.ones((1, NX)); lon = np.ones((NY, 1)) * (np.arange(NX) * 0.5)[None, :]
def tstd(p): return np.maximum(216.65, 288.15 * (p / 1013.25) ** 0.19026)
def zstd(p): return 44330.77 * (1 - (p / 1013.25) ** 0.190263)
def esat(T): return 611.2 * np.exp(17.67 * (T - 273.15) / (T - 29.65))
orog = 50 + 1800 * np.exp(-(((lon - 242.8) / 0.5) ** 2))            # a ridge near -117.2
ps = 101325 * (1 - 0.0065 * orog / 288.15) ** 5.2559
def msg(f, short, tol, level, vals, fh, name, levstr, off, n):
    h = ec.codes_grib_new_from_samples('regular_ll_pl_grib2')
    for k, v in [('Ni', NX), ('Nj', NY), ('latitudeOfFirstGridPointInDegrees', 90), ('latitudeOfLastGridPointInDegrees', -90), ('longitudeOfFirstGridPointInDegrees', 0),
                 ('longitudeOfLastGridPointInDegrees', 359.5), ('iDirectionIncrementInDegrees', 0.5), ('jDirectionIncrementInDegrees', 0.5), ('dataDate', int(ymd)), ('dataTime', int(hh) * 100),
                 ('stepType', 'instant'), ('step', fh)]: ec.codes_set(h, k, v)
    ec.codes_set(h, 'shortName', short); ec.codes_set(h, 'typeOfLevel', tol)
    if level is not None: ec.codes_set(h, 'level', level)
    ec.codes_set(h, 'bitsPerValue', 24); ec.codes_set_values(h, vals.astype(np.float64).ravel())
    size = ec.codes_get_message_size(h); ec.codes_write(h, f); ec.codes_release(h)
    return size
for fh in hours:
    d = os.path.join(root, f'gfs.{ymd}', hh, 'atmos'); os.makedirs(d, exist_ok=True)
    base = os.path.join(d, f'gfs.t{hh}z.pgrb2.0p25.f{fh:03d}'); idx = []; off = 0; n = 0
    u0 = 12 + 0.4 * fh                                                # wind slowly strengthens with forecast hour
    with open(base, 'wb') as f:
        def add(short, tol, level, vals, vname, levstr):
            global off, n
            n += 1; size = msg(f, short, tol, level, vals, fh, vname, levstr, off, n)
            idx.append(f'{n}:{off}:d={ymd}{hh}:{vname}:{levstr}:{"anl" if fh == 0 else f"{fh} hour fcst"}:'); off += size
        for p in PL:
            T = tstd(p) * np.ones_like(lat); rh = np.where(p > 600, 92.0, 40.0) * np.ones_like(lat)
            add('t', 'isobaricInhPa', p, T, 'TMP', f'{p} mb'); add('r', 'isobaricInhPa', p, rh, 'RH', f'{p} mb')
            add('u', 'isobaricInhPa', p, (u0 + 10 * (1 - p / 1000)) * np.ones_like(lat), 'UGRD', f'{p} mb'); add('v', 'isobaricInhPa', p, np.zeros_like(lat) + 2.0, 'VGRD', f'{p} mb')
            add('gh', 'isobaricInhPa', p, zstd(p) * np.ones_like(lat), 'HGT', f'{p} mb')
        add('sp', 'surface', 0, ps, 'PRES', 'surface'); add('orog', 'surface', 0, orog, 'HGT', 'surface')
        t2 = tstd(ps / 100) - 0.5; add('2t', 'heightAboveGround', 2, t2, 'TMP', '2 m above ground'); add('2r', 'heightAboveGround', 2, 92 * np.ones_like(lat), 'RH', '2 m above ground')
        add('10u', 'heightAboveGround', 10, 0.6 * u0 * np.ones_like(lat), 'UGRD', '10 m above ground'); add('10v', 'heightAboveGround', 10, np.zeros_like(lat) + 1.0, 'VGRD', '10 m above ground')
        add('lsm', 'surface', 0, (lon > 240.9).astype(float), 'LAND', 'surface'); add('skt', 'surface', 0, t2 + 1, 'TMP', 'surface')
    open(base + '.idx', 'w').write('\n'.join(idx) + '\n'); print('wrote', base, n, 'messages')
