"""Mortgage -> parcel linker for the e2e sample. Evidence sources, strongest first:
  pid   parcel/tax id printed on the document, normalized to the Persist parcel_identifier (direct, or via the roll's alt id)
  addr  property address printed on the document == roll situs (house number + street name) held by exactly one parcel
  deed_adjacent+owner  a deed recorded 1-3 instruments before the mortgage names a parcel whose roll owner matches a borrower surname
                       (Maricopa, Collin)
Not implemented yet: legal-description matching, Collin address matching, any Denton matching (its roll has no situs address).
Owner name in the roll vs borrower surnames is recorded as confirmation only (2026 purchases often post-date the roll)."""
import csv, glob, gzip, io, json, os, re, struct, subprocess, sys, zipfile
R = os.environ.get('ROLL_ROOT') or sys.exit('set ROLL_ROOT to the folder that holds the county roll downloads (see README)')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out')
SUF = {'STREET':'ST','ST':'ST','DRIVE':'DR','DR':'DR','ROAD':'RD','RD':'RD','AVENUE':'AVE','AVE':'AVE','AV':'AVE','LANE':'LN','LN':'LN',
       'CIRCLE':'CIR','CIR':'CIR','COURT':'CT','CT':'CT','BOULEVARD':'BLVD','BLVD':'BLVD','PLACE':'PL','PL':'PL','WAY':'WAY','TRAIL':'TRL','TRL':'TRL',
       'PARKWAY':'PKWY','PKWY':'PKWY','TERRACE':'TER','TER':'TER','LOOP':'LOOP','COVE':'CV','CV':'CV'}
DIRS = {'N','S','E','W','NORTH','SOUTH','EAST','WEST','NE','NW','SE','SW'}
def street_key(line):
    """'5008 Meadow Vista Ln., Fort Worth' -> ('5008', 'MEADOW VISTA')"""
    s = re.sub(r'[^A-Z0-9 ]', ' ', (line or '').upper().split(',')[0]).split()
    if not s or not s[0].isdigit(): return None
    num, rest = s[0], [w for w in s[1:] if w not in DIRS]
    while rest and rest[-1] in SUF: rest = rest[:-1]
    return (num, ' '.join(rest)) if rest else None
def zip5(line):
    m = re.findall(r'\b(\d{5})(?:-\d{4})?\b', line or ''); return m[-1] if m else None

def norm_pid(county, pid):
    if not pid: return []
    out = []
    for p in re.split(r'[/;]|Folio:?', pid):
        p = p.strip(); d = re.sub(r'\D', '', p)
        if not p: continue
        if county == 'duval' and len(d) == 10: out.append(d + 'R')
        elif county == 'hillsborough':
            m = re.match(r'([A-Z])-(\d\d)-(\d\d)-(\d\d)-(\w{3})-(\d{6})-(\d{5})\.(\d)', p)
            if m: L, sec, twp, rng, sub, blk, lot, d1 = m.groups(); out.append(f'{rng}{twp}{sec}{sub}{blk}{lot}{d1}{L}')
        elif county in ('mecklenburg', 'tarrant') and d: out.append(d.zfill(8))
        elif county == 'harris' and len(d) == 13: out.append(d)
        elif county == 'dallas' and len(re.sub(r'\W', '', p)) == 17: out.append(re.sub(r'\W', '', p).upper())
        elif county in ('bexar', 'collin'): out.append('ALT:' + re.sub(r'\W', '', p).upper())
        elif county == 'maricopa' and re.fullmatch(r'\d{3}-?\d{2}-?\d{3}[A-Z]?', p.replace(' ', '')): out.append(re.sub(r'\W', '', p).upper())
    return out

