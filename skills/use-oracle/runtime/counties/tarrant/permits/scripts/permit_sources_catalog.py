"""Tarrant TX rows for meet-backfill-progress-report data/permit-sources.csv and per-source progress.json files.

Usage: python3 permit_sources_catalog.py <csv_out> <data_dir> [extra_rows.json]
Counts come from out/summary.jsonl (harvested, linked) and source-key-counts.json (published, by report key).
"""
import csv, json, os, sys
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FIPS, VERIFIED = '48439', '2026-12-01'
FIELDS = 'fips,source_key,source_name,source_type,description,portal_url,key_prefixes,access_status,blocker_reason,verified_at,harvest_mode,date_basis,target_from_date,target_to_date,notes'.split(',')
summ = {json.loads(l)['j']: json.loads(l) for l in open(f'{HERE}/out/summary.jsonl')}
pub = json.load(open(f'{HERE}/source-key-counts.json'))
MYGOV = ['mansfield', 'haltom_city', 'crowley', 'watauga', 'kennedale', 'westlake', 'pantego', 'blue_mound']
NOW = '2026-12-01T00:00:00Z'

def row(key, name, stype, desc, url, prefixes, access, blocker, mode, basis, t_from, t_to='', notes=''):
    return dict(zip(FIELDS, [FIPS, key, name, stype, desc, url, prefixes, access, blocker, VERIFIED, mode, basis, t_from, t_to, notes]))

def energov(j, key, city, url, host, t_from, notes=''):
    s = summ[j]
    return row(key, f'City of {city} EnerGov', 'city_portal', f'City of {city} Tyler EnerGov self-service permit search API', url, host,
               'active', '', 'bulk', 'application', t_from, '',
               notes or f'Harvested {s["harvested"]} permits 2026-11. {s["matched"]} linked to {s["parcels_with_permit"]} Tarrant parcels in Atlas PR 213')

rows, progress = [], {}
rows.append(row('tarrant-fort-worth-arcgis', 'City of Fort Worth open data permits', 'open_data',
    'City of Fort Worth ArcGIS Online CFW_Open_Data_Development_Permits_View layer',
    'https://services5.arcgis.com/3ddLCBXe1bRt7mzj/arcgis/rest/services/CFW_Open_Data_Development_Permits_View/FeatureServer/0',
    'services5.arcgis.com/3ddlcbxe1brt7mzj', 'active', '', 'bulk', 'application', '2001-06-01', '',
    'Published before 2026-11 and carried forward in Atlas PR 213. Issue completion and close dates are empty on every published row'))
rows.append(row('tarrant-arlington-arcgis', 'City of Arlington open data permits', 'open_data',
    'City of Arlington ArcGIS OD_Property MapServer layer 1 (issued permits)',
    'https://gis2.arlingtontx.gov/agsext2/rest/services/OpenData/OD_Property/MapServer/1', 'gis2.arlingtontx.gov',
    'active', '', 'bulk', 'issue', '2023-11-01', '',
    'Published before 2026-11 and carried forward in Atlas PR 213. Layer starts 2023-11. A full-history source is still to be found'))
rows.append(energov('grand_prairie', 'tarrant-grand-prairie-energov', 'Grand Prairie', 'https://egov.gptx.org/EnerGov_Prod/SelfService', 'egov.gptx.org', '1996-01-01',
    f'Harvested {summ["grand_prairie"]["harvested"]} permits 2026-11 split by street and address past the 10000-hit window. {summ["grand_prairie"]["matched"]} linked to Tarrant parcels in Atlas PR 213. Most of the rest are on Dallas and Ellis County parcels'))
rows.append(energov('hurst', 'tarrant-hurst-energov', 'Hurst', 'https://css.hursttx.gov/EnerGov_Prod/SelfService', 'css.hursttx.gov', '1991-01-01'))
rows.append(energov('keller', 'tarrant-keller-energov', 'Keller', 'https://cityofkellertx-energovweb.tylerhost.net/apps/selfservice', 'cityofkellertx-energovweb.tylerhost.net', '2024-05-01',
    f'Harvested {summ["keller"]["harvested"]} permits 2026-11 in Atlas PR 213. Covers the 2024-06 cutover onward. Older records are on tarrant-keller-etrakit'))
rows.append(row('tarrant-keller-etrakit', 'City of Keller eTRAKiT (legacy)', 'city_portal', 'City of Keller CentralSquare eTRAKiT permit search holding records before the 2024-06 EnerGov cutover',
    'https://trakitweb.cityofkeller.com/', 'trakitweb.cityofkeller.com', 'unavailable', 'Connection timed out from a residential egress 2026-11. Re-probe from an approved alternate egress',
    'unknown', 'any', '', '', ''))
rows.append(energov('colleyville', 'tarrant-colleyville-energov', 'Colleyville', 'https://selfservice.colleyville.com/energov_prod/selfservice', 'selfservice.colleyville.com', '2020-03-01',
    f'Harvested {summ["colleyville"]["harvested"]} permits 2026-11 in Atlas PR 213. Nothing online before 2020'))
