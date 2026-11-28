import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from persist import publications, q, gremlin
FIPS = {'maricopa':'04013','duval':'12031','hillsborough':'12057','mecklenburg':'37119','bexar':'48029','collin':'48085','dallas':'48113','denton':'48121','harris':'48201','tarrant':'48439'}
pick = json.load(open('pick.json'))  # {county: instrument}, one linked record per county
res = {}
for c, i in pick.items():
    r = json.load(open(f'out/{c}/{i}.json')); pid = r['link']['parcel_id']
    hit = None
    for cid in publications(FIPS[c]):
        rs = gremlin("g.V().has('property','parcel_identifier',%s).where(__.in('county_publication_has_property').has('archive_cid',%s)).project('id','loans').by(id()).by(out('property_has_loan').values('request_identifier').fold())" % (q(pid), q(cid)))
        if rs: hit = dict(rs[0], cid=cid); break
    res[c] = {'instrument': i, 'parcel_id': pid, 'property': hit}
    print(c, i, pid, json.dumps(hit))
json.dump(res, open('resolved.json', 'w'), indent=1)
