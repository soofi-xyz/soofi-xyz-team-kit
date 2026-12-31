"""Record-level CID comparison of two Tarrant PI group directories: every record of the old group must be in the new one.
Usage: compare_groups.py <old group> <new group>"""
import sys, os, glob, json, zipfile, re
from multiprocessing import Pool
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import dagcid
def cids(path):
    out = []
    with zipfile.ZipFile(path) as z:
        for n in z.namelist():
            if re.fullmatch(r'property_improvement_\d+\.json', n): out.append(dagcid.cid(json.loads(z.read(n))))
    return os.path.basename(path), out
def collect(g):
    with Pool(8) as p: return dict(p.imap_unordered(cids, sorted(glob.glob(os.path.join(g, '*.zip'))), chunksize=500))
if __name__ == '__main__':
    old, new = collect(sys.argv[1]), collect(sys.argv[2])
    missing_props = [k for k in old if k not in new]
    lost = sum(len(set(v) - set(new.get(k, []))) for k, v in old.items())
    o = sum(len(v) for v in old.values()); n = sum(len(v) for v in new.values())
    print(json.dumps({'old_props': len(old), 'new_props': len(new), 'old_props_missing': len(missing_props), 'old_records': o, 'new_records': n,
                      'old_records_missing_from_new': lost, 'added': n - o}))
