#!/usr/bin/env python3
"""Prints basic ranges for each WRF output hour and draws composite reflectivity maps.  summary.py RUNDIR OUTDIR"""
import sys, glob
import numpy as np
import netCDF4
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt

run, out = sys.argv[1], sys.argv[2]
for path in sorted(glob.glob(f'{run}/wrfout_d01_*')):
    d = netCDF4.Dataset(path); t = path.split('_d01_')[1]
    v = lambda n: np.asarray(d[n][0])
    z = v('REFL_10CM').max(axis=0); rain = v('RAINNC'); t2 = v('T2') - 273.15; wind = np.hypot(v('U10'), v('V10')); lat, lon = v('XLAT'), v('XLONG')
    print(f'{t}: max dBZ {z.max():.0f}, area >=20 dBZ {100 * (z >= 20).mean():.1f}%, max rain total {rain.max():.1f} mm, T2 {t2.min():.0f}..{t2.max():.0f} C, max 10 m wind {wind.max():.0f} m/s')
    if not np.isfinite(t2).all(): raise SystemExit('non-finite values in output')
    plt.figure(figsize=(10, 6.5))
    plt.pcolormesh(lon, lat, np.ma.masked_less(z, 10), vmin=10, vmax=65, cmap='turbo', shading='auto'); plt.colorbar(label='composite reflectivity (dBZ)')
    plt.contour(lon, lat, v('LANDMASK'), [0.5], colors='k', linewidths=0.7); plt.title(f'WRF 3 km, valid {t} UTC')
    plt.savefig(f'{out}/refl_{t[:13]}.png', dpi=110); plt.close()