rows.append(energov('trophy_club', 'tarrant-trophy-club-energov', 'Trophy Club', 'https://energovweb.trophyclub.org/EnerGovProd/SelfService', 'energovweb.trophyclub.org', '2009-10-01',
    f'Harvested {summ["trophy_club"]["harvested"]} permits 2026-11. Only {summ["trophy_club"]["matched"]} are on Tarrant parcels because most of the town is in Denton County'))
cities = ', '.join(f'{j.replace("_", " ").title()} ({summ[j]["harvested"]})' for j in MYGOV)
rows.append(row('tarrant-mygov-cities', 'MyGov (8 Tarrant cities)', 'city_portal',
    f'MyGov public permit lookup by location for {cities}', 'https://public.mygov.us/', 'public.mygov.us', 'active', '', 'per_parcel', 'application', '2013-03-01', '',
    'One key for all eight cities because the tenant is not in the request URL (getLocationModuleProjects by location_id). Tenants mansfield_tx haltom_tx crowley_tx watauga_tx kennedale_tx westlake_tx pantego_tx blue_mound_tx. Harvested 2026-11 by situs address and published in Atlas PR 213'))

def blocked(key, name, stype, desc, url, host, access, blocker, notes=''):
    rows.append(row(key, name, stype, desc, url, host, access, blocker, 'unknown', 'any', '', '', notes))
blocked('tarrant-north-richland-hills-selfservice', 'City of North Richland Hills self-service portal', 'city_portal', 'City of North Richland Hills permit self-service portal (likely EnerGov)',
    'https://selfservice.nrhtx.com/', 'selfservice.nrhtx.com', 'unavailable', 'TCP 443 refused from a residential egress and nrhtx.com answers a Cloudflare 403', 'Unblock: re-probe from an approved alternate egress or open-records request')
rows.append(energov('southlake', 'tarrant-southlake-energov', 'Southlake', 'https://energov.cityofsouthlake.com/EnerGov_Prod/SelfService', 'energov.cityofsouthlake.com', '1993-10-01',
    f'Times out from a residential egress. Harvested 2026-12-01 from the shared Mac Studio: {summ["southlake"]["harvested"]} permits split by street and address past the 10000-hit window. {summ["southlake"]["matched"]} linked to {summ["southlake"]["parcels_with_permit"]} Tarrant parcels'))
blocked('tarrant-grapevine-opengov', 'City of Grapevine OpenGov', 'city_portal', 'City of Grapevine OpenGov permitting portal',
    'https://grapevinetx.portal.opengov.com/', 'grapevinetx.portal.opengov.com', 'blocked_login', 'Records-search API answers 403 to an anonymous client', 'Unblock: records export from the city or confirm public search with OpenGov')
blocked('tarrant-bedford-opengov', 'City of Bedford OpenGov', 'city_portal', 'City of Bedford OpenGov permitting portal',
    'https://bedfordtx.portal.opengov.com/', 'bedfordtx.portal.opengov.com', 'blocked_login', 'Records-search API answers 403 to an anonymous client and Cloudflare rate limits', 'Unblock: records export from the city or confirm public search with OpenGov')
blocked('tarrant-euless-permit-portal', 'City of Euless permit portal', 'city_portal', 'City of Euless Cityworks PLL permit portal (newedgeservices)',
    'https://euless.newedgeservices.com/PermitPortal', 'euless.newedgeservices.com', 'blocked_captcha', 'Guest login behind reCAPTCHA. Monthly issued-permit lists on the city site are behind Cloudflare', 'Unblock: Internet Archive copies of the monthly issued-permit lists or open-records request')
blocked('tarrant-benbrook-communitycore', 'City of Benbrook CommunityCore', 'city_portal', 'City of Benbrook CommunityCore permit portal',
    '', '', 'blocked_login', 'Login required for permit search', 'Unblock: open-records request')
blocked('tarrant-burleson-etrakit', 'City of Burleson eTRAKiT', 'city_portal', 'City of Burleson CentralSquare eTRAKiT permit search',
    'https://etrakit.burlesontx.com/', 'etrakit.burlesontx.com', 'blocked_login', 'Permit search redirects to a public or contractor login (seen 2026-12-01 from an alternate egress). Monthly PDFs list new residential and commercial permits only', 'Unblock: open-records request or the monthly new-permit PDFs')
for j, city in (('azle', 'Azle'), ('haslet', 'Haslet'), ('everman', 'Everman')):
    blocked(f'tarrant-{j}-iworq', f'City of {city} iWorQ', 'city_portal', f'City of {city} iWorQ public permit search', '', '', 'blocked_captcha',
            'reCAPTCHA on public search (never bypassed)', 'Unblock: open-records request')
