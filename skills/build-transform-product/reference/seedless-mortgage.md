# Seedless Mortgage groups

How a Mortgage data group with no property travels through elephant-cli, Transform, Atlas
and Persist. Read it before changing the Transform elephant package step, the
county-scripts `mortgage/` package, or anything that reads `propertyCid` or
`property_cid`.

## What it is

- A Seedless group is a Mortgage data group with no Seed: no `parcel.json`, no
  `address.json`. elephant-cli 2.2.0 (elephant-cli#299) and lexicon#236 allow it.
- Only Mortgage may be Seedless. Every other data group still needs a Seed; reject a
  Seedless request for any other group.
- It is keyed by its own root CID, not a property CID:
  - county CAR entry `{data_groups, group_cid}` instead of `{data_groups, property_cid}`;
  - `hash.csv` `propertyCid` is empty;
  - `export-tables` rows have a null `property_cid`, and there is no `properties` row.

## elephant-cli

- `elephant-cli package --data-group Mortgage` with neither `parcel.json` nor
  `address.json`, and no `--property-seed`, packages a Seedless group and returns
  `group_cid` (elephant-cli#303, pending merge).
- Seeded archives must keep their CIDs unchanged. Prove it with the parity check
  `scripts/parity/hash-diff.py` in elephant-cli before moving the pin.

## Transform elephant package

Rule (the Transform change is in progress; do not describe it as deployed):

- For a Seedless item, do not write `parcel.json` or `address.json` and do not pass
  `--property-seed`.
- Accept a null `propertyCid` for Seedless Mortgage items and carry `group_cid` instead.
  Keep a null `propertyCid` an error for every other group.
- Leave Seeded items exactly as today; their CIDs must not change.

## Mortgage package (county-scripts `mortgage/`)

- No `parcel.json` or `address.json` means the group is Seedless.
- The loan links to the address printed on the document through `loan_has_address`.
- The PDF is embedded as a `source_document` with `--embed-captures`. Do not emit a
  `file` entity.

## Atlas

- Atlas verify accepts `group_cid` Mortgage entries (atlas#418, pending merge).
- Atlas CI must run elephant-cli 2.2.0 or newer, or it rejects Seedless entries.

## Persist

- Seedless loans are not loaded yet: the loans-only scope maps to `no-record-tables`,
  `loadLoans` is off, and there is no `loan_has_address` mapping. Do not promise them
  in Persist until that changes.
