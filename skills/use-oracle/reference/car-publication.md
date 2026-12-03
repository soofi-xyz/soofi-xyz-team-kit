# County archive publication (CAR) and Atlas registration

The publication unit is **one Content Addressable aRchive per county per data group**.
The appraisal transform's output directory yields the `county` archive; the permit
pipeline's yields `property_improvement`; the mortgage pipeline yields the mortgage group
(`mortgage-index-harvest/reference/mortgage-transform.md`); HOA, corporate registry, and
places each yield their own. Each archive holds every lexicon block the CLI hashed for that group, rooted at
a county index block. A finished county is a set of such archives, each registered as one
group entry on the county's page in Atlas. This reference is the exact command sequence,
the facts it relies on, the registration flow, and the evidence to keep. The archive
commands were verified against real Duval, Pinellas, and Putnam output and against both a
local kubo daemon and Filebase.

## The seed data group rides inside every archive

Every property directory in a group's output carries **that group's data-group root plus
the seed data-group root**. The seed root is the property's identity: `hash` derives the
property CID from it, so the same property resolves to the same CID in every group's
archive. Seed is never hashed, uploaded, or registered as a group of its own; it rides
inside each archive.

## Command sequence, once per data group

Inputs: `<group-dir>`, a directory whose children are property outputs for one data group,
one `.zip` or one subdirectory per property, each containing the seed data-group root and
that group's data-group root. Children whose names start with `.` or `__` are skipped;
duplicate names abort the run. Repeat the whole sequence for every group the county has.

```bash
county=lee; state=FL; fips=12071; group=county   # then property_improvement, hoa, ...
git clone git@github.com:elephant-xyz/atlas.git ./atlas   # once per county; the page lives here

# 1. Every property validates against the lexicon. Fix transforms until this is clean.
elephant-cli validate ./$group-outputs --output-csv $county-$group-errors.csv

# 2. Hash every property into this group's archive: one packed block per data group of a
#    property (see "Packed and linked archives"); add --linked for one block per file.
elephant-cli hash ./$group-outputs \
  --output-zip ./$county-$group-hashed \
  --output-csv $county-$group-hash.csv \
  --output-car $county-$group.car
#    prints: CAR written: lee-county.car (<blocks> blocks, root <index cid>)

# 3. Prove the archive: integrity, root, index, graph, lexicon, orphans.
elephant-cli validate $county-$group.car --output-csv $county-$group-car-errors.csv

# 4. Derive the per-class tables from the validated archive and write this group's
#    Atlas page entry (group key and schema CID come from the archive itself).
elephant-cli export-tables $county-$group.car --output ./$county-$group-tables \
  --part-size 1g --output-json $county-$group-tables-export.json \
  --atlas-page ./atlas/counties/$state/$county.json --county $county --state $state --fips $fips
#    prints: Tables written: ./lee-county-tables (<n> tables, <n> parts, root <tables cid>)
#            Atlas page written: ./atlas/counties/FL/lee.json group county

# 5a. Development and validation: a local kubo daemon (API 127.0.0.1:5001,
#     gateway 127.0.0.1:8080). Registrable only if it stays online and publicly
#     reachable until the Atlas merge.
elephant-cli upload $county-$group.car --output-json $county-$group-upload.json
elephant-cli upload ./$county-$group-tables --output-json $county-$group-tables-upload.json

# 5b. Worked example for registration: a pinning provider, here Filebase over Kubo RPC.
export FILEBASE_ACCESS_KEY=... FILEBASE_SECRET_KEY=... FILEBASE_BUCKET=elephant-oracle-county-repair   # the team bucket for county uploads
elephant-cli upload $county-$group.car --api https://rpc.filebase.io --output-json $county-$group-upload.json
elephant-cli upload ./$county-$group-tables --api https://rpc.filebase.io --output-json $county-$group-tables-upload.json

# 6. Confirm the uploads and add the archive as one plain file (required before the PR;
#    see "The archive as one CAR file"). Same node and token as step 5; never echo them.
export IPFS_API=https://rpc.filebase.io GW=https://ipfs.filebase.io
TOKEN=$(printf %s "$FILEBASE_ACCESS_KEY:$FILEBASE_SECRET_KEY:$FILEBASE_BUCKET" | base64 | tr -d '\n')
rpc() { curl -sfS -X POST -H "Authorization: Bearer $TOKEN" "$@"; }
#  6a. Both roots are pinned: each call must list the root under Keys.
rpc "$IPFS_API/api/v0/pin/ls?arg=<archive root>&type=recursive"
rpc "$IPFS_API/api/v0/pin/ls?arg=<tables root>&type=recursive"
#  6b. Add the CAR file itself (streamed, pinned) and keep the Hash it returns.
car=$(rpc -F file=@$county-$group.car \
  "$IPFS_API/api/v0/add?pin=true&cid-version=1&raw-leaves=true&chunker=size-262144" | tail -n1 | jq -r .Hash)
rpc "$IPFS_API/api/v0/pin/ls?arg=$car&type=recursive"
#  6c. Read it back: the gateway's first 64 KiB must equal the file's.
curl -sfS -r 0-65535 "$GW/ipfs/$car" | cmp - <(head -c 65536 $county-$group.car) && echo "car $car read back"
#  6d. Write it as the group's `car` on the page export-tables wrote.
jq --arg g $group --arg car "$car" '.groups[$g].car = $car' ./atlas/counties/$state/$county.json > page.tmp \
  && mv page.tmp ./atlas/counties/$state/$county.json
```