def roll(county, keys, alts):
    """Stream the county roll once; return {('addr',key)->[pids]}, {('alt',id)->[pids]}, owners {pid: owner}."""
    hits, owners = {}, {}
    def add(kind, k, pid, owner):
        hits.setdefault((kind, k), []).append(pid); owners[pid] = owner
    def chk_addr(pid, line, owner, zp=None):
        k = street_key(line)
        if k and k in keys: add('addr', k, pid, owner)
    if county in ('duval', 'hillsborough'):
        for r in csv.DictReader(gzip.open(f'{R}/{county}-fl-mortgage/work/parcels.tsv.gz', 'rt'), delimiter='\t'):
            chk_addr(r['PARCEL_ID'], r['PHY_ADDR1'], r['OWN_NAME'])
    elif county == 'tarrant':
        for l in gzip.open(f'{R}/tarrant-tx/source/full/rows.ndjson.gz', 'rt'):
            for r in json.loads(l)['appraisal']['rows']:
                chk_addr(r['Account_Num'].zfill(8), r['Situs_Address'], r['Owner_Name'])
    elif county == 'mecklenburg':
        for l in gzip.open(f'{R}/mecklenburg-nc/source/rows.ndjson.gz', 'rt'):
            a = json.loads(l)['attributes']; chk_addr(a.get('pid'), a.get('address'), a.get('ownerlastname') or a.get('owner_name') or '')
    elif county == 'harris':
        f = open(f'{R}/harris-tx/source/full/Real_acct_owner/real_acct.txt', encoding='latin-1')
        hdr = f.readline().rstrip('\n').split('\t')
        for l in f:
            r = dict(zip(hdr, l.rstrip('\n').split('\t'))); chk_addr(r['acct'].strip(), r['site_addr_1'], r['mailto'])
    elif county == 'dallas':
        for l in gzip.open(f'{R}/dallas-tx/source/rows.ndjson.gz', 'rt'):
            for a in json.loads(l)['tables'].get('ACCOUNT_INFO', []):
                chk_addr(a['ACCOUNT_NUM'], f"{a['STREET_NUM']} {a['FULL_STREET_NAME']}", a['OWNER_NAME1'])
    elif county == 'bexar':
        for l in gzip.open(f'{R}/bexar-tx/source/full/rows.ndjson.gz', 'rt'):
            a = json.loads(l)['attributes']; pid = str(a['PropID'])
            chk_addr(pid, (a.get('Situs') or '').replace('\r\n', ', '), a.get('Owner'))
            alt = 'ALT:' + re.sub(r'\W', '', a.get('AcctNumb') or '').upper()
            if alt in alts: add('alt', alt, pid, a.get('Owner'))
    elif county == 'collin':
        for l in gzip.open(f'{R}/collin-tx/source/rows.ndjson.gz', 'rt'):
            a = json.loads(l)['attributes']; alt = 'ALT:' + re.sub(r'\W', '', a.get('geoid') or '').upper()
            if alt in alts: add('alt', alt, a['propid'], a.get('ownername'))
    elif county == 'maricopa':
        z = zipfile.ZipFile(f'{R}/maricopa-az/source/Parcels.zip'); f = z.open('Parcels_All.dbf')
        h = f.read(32); n, hl, rl = struct.unpack('<IHH', h[4:12]); flds = []
        for _ in range((hl - 33) // 32):
            d = f.read(32); flds.append((d[:11].split(b'\0')[0].decode(), d[16]))
        f.read(hl - 32 - 32 * len(flds)); names = [x[0] for x in flds]
        for _ in range(n):
            b = f.read(rl); pos, r = 1, {}
            for nm, ln in flds: r[nm] = b[pos:pos + ln].decode('latin-1').strip(); pos += ln
            apn = r.get('APN') or r.get('APN_DASH') or ''
            chk_addr(re.sub(r'\W', '', apn), f"{r.get('StreetNumb','')} {r.get('StreetDir','')} {r.get('StreetName','')} {r.get('StreetType','')}", r.get('OWNER_NAME', ''))
    return hits, owners

def deed_adjacent(county, recs):
    want = {}
    for r in recs:
        m = re.fullmatch(r'(\d+)', r['instrument_number'])
        if m:
            n = int(m.group(1))
            for d in (1, 2, 3): want[str(n - d)] = r['instrument_number']
    found, owners = {}, {}
    if county == 'maricopa':
        for l in gzip.open(f'{R}/maricopa-az-mortgage/work/parcels.tsv.gz', 'rt'):
            apn, own, deed = l.split('\t')[:3]
            if deed in want: found.setdefault(want[deed], []).append(apn); owners[apn] = own
    elif county == 'collin':
        for l in gzip.open(f'{R}/collin-tx/source/rows.ndjson.gz', 'rt'):
            a = json.loads(l)['attributes']
            if a.get('deednum') in want: found.setdefault(want[a['deednum']], []).append(a['propid']); owners[a['propid']] = a.get('ownername')
    return found, owners

def roll_owner(county, pids):
    o = {}
    if county == 'maricopa':
        for l in gzip.open(f'{R}/maricopa-az-mortgage/work/parcels.tsv.gz', 'rt'):
            x = l.split('\t')
            if x[0] in pids: o[x[0]] = x[1]
    return o

def main(county):
    recs = [json.load(open(f)) for f in sorted(glob.glob(f'{OUT}/{county}/*.json'))]
    keys = {k for r in recs if (k := street_key(r.get('property_address')))}
    alts = {p for r in recs for p in norm_pid(county, r.get('parcel_id_on_doc')) if p.startswith('ALT:')}
    hits, owners = roll(county, keys, alts) if (keys or alts) else ({}, {})
    adj, adj_own = deed_adjacent(county, recs); owners.update(adj_own)
    for r in recs:
        ev = []
        for p in norm_pid(county, r.get('parcel_id_on_doc')):
            if p.startswith('ALT:'):
                for q in hits.get(('alt', p), []): ev.append(('pid_alt', q))
            else: ev.append(('pid', p))
        k = street_key(r.get('property_address'))
        a = hits.get(('addr', k), []) if k else []
        if len(set(a)) == 1: ev.append(('addr', a[0]))
        elif len(set(a)) > 1: r.setdefault('link_notes', []).append(f'address matches {len(set(a))} parcels')
        surn0 = {n.split()[-1].upper() for n in r.get('borrower_names') or [] if n.split()}
        for q in adj.get(r['instrument_number'], []):
            if any(x in (owners.get(q) or '').upper() for x in surn0): ev.append(('deed_adjacent+owner', q))
        pids = {p for _, p in ev}
        if county == 'maricopa': owners.update(roll_owner(county, pids))
        surn = {n.split()[-1].upper() for n in r.get('borrower_names') or [] if n.split()}
        link = None
        if len(pids) == 1:
            pid = pids.pop(); methods = sorted({m for m, _ in ev})
            own = (owners.get(pid) or '').upper()
            link = {'parcel_id': pid, 'methods': methods, 'roll_owner': owners.get(pid),
                    'owner_matches_borrower': any(s in own for s in surn) if own else None,
                    'confidence': 'high' if len(methods) > 1 or set(methods) & {'pid', 'pid_alt', 'deed_adjacent+owner'} else 'medium'}
        elif len(pids) > 1: r.setdefault('link_notes', []).append(f'evidence disagrees: {sorted(pids)}')
        r['link'] = link
        json.dump(r, open(f"{OUT}/{county}/{r['instrument_number']}.json", 'w'), indent=2)
        print(county, r['instrument_number'], json.dumps(link), r.get('link_notes', ''))
if __name__ == '__main__':
    for c in sys.argv[1:]: main(c)
