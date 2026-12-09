"""Find matched parcels in the county's published Atlas archive and copy their blocks.

A Mortgage archive must carry each property's Seed byte for byte, so the property CID is the
one the county group published, and `parcel_has_loan` starts from the Seed's own `parcel`
record. Both come from the county group of the Atlas page: its `property` table maps
`parcel_identifier` to `property_cid` (the Seed root), and every block is fetched from IPFS by
its CID. Nothing reads or writes Persist.

Needs ATLAS_DIR: a clone of elephant-xyz/atlas (the publication step uses the same clone).
"""
import json, os, urllib.request

import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq

GATEWAYS = ['https://ipfs.filebase.io', 'https://trustless-gateway.link', 'https://dweb.link']
CACHE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'cache')


def _get(cid, raw=True, timeout=60):
    for gateway in GATEWAYS:
        url = f'{gateway}/ipfs/{cid}' + ('?format=raw' if raw else '')
        req = urllib.request.Request(url, headers={'Accept': 'application/vnd.ipld.raw'} if raw else {})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as response:
                return response.read()
        except Exception:
            continue
    raise RuntimeError(f'no gateway served {cid}')


def block(cid):
    """One dag-json block, parsed."""
    return json.loads(_get(cid))


def county_group(state, county):
    """The `county` group entry of the county's Atlas page, or None when it has none."""
    path = os.path.join(os.environ['ATLAS_DIR'], 'counties', state.upper(), f'{county}.json')
    if not os.path.exists(path):
        return None
    return json.load(open(path))['groups'].get('county')


def county_fips(state, county):
    """The county's five-digit FIPS code from its Atlas page (the prefix of `loan.loan_identifier`)."""
    page = json.load(open(os.path.join(os.environ['ATLAS_DIR'], 'counties', state.upper(), f'{county}.json')))
    return page['fips']


def _table(group, name, columns):
    """One table of the group's archive, every part downloaded once into cache/."""
    parts = []
    for part in block(group['tables'])['tables'][name]['parts']:
        cid = part['cid']['/']
        local = os.path.join(CACHE, f'{cid}.parquet')
        if not os.path.exists(local):
            os.makedirs(CACHE, exist_ok=True)
            open(local + '.part', 'wb').write(_get(cid, raw=False, timeout=600))
            os.replace(local + '.part', local)
        parts.append(pq.read_table(local, columns=columns))
    return pa.concat_tables(parts)


def properties(group, parcel_ids):
    """{parcel_identifier: {'property_cid', 'cid', 'group_root'}} for the parcels the county group publishes.

    `property_cid` is the Seed root, `cid` the county's `property` record, and `group_root` the
    property's County data-group root, which holds that record when the archive is packed.
    """
    table = _table(group, 'property', ['parcel_identifier', 'property_cid', 'cid'])
    rows = table.filter(pc.is_in(table['parcel_identifier'], value_set=pa.array(sorted(set(parcel_ids))))).to_pylist()
    found = {r['parcel_identifier']: {'property_cid': r['property_cid'], 'cid': r['cid']} for r in rows}
    if found:
        roots = _table(group, 'properties', ['property_cid', group['schema']])
        wanted = pa.array([f['property_cid'] for f in found.values()])
        by_property = {r['property_cid']: r[group['schema']] for r in roots.filter(pc.is_in(roots['property_cid'], value_set=wanted)).to_pylist()}
        for f in found.values():
            f['group_root'] = by_property.get(f['property_cid'])
    return found


def property_record(found):
    """The county's `property` record, exactly as published (packed archives keep it in the group root)."""
    root = block(found['group_root']) if found.get('group_root') else {}
    entities = root.get('entities') or {}
    return entities[found['cid']] if found['cid'] in entities else block(found['cid'])


def write_seed(property_cid, directory, seed_schema):
    """Write the property's Seed group as files `elephant-cli hash` turns back into the same CIDs.

    Every block becomes `<cid>.json` with its links rewritten to `./<cid>.json`; the root is
    named after the Seed schema so the CLI recognises the group. Returns the file name of the
    Seed's `parcel` record (the block carrying `parcel_identifier`), or None when it has none.
    """
    names, parcel = {}, []

    def walk(cid, name=None):
        if cid in names:
            return names[cid]
        names[cid] = name or f'{cid}.json'
        data = block(cid)
        if isinstance(data, dict) and 'parcel_identifier' in data:
            parcel.append(names[cid])

        def relink(value):
            if isinstance(value, dict):
                if set(value) == {'/'} and isinstance(value['/'], str):
                    return {'/': './' + walk(value['/'])}
                return {k: relink(v) for k, v in value.items()}
            if isinstance(value, list):
                return [relink(v) for v in value]
            return value

        json.dump(relink(data), open(os.path.join(directory, names[cid]), 'w'))
        return names[cid]

    walk(property_cid, f'{seed_schema}.json')
    return parcel[0] if parcel else None
