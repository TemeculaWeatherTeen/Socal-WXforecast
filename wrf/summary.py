#!/usr/bin/env python3
"""Summarize WRF precipitation, hydrometeors, and composite reflectivity. summary.py RUNDIR OUTDIR"""
import sys, glob, os
import numpy as np
import netCDF4
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt

run, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
diag_path = os.path.join(out, 'precip_diagnostics.txt')

def field(d, name):
    if name not in d.variables:
        return None
    return np.ma.asarray(d.variables[name][0])

def max_value(a):
    if a is None:
        return None
    a = np.ma.masked_invalid(a)
    if a.count() == 0:
        return None
    return float(a.max())

with open(diag_path, 'w') as report:
    for path in sorted(glob.glob(f'{run}/wrfout_d01_*')):
        d = netCDF4.Dataset(path)
        t = path.split('_d01_')[1]
        z3d = field(d, 'REFL_10CM')
        z = z3d.max(axis=0) if z3d is not None else None
        rainnc = field(d, 'RAINNC')
        rainc = field(d, 'RAINC')
        t2 = field(d, 'T2')
        u10, v10 = field(d, 'U10'), field(d, 'V10')
        wind = np.ma.sqrt(u10**2 + v10**2) if u10 is not None and v10 is not None else None
        lat, lon = field(d, 'XLAT'), field(d, 'XLONG')

        refl_max = max_value(z)
        rainnc_max = max_value(rainnc)
        rainc_max = max_value(rainc)
        t2c = t2 - 273.15 if t2 is not None else None
        wind_max = max_value(wind)
        line = (f'{t}: max REFL_10CM={refl_max if refl_max is not None else "MISSING"} dBZ; '
                f'max RAINNC={rainnc_max if rainnc_max is not None else "MISSING"} mm; '
                f'max RAINC={rainc_max if rainc_max is not None else "MISSING"} mm; '
                f'max T2={max_value(t2c) if t2c is not None else "MISSING"} C; '
                f'max 10m wind={wind_max if wind_max is not None else "MISSING"} m/s')
        print(line, flush=True)
        report.write(line + '\\n')

        for name in ('QRAIN', 'QSNOW', 'QGRAUP', 'QICE', 'QCLOUD'):
            a = field(d, name)
            peak = max_value(a)
            if peak is None:
                text = f'  {name}: MISSING'
            else:
                count = int(np.ma.count(a))
                above = int(np.ma.sum(a > 1.0e-6))
                text = f'  {name}: max={peak:.6g} kg/kg ({peak * 1000:.4g} g/kg), points >1e-6 kg/kg={above}/{count}'
            print(text, flush=True)
            report.write(text + '\\n')

        if t2c is not None and not np.isfinite(np.ma.filled(t2c, np.nan)).all():
            d.close()
            raise SystemExit('non-finite values in T2')
        if z is not None and lat is not None and lon is not None:
            plt.figure(figsize=(10, 6.5))
            plt.pcolormesh(lon, lat, np.ma.masked_less(z, 10), vmin=10, vmax=65, cmap='turbo', shading='auto')
            plt.colorbar(label='composite reflectivity (dBZ)')
            if field(d, 'LANDMASK') is not None:
                plt.contour(lon, lat, field(d, 'LANDMASK'), [0.5], colors='k', linewidths=0.7)
            plt.title(f'WRF 3 km, valid {t} UTC')
            plt.savefig(f'{out}/refl_{t[:13]}.png', dpi=110)
            plt.close()
        d.close()