rows.append(row('tarrant-flower-mound-etrakit', 'Town of Flower Mound eTRAKiT', 'city_portal', 'Town of Flower Mound CentralSquare eTRAKiT public permit search (782 Tarrant parcels)',
    'https://flmd.csqrcloud.com/community-etrakit', 'flmd.csqrcloud.com', 'active', '', 'unknown', 'any', '', '', 'Collector not built: public search needs an ASP.NET postback collector. Mostly a Denton County town'))
rows.append(row('tarrant-lakeside-reports', 'Town of Lakeside monthly permit reports', 'file_archive', 'Town of Lakeside monthly building permit report PDFs',
    '', '', 'active', '', 'file_archive', 'issue', '2025-08-01', '', 'Parser not built. Reports start 2025-08'))
rows.append(row('tarrant-county-unincorporated', 'Tarrant County (unincorporated)', 'county_portal', 'Tarrant County issues no building permits for homes outside city limits',
    '', '', 'unavailable', 'No county building permit source. The county layer holds only right-of-way utility permits from 2000-12 to 2019-01', 'unknown', 'none', '', '', '28220 TAD parcels with situs TARRANT COUNTY'))
for j, city, why in (('saginaw', 'Saginaw', 'Permits are handled by email and PDF forms only'),
                     ('white-settlement', 'White Settlement', 'Permits are handled by email and PDF forms. The MyGov tenant holds no permits'),
                     ('forest-hill', 'Forest Hill', 'Permits are kept on paper and PDF')):
    rows.append(row(f'tarrant-{j}-records-request', f'City of {city} records request', 'records_request', f'City of {city} building permits held by the city (no public search)',
                    '', '', 'custodian_only', why, 'unknown', 'any', '', '', 'Unblock: open-records request'))

extra = json.load(open(sys.argv[3])) if len(sys.argv) > 3 else []
for e in extra:
    rows.append({k: str(e.get(k, '') or '') for k in FIELDS} | {'fips': FIPS})

# progress.json: harvested sources carry their 2026-11 counts, blocked sources are marked blocked.
def prog(key, status, records, properties=None, lo=None, hi=None, note=''):
    p = {'source_key': key, 'state': 'TX', 'status': status, 'records': records}
    if properties is not None: p['properties'] = properties
    if lo: p['min_date'] = lo
    if hi: p['max_date'] = hi
    p['note'] = note; p['updated_at'] = NOW
    progress[key] = p
def pk(k): return pub[k]
fw = pk('services5.arcgis.com/3ddlcbxe1brt7mzj'); ar = pk('gis2.arlingtontx.gov')
prog('tarrant-fort-worth-arcgis', 'uploaded', fw['records'], fw['properties'], '2001-06-01', fw['max_date'], 'Carried forward unchanged in Atlas PR 213 (archive uploaded and published)')
prog('tarrant-arlington-arcgis', 'uploaded', ar['records'], ar['properties'], ar['min_date'], ar['max_date'], 'Carried forward unchanged in Atlas PR 213. History starts 2023-11')
for j, key in (('grand_prairie', 'tarrant-grand-prairie-energov'), ('hurst', 'tarrant-hurst-energov'), ('keller', 'tarrant-keller-energov'),
               ('colleyville', 'tarrant-colleyville-energov'), ('trophy_club', 'tarrant-trophy-club-energov')):
    s = summ[j]
    prog(key, 'uploaded', s['harvested'], s['parcels_with_permit'], s['p_min'], s['last'], f'{s["matched"]} of {s["harvested"]} linked to Tarrant parcels and published in Atlas PR 213')
s = summ['southlake']
prog('tarrant-southlake-energov', 'uploaded', s['harvested'], s['parcels_with_permit'], s['p_min'], s['last'],
     f'{s["matched"]} of {s["harvested"]} linked. Archive uploaded and pinned. Atlas PR 259 awaiting review')
mg = [summ[j] for j in MYGOV]
prog('tarrant-mygov-cities', 'uploaded', sum(s['harvested'] for s in mg), sum(s['parcels_with_permit'] for s in mg), min(s['p_min'] for s in mg), max(s['last'] for s in mg),
     f'{sum(s["matched"] for s in mg)} of {sum(s["harvested"] for s in mg)} linked across 8 cities and published in Atlas PR 213')
for r in rows:
    if r['access_status'] != 'active' and r['source_key'] not in progress:
        prog(r['source_key'], 'blocked', 0, None, None, None, r['blocker_reason'][:160])

with open(sys.argv[1], 'w', newline='') as f:
    w = csv.DictWriter(f, FIELDS, lineterminator='\n'); w.writerows(rows)
base = os.path.join(sys.argv[2], 'artifacts', 'permits', 'tarrant', 'sources')
for key, p in progress.items():
    os.makedirs(os.path.join(base, key), exist_ok=True)
    json.dump(p, open(os.path.join(base, key, 'progress.json'), 'w'), indent=2)
print(len(rows), 'rows', len(progress), 'progress files')
for r in rows:
    if r['source_key'] not in progress: print('no progress (nothing mined, not blocked):', r['source_key'])
