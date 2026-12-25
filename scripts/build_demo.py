"""Export only named reference sections and stock presets from a local API."""
import json
import re
from pathlib import Path
from urllib.request import urlopen, Request

root = Path(__file__).resolve().parents[1] / 'frontend'
out = root / '.demo-data'
out.mkdir(parents=True, exist_ok=True)
def read(path, data=None):
    req = Request("http://127.0.0.1:8000/api/"+path,
                  data=json.dumps(data).encode() if data else None,
                  headers={"Content-Type":"application/json"})
    with urlopen(req, timeout=90) as response:
        return json.load(response)

def save(name, obj):
    (out / (name+'.json')).write_text(json.dumps(obj,allow_nan=False,separators=(',',':')))

source=(root/'src/components/Aircraft3DStudio.tsx').read_text().split('const MISSION_PRESETS:')[1].split('};')[0]
keys=['mtow_kg','max_wingspan_cm','cruise_speed_ms','stall_speed_ms','taper_ratio','dihedral_deg','battery_cells','battery_mah','prop_efficiency']
missions=[]
for name, block in re.findall(r'  (\w+): \{([^}]+)\}',source):
    values=[float(x) for x in re.findall(r': "([\d.]+)"',block)]
    assert len(values)==len(keys)
    params=dict(zip(keys,values),mission_type=name,runway_surface='paved',altitude_m=0)
    missions.append(params)
assert len(missions)==7
missions.append(dict(missions[0],battery_mah=2200))
for i,params in enumerate(missions):
    print(i,params['mission_type'],flush=True)
    save('wing'+str(i), read('design/synthesize-3d',params))
save('missions',missions)
catalog=[]
for name in ['goe506','s3021','naca0012','naca2412','naca4412','s1223','e423','clarky']:
    detail=read('airfoils/'+name)
    print(name,flush=True)
    save(name,detail)
    catalog.append(dict(detail,point_count=len(detail['coordinates'])))
    del catalog[-1]['coordinates']
    for re_num in range(50000,1000001,10000):
        save(name+'-'+str(re_num),read('polar/'+name+'?reynolds='+str(re_num)))
save('catalog',catalog)