`upload <county>-<group>.car` succeeds only after the node reports the same root the archive
declares and the gateway serves the root block with bytes that hash to its CID. Keep the
upload summary (api, root, blocks, gateway URL, timestamp) with the run.

`upload <tables-dir>` adds every part to the node, requires the node's CID for each part to
equal the one recorded in the tables index, imports `tables.car`, reads the tables root back
from the gateway, and writes the same summary shape (api, tables root, county root, parts,
gateway URL). It takes the same `--api` and token options as the CAR upload.

`PublishGroup` runs step 6 itself after approval (`verifying-uploads`): it asks the same
node for both pins, adds the CAR file, reads its first 64 KiB back, writes `car` on the
staged page, and only then copies the page into the Atlas checkout.

At review and at merge the archive and tables roots must be retrievable from the IPFS
network by root CID. Upload to any IPFS pinning provider, or to a node that stays online
and publicly reachable until the Atlas merge; Atlas fetches the archive by its root from
public gateways and copies it onto the org account on merge. Filebase through
`--api https://rpc.filebase.io` is the worked example because `upload` already targets it.
A local kubo behind NAT that goes offline before the merge cannot be registered.

## The archive as one CAR file

Every group entry carries `car`: the CID of the same archive added to IPFS as one plain
file (UnixFS, by its own CID, not the archive root). Atlas `validate` (and the publish
transfer) downloads that file in one resumable request; without it, Atlas assembles the
archive shard by shard through the gateway. A provider that holds an archive as an
imported DAG serves its cold blocks slowly: a 952k-property county archive (191 shards,
5.9 GB) was served at about 50–100 KB/s per shard and `validate` hit the 6-hour job limit,
while the same archive as one file downloads in minutes. Most published groups already
carry `car`; make it a required step, not a habit.

Never open the Atlas PR until every upload is confirmed complete:

- the archive root and the tables root are listed by `pin/ls` (recursive) on the node
  they were uploaded to, or, for an S3 `import=car` upload, the object's `Pinning-Status`
  is `pinned`; an upload request that returned is not a finished pin
- the CAR file is added and pinned, and the gateway serves its first bytes equal to the
  local file's
- the page carries `cid`, `schema`, `tables` and `car` for the group

A PR opened before its archive had finished pinning, and with no `car`, sent `validate` to
assemble the archive shard by shard from cold blocks until the job ran out of time. The PR
is the publication request, so it comes last.

## Packed and linked archives

From Elephant CLI 2 build `94db3af` on, `hash` writes each data group of a property as
**one packed block**: `{ "entities", "label", "relationships" }`, where every relationship
names its two entities by CID and `entities` holds each entity once under that CID. The
earlier layout, **linked**, is one block for the data-group root, one per relationship file
and one per entity file. `hash --linked` still writes it, byte for byte.

- Publish packed: run `hash` without `--linked` for every new archive and every archive
  that supersedes one. Property CIDs are the same in both layouts, because the Seed data
  group is never packed.
- A packed data group has another data CID than the linked one of the same data, so the
  archive root and the tables root change too. Pass `--linked` only to reproduce the CIDs
  of an archive that is already registered.
