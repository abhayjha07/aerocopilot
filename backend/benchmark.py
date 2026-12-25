"""Rebuild the guest lab's section benchmark from NASA TM 4074, 80 grit."""
import json
from pathlib import Path

import aerosandbox as asb
import numpy as np

ROOT = Path(__file__).resolve().parent


def evaluate():
    zone = (ROOT / 'ladson.dat').read_text().split('zone,')[1]
    alpha, cl, cd = np.loadtxt(zone.splitlines()[1:]).T
    pred = asb.Airfoil("naca0012").get_aero_from_neuralfoil(
        alpha=alpha, Re=6e6, mach=.15, xtr_upper=.05, xtr_lower=.05
    )
    table = np.column_stack([alpha, cl, cd, pred['CL'], pred['CD'],
                             2*np.pi*np.radians(alpha)])
    for name, mask in [('attached proxy', alpha <= 10), ('high angle', alpha > 10)]:
        print(name, np.abs(table[mask, 3:5] - table[mask, 1:3]).mean(axis=0))
    return table.round(7).tolist()


if __name__ == '__main__':
    path = ROOT.parent / 'frontend/public/lab/validation.json'
    path.write_text(json.dumps(evaluate(), allow_nan=False) + '\n')
