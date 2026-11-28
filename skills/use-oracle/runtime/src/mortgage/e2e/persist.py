"""Persist API helpers for the mortgage e2e: GraphSON builders, validate/ingest/gremlin calls.
Needs PRISM_DOMAIN and PRISM_API_KEY in the environment."""
import json, os, time, urllib.request, urllib.error
BASE = f"https://{os.environ['PRISM_DOMAIN']}/persist/"
def post(path, body, timeout=120):
    req = urllib.request.Request(BASE + path, data=json.dumps(body).encode(),
                                 headers={"x-api-key": os.environ["PRISM_API_KEY"], "content-type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r: return r.status, json.load(r)
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read() or b'{}')
gid = lambda v: {"@type": "g:UUID", "@value": v}
def vertex(id, label, props):
    return {"@type": "g:Vertex", "@value": {"id": gid(id), "label": label, "properties": {k: [{"@type": "g:VertexProperty", "@value": {"id": gid(f"{id}-{k}"), "label": k, "value": v}}] for k, v in props.items() if v is not None}}}
def edge(id, label, o, ol, i, il, props=None):
    return {"@type": "g:Edge", "@value": {"id": gid(id), "label": label, "outV": gid(o), "outVLabel": ol, "inV": gid(i), "inVLabel": il, "properties": {k: {"@type": "g:Property", "@value": {"key": k, "value": v}} for k, v in (props or {}).items()}}}
def ref(id, label): return {"@type": "g:VertexRef", "@value": {"id": gid(id), "label": label}}
def graph(vs, es, refs): return {"@type": "tinker:graph", "@value": {"vertices": vs, "edges": es, "vertexRefs": refs}}
q = lambda s: "'" + s.replace('\\', '\\\\').replace("'", "\\'") + "'"
def gremlin(query, tries=5):
    for i in range(tries):
        s, b = post('gremlin', {'gremlin': query}, timeout=180)
        if s == 200: return b['data']['results']
        time.sleep(5 * (i + 1))
    raise RuntimeError(f'gremlin failed {s} {json.dumps(b)[:300]}')
def publications(fips):
    """county-group publication CIDs for a county, newest first"""
    r = gremlin("g.V().hasLabel('county_publication').has('county_identifier',%s).has('data_group','county')"
                ".project('cid','pub').by(values('archive_cid')).by(values('published_at'))" % q(fips))
    key = lambda x: x['pub'] if isinstance(x['pub'], (int, float)) else time.mktime(time.strptime(x['pub'][:19], '%Y-%m-%dT%H:%M:%S')) * 1000
    return [x['cid'] for x in sorted(r, key=key, reverse=True)]
