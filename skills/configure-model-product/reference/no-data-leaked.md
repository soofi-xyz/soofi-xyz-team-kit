# No data leaked

Store every source record whole, as its own node. These rules are blocks, not
warnings: stop, fix the model, and run the check again.

| Block | Stop when |
| --- | --- |
| `whole-record` | A source record has no place to be kept whole. Its version, or the link that holds a reading, needs a required `raw_json`. |
| `field-place` | A field in the source's API reference has no property, edge or `raw_json`, or the PR's field-coverage test does not list it. |
| `unknown-property` | A stored property is neither a source field nor declared bookkeeping. |
| `field-mask` | A connector request picks fields (`fields=id,title`). Only the whole-record wildcard (`fields=*`) is allowed. |
| `mutable-record` | A changing record is one vertex. Use an identity vertex plus append-only versions, or a reading on a link. |
| `split-node` | Two writers would write one vertex with different properties, giving two nodes. Build every non-key property from the key: `meeting_uri` from the meeting code, never from the source's own link. |

## Run the check

Run it from the `prismteam-ai/model` checkout before calling a model PR ready:

```bash
node <skill>/scripts/check-no-data-leaked.mjs configurations/<package>/composition.json \
  --test test/<package>-composition.test.ts \
  --base assets/shared-base/v<pinned version>/composition.json \
  --connector <each connector file that requests these records>
```

When the package already exists, add `--previous <its composition.json on main>`
so definitions you did not change are not checked again.

- `BLOCK` lines exit 1. Never call the PR ready.
- `CONFIRM` lines are exceptions the files cannot prove. Show each one to the
  user, stop until they accept it, and list it in the PR.

## Declare the coverage

Commit `configurations/<package>/source-coverage.json` with the composition.
Add every field from the source's current API reference, not only the ones you
use. The field-coverage test must load this file, or repeat its `fields`, and
compare each place with the compiled lexicon.

```json
{
  "sources": {
    "Booking": {
      "request": "GET /bookings?limit=250",
      "storedOn": "booking_version",
      "identity": "booking",
      "fields": {
        "id": "booking_version.booking_id",
        "title": "booking_version.title",
        "color": "booking_version.raw_json",
        "owner.email": "booking_version_owned_by_email.(to email)"
      }
    }
  },
  "nodes": {
    "room": [
      {
        "key": ["room_code"],
        "writers": {
          "bookings-mapping": { "room_code": "room", "room_uri": "https://rooms.example/{room_code}" },
          "rooms-mapping": { "room_code": "code", "room_uri": "https://rooms.example/{room_code}" }
        }
      }
    ]
  },
  "bookkeeping": { "effective_at": "orders versions" }
}
```

- `storedOn`: the vertex or link with the whole record. Start a place with
  `(base) ` when the imported base holds it.
- `identity`: the key-only vertex the version belongs to. Declare it in `nodes`.
- `neverChanges`: use instead of `identity`, with the reason, for a record the
  source never edits.
- `parts`: vertices that hold the record's repeated values, linked from
  `storedOn`.
- `readCanFail`: only for a link that exists even when the source refuses the
  read. Name the property written only when the read succeeds.
- `nodes`: every vertex found by its key, with one entry per shape and every
  writer. Values in braces are key properties.
- `bookkeeping`: a property the source does not send, with the reason.

## What the check cannot prove

Check these yourself and say so in the PR:

- The field list matches the source's current API reference.
- `raw_json` holds the whole record at run time. The mapping's own test must
  compare it with the landed record.
- `nodes` names every writer, and each writer gets the same key value.
- A connector does not drop fields in code after the response, and the declared
  `request` is the one it sends.