- `hash` leaves a data group linked when it cannot pack it (an entity or a relationship
  holding another link, a block over 1 MiB) and names it on stderr; `hash --json` counts
  them under `not_packed`. That is not a failure: report the count with the run.
- `validate` and `export-tables` read both layouts with no option, also mixed in one
  archive, and give the same findings and the same table rows for the same data.
- Everything that reads the archive has to know the packed layout. A CLI from before
  packing rejects a packed root with `unexpected property 'entities'`: Elephant CLI 2
  before build `94db3af`, and Elephant CLI 1.x until the release that carries packed data
  groups (elephant-cli PR 267). The Atlas gate runs a pinned Elephant CLI 2; read
  `VERSION` in atlas `.github/workflows/validate.yml` and confirm it is build `94db3af`
  or newer (atlas PR 144) before opening a pull request for a packed archive.
- Hash, validate, export and upload one data group with one CLI build.

## What each archive looks like

- **Root**: one dag-json `CountyIndex` block: `label`, `version: 1`, `properties` (count),
  `shards` (links). A consumer walks root → shard → property → data group.
- **Shards**: at most 5000 properties each, so every block stays far below the 1 MiB block
  limit at any county size. Each entry holds `property_cid` and a `data_groups` map from
  data-group schema CID to data-group root CID: the seed group and this archive's group.
- **Blocks**: per property, one packed block for the archive's data group and the linked
  blocks of the Seed data group; in a linked archive, every JSON file as the CLI hashed
  it. Data records use the dag-json codec (`baguqeera…`); the lexicon's schema CIDs stay
  raw (`bafkrei…`). Same input and layout yield byte-identical archives: blocks are
  written in property order, then CID order.
- **Not included**: HTML captures and images. They stay in the hashed ZIPs.

## What the tables directory looks like

`export-tables` reads a validated archive and writes the derived per-class index next to it.
The archive stays canonical; the tables are a convenience for consumers who want one class
at a time. **Only this command produces them.** Never hand-build, patch, or export a
per-class table from run state, working artifacts, or the hashed ZIPs.

- **One table per lexicon class present** (`<tables-dir>/property/part-00000.parquet`, ...),
  one per relationship type, and a `properties` table from the county index.
- **Parts**: each table is split into parts of at most the `--part-size` cap (1 GB by
  default). Consumers range-read parts over the gateway.
- **Columns**: the class schema at the manifest version the archive used, plus `cid`,
  `property_cid`, `data_group_cid`, and `request_identifier`. Nested values are JSON
  strings. The CLI owns this layout; do not restate or extend it elsewhere.
- **Tables root**: `<tables-dir>/tables.car` is a tiny archive whose single root is a
  `CountyTables` index block. It links every part by content identifier and records the
  archive root, the part-size cap, and per-table row counts.
- **Deterministic**: the same archive in yields byte-identical parts and the same tables
  root out. A different tables root for the same archive root means the input changed.

## Register in Atlas

The registry is [`elephant-xyz/atlas`](https://github.com/elephant-xyz/atlas) (private
today). It holds **one JSON page per county** at `counties/<STATE>/<county>.json`:

```json
{
  "county": "lee",
  "state": "FL",
  "fips": "12071",
  "groups": {
    "county": {
      "cid": "<CountyIndex root printed by hash>",
      "schema": "<data-group schema CID for this group>",
      "tables": "<CountyTables root printed by export-tables>",
      "car": "<CID of the archive CAR added as one file (step 6)>"
    },
    "property_improvement": { "cid": "…", "schema": "…", "tables": "…" }
  }
}
```

A group entry holds four CIDs: `cid` is the archive root printed by `hash`, `tables` the
root printed by `export-tables`, `schema` the data-group schema CID of that archive, and
`car` the same archive as one CAR file (Atlas treats it as optional; this skill requires
it). `export-tables --atlas-page` writes the first three (step 4 above): it reads the
archive's data-group map, drops Seed, requires exactly one remaining schema, and uses its
snake_cased title as the group key (`County` → `county`, `Property Improvement` →
`property_improvement`). `--county`, `--state`, and `--fips` are required for a new page and
must match an existing one. Other groups on the page are kept and keys are sorted, so
running the sequence once per group builds the whole page. Supersede a group by exporting
its new archive over the same page, then set its new `car` (step 6). Withdraw a group by
removing its key by hand. Setting `car` and withdrawing a group are the only edits the page
gets outside `export-tables`. The page carries no history, no evidence, and no
counts.

