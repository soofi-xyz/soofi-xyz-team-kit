"""Transform: extracted record -> (a) Elephant Mortgage data-group dir for elephant-cli validate, (b) Persist GraphSON graph."""
import json, os, re, sys, shutil
from urllib.parse import urlsplit, parse_qs
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from persist import vertex, edge, ref, graph
MORTGAGE = 'bafkreidopm3ydngeogo7kn32nx7khpp3cjhjy5ujttipnfyj5rljcrl63y'
ORG = re.compile(r'\b(LLC|L\.L\.C|INC|TRUST|CORP|COMPANY|LP|LTD|BANK|ASSOCIATION)\b', re.I)
def cap(w): return '-'.join(x[:1].upper() + x[1:].lower() for x in w.split('-')) if w else None
def split_name(n):
    t = [x for x in re.sub(r'[^A-Za-z\- \']', ' ', n).split() if x]
    if len(t) < 2: return None
    sfx = t.pop() if t[-1].upper() in ('JR', 'SR', 'II', 'III', 'IV') else None
    return {'first': cap(t[0]), 'middle': cap(' '.join(t[1:-1])) if len(t) > 2 else None, 'last': cap(t[-1]), 'suffix': sfx}
def loan_fields(r):
    return {'request_identifier': r['request_identifier'], 'loan_amount': r['loan_amount'], 'note_amount': r['note_amount'],
            'note_date': r['note_date'], 'end_date': r['end_date'], 'lender_name': r['lender_name'], 'mortgage_type': r['mortgage_type'],
            'note_rate_percent': r['note_rate_percent'], 'prepayment_penalty_indicator': r['prepayment_penalty_indicator'],
            'borrower_count': len(r['borrower_names']) or None}
def people(r):
    return [p for n in r['borrower_names'] if not ORG.search(n) and (p := split_name(n))]
def elephant_dir(r, out):
    shutil.rmtree(out, ignore_errors=True); d = f'{out}/data'; os.makedirs(d)
    w = lambda n, x: json.dump(x, open(f'{d}/{n}', 'w'), indent=2)
    u = urlsplit(r['source_url']); req = {'method': 'GET', 'url': f'{u.scheme}://{u.netloc}{u.path}'}
    if u.query: req['multiValueQueryString'] = parse_qs(u.query)
    L = loan_fields(r)
    w('loan.json', {'source_http_request': req, **L, 'lien_priority_type': None, 'loan_closing_date': None, 'loan_purpose_type': None, 'occupancy': None})
    w('property.json', {'source_http_request': req, 'request_identifier': r['link']['parcel_id'], 'parcel_identifier': r['link']['parcel_id'],
                        'property_type': 'SingleFamily', 'property_legal_description_text': r.get('legal_description')})
    w('relationship_property_loan.json', {'from': {'/': './property.json'}, 'to': {'/': './loan.json'}})
    rels = []
    for k, p in enumerate(people(r), 1):
        w(f'person_{k}.json', {'source_http_request': req, 'request_identifier': f"{r['request_identifier']}:borrower{k}", 'first_name': p['first'],
            'middle_name': p['middle'], 'last_name': p['last'], 'prefix_name': None, 'suffix_name': p['suffix'], 'birth_date': None,
            'us_citizenship_status': None, 'veteran_status': None})
        w(f'relationship_person_{k}_loan.json', {'from': {'/': f'./person_{k}.json'}, 'to': {'/': './loan.json'}})
        rels.append({'/': f'./relationship_person_{k}_loan.json'})
    w(f'{MORTGAGE}.json', {'label': 'Mortgage', 'relationships': {'property_has_loan': {'/': './relationship_property_loan.json'}, 'person_has_loan': rels}})
D = lambda x: {'@type': 'g:Double', '@value': float(x)}
I = lambda x: {'@type': 'g:Int32', '@value': int(x)}
def persist_graph(r, property_vid):
    L = loan_fields(r)
    for k in ('loan_amount', 'note_amount', 'note_rate_percent'): L[k] = D(L[k]) if L[k] is not None else None
    L['borrower_count'] = I(L['borrower_count']) if L['borrower_count'] else None
    V = [vertex('l0', 'loan', L)]; E = [edge('e0', 'property_has_loan', property_vid, 'property', 'l0', 'loan')]
    for k, p in enumerate(people(r), 1):
        V.append(vertex(f'p{k}', 'person', {'person_identifier': f"{r['request_identifier']}:borrower{k}", 'version': I(1),
                                             'first_name': p['first'], 'middle_name': p['middle'], 'last_name': p['last']}))
        E.append(edge(f'e{k}', 'person_has_loan', f'p{k}', 'person', 'l0', 'loan'))
    return graph(V, E, [ref(property_vid, 'property')])
