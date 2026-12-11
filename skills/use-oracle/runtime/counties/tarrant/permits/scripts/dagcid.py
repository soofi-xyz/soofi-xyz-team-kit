"""Minimal DAG-JSON CIDv1 (sha2-256) for verifying reconstructed lexicon blocks against published CIDs."""
import json, hashlib, base64
def _enc(v):
    if isinstance(v, dict):
        if set(v) == {"/"} and isinstance(v["/"], str): return '{"/":' + json.dumps(v["/"]) + '}'
        return "{" + ",".join(json.dumps(k, ensure_ascii=False) + ":" + _enc(v[k]) for k in sorted(v, key=lambda s: s.encode())) + "}"
    if isinstance(v, list): return "[" + ",".join(_enc(x) for x in v) + "]"
    if isinstance(v, bool) or v is None: return json.dumps(v)
    if isinstance(v, float):
        if v.is_integer(): return str(int(v))
        return repr(v)
    return json.dumps(v, ensure_ascii=False)
def cid(obj):
    b = _enc(obj).encode()
    mh = bytes([0x12, 0x20]) + hashlib.sha256(b).digest()
    raw = bytes([0x01, 0xa9, 0x02]) + mh  # cidv1, dag-json (0x0129 varint), multihash
    return "b" + base64.b32encode(raw).decode().lower().rstrip("=")