### Open the pull request

One PR per publication, touching exactly that county's page. Open it only after step 6
confirmed both pins and the CAR file readback, and the page carries `car`:

```bash
cd ./atlas && git checkout -b publish/fl-lee
git diff                      # only counties/FL/lee.json, written by export-tables
git add counties/FL/lee.json
git commit -m "Publish FL lee county"
git push -u origin publish/fl-lee
gh pr create --base main --title "Publish FL lee county" \
  --body "Archive root, tables root, and schema CID for the county group; uploads served by <gateway origin>."
gh pr checks --watch
```

Branch name is `publish/<state>-<county>`; title is `Publish <STATE> <county> <group>` (list
every group the PR adds or changes). A PR that touches more than one file, or another
county's page, is rejected.

### What `validate` checks

The `validate` check on the PR fails closed. It verifies:

- the page matches the schema and every CID is unique across the whole registry
- the archive downloads (the `car` file in one request when the page has it, otherwise the
  DAG by root or shard by shard) and the CLI validates every block of it
- the `schema` CID appears in the archive's own data-group map
- the `tables` root points back at the archive root, and one table part is served

Fix a red check by re-uploading or correcting the page, then push to the same branch.

### Who merges, and what publish does

A code owner approves: request review from `movsiienko`, `samandun` and `mrndacreative`
(the Atlas CODEOWNERS file also lists `sean-cedar`). One approval is enough; the miner (the
operator who ran the mine) merges once `validate` is green. Oracle never merges. On merge
the publish workflow:

1. transfers the archive and the tables from wherever they were uploaded into the org's
   Filebase account by gateway export and import
2. regenerates `index.json` on `main`
3. repoints the IPNS name `elephant-atlas`
   (`k51qzi5uqu5dhzmj1jtn06idud425ozwdjjjn4eu7q01g2t814h7rw4du0nd04`) at it

A large county takes 50–100 minutes; failed copies are retried hourly. The county counts as
published only once IPNS points at the new index.

If a root cannot be fetched at merge time, the merge is **reverted automatically and an
issue is opened**. Treat that as "the archive was not available": re-upload to a node
whose gateway serves the root, confirm the readback, and open a new PR.

Consumers read global Atlas IPNS
`k51qzi5uqu5dhzmj1jtn06idud425ozwdjjjn4eu7q01g2t814h7rw4du0nd04`.
Do not configure a county-specific public pointer.

### Verify the merged global index

After merge:

1. Resolve the global Atlas IPNS through the configured gateway order.
2. Hash the returned index bytes and record the accepted index CID.
3. Confirm the county page and every merged data-group entry appear.
4. Run Elephant MCP 2.0 sync (`npx -y @elephant-xyz/mcp@2 sync`).
5. Call `listAtlasCounties`, then `getAtlasDatasetInfo` with explicit `state`,
   `county`, and `dataGroup`.

A merged PR without global-IPNS and synchronized-MCP evidence is not a completed
publication.

## Facts the design depends on

- **Kubo RPC `dag/import` is the one transport.** Filebase (`https://rpc.filebase.io`, bearer
  token = base64 of `ACCESS_KEY:SECRET_KEY:BUCKET`), a local kubo, and any other provider that
  speaks Kubo RPC accept the same call and return the same response. No S3 client is needed.
- **Roots are discoverable; children are reachable through them.** Filebase announces the
  root to the network and serves every inner block on its public gateway, by CID or by path
  from the root. A dedicated Filebase gateway answers bare-CID requests only for the object's
  root; use paths from the root there. Public third-party gateways and raw IPFS nodes cannot
  find inner blocks by bare CID because the provider does not announce them. Consumers start
  from the root.
- **One request fetches a whole subtree.** `GET <gateway>/ipfs/<root>?format=car` returns the
  index, every shard, and every property block beneath, verifiable offline with
  `ipfs dag import`. A property's own data-group root fetched the same way returns just that
  property.
- **Billing follows object bytes, not block count.** A CAR import is one object and one pin.
  The per-file cost that broke the earlier Pinata setup does not apply.
- **Validation is offline.** `validate <county>-<group>.car` resolves every link from inside
  the archive; a missing block is an error, never a network fetch.
