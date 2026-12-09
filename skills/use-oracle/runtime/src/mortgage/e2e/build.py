"""Transform: linked records -> one Mortgage property directory each, ready for elephant-cli.

Usage: python3 build.py <ST> <county>
Reads out/<county>/*.json (after the clerk-metadata link and the human review) and writes
groups/<county>/<parcel>/ for every record linked to a parcel the county's Atlas archive
publishes, plus groups/<county>.held.json for the records held back and why. A property
directory holds the property's published Seed group, the county's `property` record, and the
Mortgage group (loan, borrowers, edges). Then run the commands in the README.

A Mortgage archive is keyed by property, so a loan without a matched parcel cannot be
published; it stays held back until it is matched.
"""
import json, os, re, shutil, sys, urllib.request
from urllib.parse import urlsplit, parse_qs

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import atlas

MANIFEST_URL = os.environ.get('ELEPHANT_SCHEMA_MANIFEST_URL', 'https://lexicon.elephant.xyz/api/manifest')
ORG = re.compile(r'\b(LLC|L\.L\.C|INC|TRUST|CORP|COMPANY|LP|LTD|BANK|ASSOCIATION)\b', re.I)
ROLE = re.compile(r'\b(TRUSTEE|TR|ET UX|ET VIR)\b\.?', re.I)  # a trustee signing for a trust is still a person
SUFFIX = ('JR', 'SR', 'II', 'III', 'IV')


def cap(word):
    # The person name pattern allows a capital only at the start of each word part: Mcconnell, not McConnell.
    return '-'.join(x[:1].upper() + x[1:].lower() for x in word.split('-')) if word else None


def split_name(name):
    words = [w for w in re.sub(r"[^A-Za-z\- ']", ' ', ROLE.sub(' ', name)).split() if w]
    if len(words) < 2:
        return None
    suffix = words.pop() if words[-1].upper() in SUFFIX else None
    return {'first_name': cap(words[0]), 'middle_name': cap(' '.join(words[1:-1])) if len(words) > 2 else None,
            'last_name': cap(words[-1]), 'suffix_name': suffix}


def source_request(url):
    parts = urlsplit(url)
    request = {'method': 'GET', 'url': f'{parts.scheme}://{parts.netloc}{parts.path}'}
    if parts.query:
        request['multiValueQueryString'] = parse_qs(parts.query)
    return request


def mers(value):
    """The MERS MIN only when it is 18 digits (the lexicon pattern); the extractor already checked its Luhn digit."""
    value = re.sub(r'\D', '', str(value or ''))
    return value if len(value) == 18 else None


def write_property(rs, found, schemas, directory, fips):
    """One property directory: the Seed + the Mortgage group with every loan linked to the Seed's parcel."""
    os.makedirs(directory)
    write = lambda name, value: json.dump(value, open(os.path.join(directory, name), 'w'), indent=2)
    parcel = atlas.write_seed(found['property_cid'], directory, schemas['Seed'])
    if not parcel:
        raise RuntimeError(f"Seed {found['property_cid']} has no parcel record")
    relationships = {}
    for i, r in enumerate(rs, 1):
        req = source_request(r['source_url'])
        loan = f'loan_{i}.json'
        write(loan, {
            'source_http_request': req, 'request_identifier': r['request_identifier'],
            'loan_identifier': f"{fips}:{r['instrument_number']}", 'recording_date': r.get('record_date'),
            'borrower_count': len(r['borrower_names']) or None, 'end_date': r.get('end_date'), 'lien_priority_type': None,
            'loan_amount': r.get('loan_amount'), 'loan_closing_date': None, 'loan_purpose_type': None,
            'lender_name': r.get('lender_name'), 'mortgage_type': r.get('mortgage_type'), 'note_amount': r.get('note_amount'),
            'note_date': r.get('note_date'), 'note_rate_percent': r.get('note_rate_percent'), 'occupancy': None,
            'prepayment_penalty_indicator': r.get('prepayment_penalty_indicator'),
            'mers_mortgage_identification_number': mers(r.get('mers_min')) if r.get('mers_valid', True) else None,
            'loan_term_months': r.get('term_months'),
            'interest_rate_type': None, 'trustee_name': None, 'property_address_as_written': None,
            'legal_description_as_written': None, 'condominium_rider_indicator': None,
            'planned_unit_development_rider_indicator': None})
        write(f'parcel_has_loan_{i}.json', {'from': {'/': f'./{parcel}'}, 'to': {'/': f'./{loan}'}})
        relationships.setdefault('parcel_has_loan', []).append({'/': f'./parcel_has_loan_{i}.json'})
        for k, name in enumerate(r['borrower_names'], 1):
            identifier = f"{r['request_identifier']}:borrower{k}"
            if ORG.search(ROLE.sub(' ', name)):
                kind, entity = 'company', {'source_http_request': req, 'request_identifier': identifier,
                                           'name': name.strip(), 'sunbiz_document_number': None}
            elif (parts := split_name(name)):
                kind, entity = 'person', {'source_http_request': req, 'request_identifier': identifier, **parts,
                                          'prefix_name': None, 'birth_date': None, 'us_citizenship_status': None,
                                          'veteran_status': None}
            else:
                continue
            write(f'{kind}_{i}_{k}.json', entity)
            write(f'{kind}_{i}_{k}_has_loan.json', {'from': {'/': f'./{kind}_{i}_{k}.json'}, 'to': {'/': f'./{loan}'}})
            relationships.setdefault(f'{kind}_has_loan', []).append({'/': f'./{kind}_{i}_{k}_has_loan.json'})
    write(f"{schemas['Mortgage']}.json", {'label': 'Mortgage', 'relationships': relationships})


def main(state, county):
    schemas = {k: v['ipfsCid'] for k, v in json.load(urllib.request.urlopen(MANIFEST_URL)).items()}
    records = [json.load(open(os.path.join('out', county, f))) for f in sorted(os.listdir(os.path.join('out', county)))]
    out = os.path.join('groups', county)
    shutil.rmtree(out, ignore_errors=True)
    os.makedirs(out)
    held = []
    group = atlas.county_group(state, county)
    linked = [r for r in records if r.get('link')]
    held += [{'instrument': r['instrument_number'], 'reason': 'no parcel match'} for r in records if not r.get('link')]
    if not group:
        held += [{'instrument': r['instrument_number'], 'reason': 'county has no county group in Atlas'} for r in linked]
        linked = []
    found = atlas.properties(group, [r['link']['parcel_id'] for r in linked]) if linked else {}
    by_parcel = {}
    for r in linked:
        by_parcel.setdefault(r['link']['parcel_id'], []).append(r)
    fips = atlas.county_fips(state, county)
    for parcel, rs in sorted(by_parcel.items()):
        if parcel not in found:
            held += [{'instrument': r['instrument_number'], 'reason': f'parcel {parcel} not in the published county group'} for r in rs]
        else:
            # parcel_has_loan is one-to-many: every loan of the parcel is published under its property
            rs = sorted(rs, key=lambda r: (r.get('record_date') or '', r['instrument_number']))
            write_property(rs, found[parcel], schemas, os.path.join(out, re.sub(r'[^A-Za-z0-9_-]', '_', parcel)), fips)
    json.dump(held, open(os.path.join('groups', f'{county}.held.json'), 'w'), indent=1)
    print(f'{county}: {len(records) - len(held)} property directories in {out}, {len(held)} held back')


if __name__ == '__main__':
    main(*sys.argv[1:3])