- **Atlas fetches by root CID from public gateways, or the `car` file when the page has
  one.** A pinned root block resolves quickly, but a whole archive does not: a provider
  serves the cold blocks of an imported DAG one by one, so a large archive (millions of
  blocks, several GB) can take hours by root, longer than the `validate` job may run. The
  same archive as one file (`car`) downloads as one resumable stream. Upload to any IPFS pinning provider, or to a node that stays online and publicly
  reachable until the Atlas merge; Atlas copies the archive onto the org account on
  merge. Filebase through `--api https://rpc.filebase.io` is the worked example because
  `upload` already targets it. A local kubo behind NAT that goes offline before the merge
  cannot be registered.

## CLI requirements

- Propose the experimental Elephant CLI 2 first
  ([`migrate-elephant-cli-v2`](../../migrate-elephant-cli-v2/SKILL.md)): a binary per
  platform from the `build-<commit>` pre-releases of the `v2` branch, no Node. Every
  command of this sequence keeps its name and options. Four things differ: `hash` packs
  each data group into one block (with `--linked` the county CAR is the file 1.x writes),
  no `.env` file is loaded (export `FILEBASE_*` and the other variables), exit `1` means
  the input failed and `2` that the command could not run, and the tables root is not the
  one 1.x computes for the same archive, so one CLI hashes, exports, uploads and registers
  a data group. When the user declines, use 1.x as follows; a 1.x from before packed data
  groups writes linked archives only and cannot validate a packed one.
- Install the Elephant CLI from GitHub `main`: `npm i github:elephant-xyz/elephant-cli#main`
  (or run it with `npx --package=github:elephant-xyz/elephant-cli#main elephant-cli`).
  The npm release workflow is failing, so the registry package lacks batch input,
  `--output-car`, CAR upload, CAR validation, `export-tables`, and its `--atlas-page` option (PRs 244 through 251). Record the
  installed commit in the run evidence.
- The CLI reads the lexicon manifest from `https://lexicon.elephant.xyz/api/manifest`
  (`ELEPHANT_SCHEMA_MANIFEST_URL` overrides) and fetches schemas from
  `https://ipfs.filebase.io` first, then Pinata's gateway, then the public gateways
  (`ELEPHANT_IPFS_GATEWAYS` overrides, comma-separated origins). The ipfs.io family
  rate-limits shared runners; a local kubo gateway in that list is the most robust option.
- Upload environment: `IPFS_API`, `IPFS_API_TOKEN`, `ELEPHANT_CAR_GATEWAY` (origin, no
  trailing slash), or the three `FILEBASE_*` variables. `--timeout` bounds the gateway
  readback, not the upload.
- `gh` authenticated against an account with write access to `elephant-xyz/atlas`.
- Node 20+ for the CLI; the bundled runtime needs 22.18+.

## Evidence to keep per run, per group

- `<county>-<group>-errors.csv` empty of data rows, or the list of transform fixes that
  emptied it
- `<county>-<group>-hash.csv` and the printed `CAR written` line
- `<county>-<group>-car-errors.csv` empty, and the six per-check counts from the summary
- the archive upload summary, plus the gateway URL that served the root
- the `pin/ls` answers (or `Pinning-Status: pinned`) for the archive and tables roots
- the `car` CID, its `pin/ls` answer, and the gateway URL whose first 64 KiB matched
- the printed `Tables written` line, the tables export summary, and the tables root
- the tables upload summary, plus the gateway URL that served the tables root
- the four Atlas page values (`cid`, `schema`, `tables`, `car`) for the group, the Atlas PR URL,
  the `validate` check state, and whether it merged (or the revert issue URL)
- the CLI commit, the layout (packed or linked, and the `not_packed` count of a packed
  run) and the manifest URL used

## Property-list runs

For a supplied list of properties across counties (for example the Open Door set): split the
list by county, build one `seed.csv` per county, run capture and transform for those rows
only, then steps 1 through 6 per county per group, and one Atlas PR per county. Each county
yields its own page; each group its own archive, root, and tables root. Do not merge
counties into one archive; the index is a county index.

## Known limits and out of scope

- The county index does not yet record the county key or the lexicon manifest CID. Record
  both in the run evidence until the CLI carries them.
- A raw IPFS node cannot discover inner blocks from the network. Consumers that need that
  must pin the archive on a node they control.
- Reconciliation and enrichment may produce working Parquet, coverage, ledger, or manifest
  files. Never register, upload, or serve those intermediates; publish only from validated
  group directories.
