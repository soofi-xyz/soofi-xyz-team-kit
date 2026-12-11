import csv
import hashlib
import json
import os
import re
import shutil
import subprocess
import time
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path


RUN_ID = os.environ["RUN_ID"]
RUN_DATE = os.environ.get("RUN_DATE", "2026-09-18")
SOURCE_URI = os.environ["SOURCE_URI"].rstrip("/") + "/"
DEST_ROOT = os.environ["DEST_ROOT"].rstrip("/")
LCID_URI = os.environ["LCID_URI"]
SOLVER_SCRIPT_URI = os.environ["SOLVER_SCRIPT_URI"]
HOUR_CAPACITIES = {
    int(hour): int(capacity)
    for hour, capacity in json.loads(
        os.environ["HOUR_CAPACITIES_JSON"]
    ).items()
}
SELECTED_HOURS = tuple(sorted(HOUR_CAPACITIES))
# Backup campaigns: rows sit under window=fixed (legal only in their hour) or
# window=flex (dialable in every later staffed hour of the lane until it closes).
CALL_WINDOWS = frozenset({"fixed", "flex"})
LOCAL_DIALTIME_HOURS = frozenset(range(8, 21))
PROHIBITED_PHONE_AREA_CODES = frozenset({"787", "939"})
ROOT = Path(f"/var/tmp/normal-daily-live-primary-zip-{RUN_ID}")
SOURCE_DIR = ROOT / "source"
PUBLISH_DIR = ROOT / "publish"
OUTPUT_DIR = PUBLISH_DIR / "integrate-ready"
AUDIT_DIR = PUBLISH_DIR / "audit" / "zip-correction"


def run(*args, capture=False, env=None, input_text=None):
    return subprocess.run(
        args,
        check=True,
        text=True,
        capture_output=capture,
        env=env,
        input=input_text,
    )


def digits(value):
    return re.sub(r"[^0-9]", "", str(value or ""))


def zip5(value):
    normalized = digits(value)
    return normalized[:5] if len(normalized) >= 5 else ""


def sha256_path(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def digest_ids(values):
    ordered = sorted(values, key=lambda value: (int(value), len(value), value))
    return hashlib.sha256(("\n".join(ordered) + "\n").encode()).hexdigest()


def active_mapping_offset(row, dst_active):
    observes_dst = str(row.get("dstObserved") or "").strip() == "1"
    raw = (
        row.get("gmtOffsetDST")
        if dst_active and observes_dst
        else row.get("gmtOffset")
    )
    if raw in (None, ""):
        raw = row.get("gmtOffset")
    try:
        return int(raw)
    except (TypeError, ValueError):
        return None


def scheduler_allowed_hours(candidate_offsets, scheduled_gmt_offset):
    if not candidate_offsets:
        return frozenset()
    return frozenset(
        hour
        for hour in SELECTED_HOURS
        if all(
            ((hour + offset - scheduled_gmt_offset) % 24)
            in LOCAL_DIALTIME_HOURS
            for offset in candidate_offsets
        )
    )


if set(HOUR_CAPACITIES) != set(SELECTED_HOURS):
    raise RuntimeError(
        f"capacity hours {sorted(HOUR_CAPACITIES)} != "
        f"selected hours {list(SELECTED_HOURS)}"
    )
if any(capacity <= 0 for capacity in HOUR_CAPACITIES.values()):
    raise RuntimeError("all hour capacities must be positive")

if ROOT.exists():
    shutil.rmtree(ROOT)
for group in ("daily",):
    (SOURCE_DIR / group).mkdir(parents=True)
    (OUTPUT_DIR / group / "scheduled_calls").mkdir(parents=True)
    (AUDIT_DIR / group).mkdir(parents=True)

run(
    "aws",
    "s3",
    "sync",
    SOURCE_URI,
    str(SOURCE_DIR / "daily"),
    "--only-show-errors",
)
run(
    "aws",
    "s3",
    "cp",
    LCID_URI,
    str(ROOT / "lcid.csv"),
    "--only-show-errors",
)

source_records = {"daily": []}
all_source_ids = set()
ordinal = 0
for group in ("daily",):
    indexed_files = []
    for path in (SOURCE_DIR / group).rglob("*.csv"):
        hour_match = re.search(r"(?:^|/)hour=(\d+)(?:/|$)", str(path))
        priority_match = re.search(
            r"(?:^|/)priority=(\d+)(?:/|$)", str(path)
        )
        if not hour_match or not priority_match:
            raise RuntimeError(f"missing hour/priority partition: {path}")
        window_match = re.search(r"(?:^|/)window=([^/]+)(?:/|$)", str(path))
        window = window_match.group(1) if window_match else None
        if window is not None and window not in CALL_WINDOWS:
            raise RuntimeError(f"unknown call window {window!r}: {path}")
        indexed_files.append(
            (
                int(hour_match.group(1)),
                int(priority_match.group(1)),
                window or "",
                str(path),
                path,
            )
        )
    if not indexed_files:
        raise RuntimeError(f"no Solver output files found for {group}")
    if len({bool(window) for _, _, window, _, _ in indexed_files}) != 1:
        raise RuntimeError(f"{group} mixes window= and plain partitions")
    for hour, priority, window, _, path in sorted(indexed_files):
        if hour not in SELECTED_HOURS:
            raise RuntimeError(f"unexpected Solver hour {hour}")
        with path.open(newline="", encoding="utf-8") as handle:
            for source_row_ordinal, row in enumerate(csv.reader(handle)):
                if len(row) != 13:
                    raise RuntimeError(
                        f"{path} row {source_row_ordinal} has "
                        f"{len(row)} columns"
                    )
                debt_id = row[0].strip()
                if not debt_id.isdigit() or debt_id in all_source_ids:
                    raise RuntimeError(
                        f"invalid, duplicate, or cross-group debt {debt_id!r}"
                    )
                all_source_ids.add(debt_id)
                source_records[group].append(
                    {
                        "group": group,
                        "source_hour": hour,
                        "source_priority": priority,
                        "window": window or None,
                        "source_file": str(
                            path.relative_to(SOURCE_DIR / group)
                        ),
                        "source_file_ordinal": source_row_ordinal,
                        "global_ordinal": ordinal,
                        "row": row,
                        "debt_id": debt_id,
                    }
                )
                ordinal += 1

debt_path = ROOT / "scheduled-debt-ids.txt"
debt_path.write_text(
    "\n".join(
        sorted(all_source_ids, key=lambda value: (int(value), value))
    )
    + "\n",
    encoding="utf-8",
)

secret = json.loads(
    run(
        "aws",
        "secretsmanager",
        "get-secret-value",
        "--region",
        "us-east-2",
        "--secret-id",
        "prod/interprose/endpoint/privatelink",
        "--query",
        "SecretString",
        "--output",
        "text",
        capture=True,
    ).stdout
)
connection = (
    f"host={secret['host']} port={secret.get('port', 5432)} "
    f"user={secret['username']} dbname={secret['database']} "
    "sslmode=require connect_timeout=15"
)
psql_env = os.environ.copy()
psql_env["PGPASSWORD"] = secret["password"]
live_path = ROOT / "live-primary-demographics.csv"
sql = f"""
SET statement_timeout = '180min';
SET lock_timeout = '10s';
SET enable_hashjoin = off;
SET enable_mergejoin = off;
CREATE TEMP TABLE audit_debts(debt_id bigint PRIMARY KEY);
\\copy audit_debts(debt_id) FROM '{debt_path}' WITH (FORMAT csv)
ANALYZE audit_debts;
BEGIN;
SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY;
\\pset format csv
\\pset tuples_only off
\\o '{live_path}'
SELECT
  audit.debt_id::text AS debt_id,
  COALESCE(demographic.demographic_id::text, '') AS demographic_id,
  COALESCE(demographic.demographic_type, '') AS demographic_type,
  COALESCE(demographic.zip, '') AS zip
FROM audit_debts audit
LEFT JOIN LATERAL (
  SELECT demographic_id, demographic_type, zip
  FROM spring.demographic demographic
  WHERE demographic.debt_id = audit.debt_id
    AND UPPER(BTRIM(COALESCE(demographic.demographic_type, ''))) = 'PRIMARY'
  ORDER BY demographic.demographic_id
) demographic ON true
ORDER BY audit.debt_id, demographic.demographic_id;
\\o
\o '{AUDIT_DIR / "interprose-transaction.csv"}'
SELECT
  transaction_timestamp() AT TIME ZONE 'UTC' AS transaction_timestamp_utc,
  txid_current_snapshot()::text AS postgres_snapshot_id,
  current_setting('transaction_isolation') AS transaction_isolation,
  current_setting('transaction_read_only') AS transaction_read_only;
\o
COMMIT;
"""
run(
    "psql",
    connection,
    "-X",
    "-v",
    "ON_ERROR_STOP=1",
    env=psql_env,
    input_text=sql,
)

primary_info = {}
with live_path.open(newline="", encoding="utf-8") as handle:
    for row in csv.DictReader(handle):
        debt_id = (row.get("debt_id") or "").strip()
        if debt_id not in all_source_ids:
            raise RuntimeError(f"unexpected Interprose debt {debt_id!r}")
        info = primary_info.setdefault(
            debt_id,
            {"row_count": 0, "zips": set(), "invalid_zip": False},
        )
        demographic_id = (row.get("demographic_id") or "").strip()
        if not demographic_id:
            continue
        info["row_count"] += 1
        normalized_zip = zip5(row.get("zip"))
        if normalized_zip:
            info["zips"].add(normalized_zip)
        else:
            info["invalid_zip"] = True
if set(primary_info) != all_source_ids:
    raise RuntimeError(
        f"Interprose query coverage {len(primary_info)} != "
        f"{len(all_source_ids)}"
    )

original_tz = os.environ.get("TZ")
os.environ["TZ"] = "America/New_York"
time.tzset()
run_date_noon_epoch = time.mktime(
    time.strptime(RUN_DATE + " 12:00:00", "%Y-%m-%d %H:%M:%S")
)
run_date_noon_ny = time.localtime(run_date_noon_epoch)
scheduled_gmt_offset = int(run_date_noon_ny.tm_gmtoff // 3600)
dst_active = run_date_noon_ny.tm_isdst > 0
if original_tz is None:
    os.environ.pop("TZ", None)
else:
    os.environ["TZ"] = original_tz
time.tzset()

zip_offsets = defaultdict(set)
phone_offsets = defaultdict(set)
with (ROOT / "lcid.csv").open(newline="", encoding="utf-8-sig") as handle:
    for row in csv.DictReader(handle):
        offset = active_mapping_offset(row, dst_active)
        if offset is None:
            continue
        postal_code = zip5(row.get("zipCode"))
        npanxx = digits(row.get("npanxx"))[:6]
        if postal_code:
            zip_offsets[postal_code].add(offset)
        if len(npanxx) == 6:
            phone_offsets[npanxx].add(offset)

queried_at = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
group_summaries = {}
all_final_ids = set()

audit_fields = [
    "debt_id",
    "source_hour",
    "source_priority",
    "window",
    "source_global_ordinal",
    "source_file",
    "source_file_ordinal",
    "source_zip5",
    "live_interprose_primary_zip5",
    "live_primary_row_count",
    "postal_candidate_gmt_offsets",
    "phone_candidate_gmt_offsets",
    "legal_hours_after_live_zip_and_phone",
    "classification",
    "destination_hour",
    "destination_priority",
    "queried_at_utc",
]

for group in ("daily",):
    records = source_records[group]
    classified = []
    source_counts = Counter()
    for record in records:
        source_counts[
            (record["source_hour"], record["source_priority"])
        ] += 1
        row = record["row"]
        info = primary_info[record["debt_id"]]
        live_zip = ""
        postal_candidates = []
        phone_candidates = []
        legal_hours = frozenset()
        if info["row_count"] == 0:
            classification = "excluded_missing_live_primary"
        elif info["invalid_zip"]:
            classification = "excluded_invalid_live_primary_zip"
        elif len(info["zips"]) != 1:
            classification = "excluded_conflicting_live_primary_zip"
        else:
            live_zip = next(iter(info["zips"]))
            postal_candidates = sorted(zip_offsets.get(live_zip, set()))
            phone = digits(row[4])
            npanxx = phone[:6] if len(phone) >= 6 else ""
            phone_candidates = sorted(phone_offsets.get(npanxx, set()))
            postal_hours = scheduler_allowed_hours(
                postal_candidates, scheduled_gmt_offset
            )
            if phone[:3] in PROHIBITED_PHONE_AREA_CODES:
                legal_hours = frozenset()
            elif phone_candidates:
                legal_hours = postal_hours & scheduler_allowed_hours(
                    phone_candidates, scheduled_gmt_offset
                )
            else:
                legal_hours = postal_hours
            if not postal_candidates:
                classification = "excluded_unmapped_live_primary_zip"
            elif not legal_hours:
                classification = "excluded_no_legal_hours"
            elif record["window"] == "flex" and not {
                hour for hour in SELECTED_HOURS if hour >= record["source_hour"]
            } <= legal_hours:
                classification = "excluded_flex_window_not_legal"
            elif record["source_hour"] in legal_hours:
                classification = (
                    "unchanged"
                    if zip5(row[3]) == live_zip
                    else "zip_corrected_in_place"
                )
            else:
                classification = "pending_reschedule"

        record.update(
            {
                "source_zip": zip5(row[3]),
                "live_zip": live_zip,
                "primary_row_count": info["row_count"],
                "postal_candidates": postal_candidates,
                "phone_candidates": phone_candidates,
                "legal_hours": legal_hours,
                "classification": classification,
                "destination_hour": (
                    record["source_hour"]
                    if classification
                    in {"unchanged", "zip_corrected_in_place"}
                    else None
                ),
                "destination_priority": (
                    record["source_priority"]
                    if classification
                    in {"unchanged", "zip_corrected_in_place"}
                    else None
                ),
            }
        )
        classified.append(record)

    held_counts = Counter(
        record["destination_hour"]
        for record in classified
        if record["destination_hour"] is not None
    )
    for hour in SELECTED_HOURS:
        if held_counts[hour] > HOUR_CAPACITIES[hour]:
            raise RuntimeError(
                f"{group} held count exceeds capacity at hour {hour}"
            )
    remaining = {
        hour: HOUR_CAPACITIES[hour] - held_counts[hour]
        for hour in SELECTED_HOURS
    }
    pending = sorted(
        (
            record
            for record in classified
            if record["classification"] == "pending_reschedule"
        ),
        key=lambda record: (
            record["source_priority"],
            record["global_ordinal"],
        ),
    )
    for record in pending:
        candidates = sorted(
            record["legal_hours"],
            key=lambda hour: (
                abs(hour - record["source_hour"]),
                hour,
            ),
        )
        destination_hour = next(
            (hour for hour in candidates if remaining[hour] > 0),
            None,
        )
        if destination_hour is None:
            record["classification"] = "excluded_no_capacity"
            continue
        remaining[destination_hour] -= 1
        record["classification"] = "rescheduled"
        record["destination_hour"] = destination_hour
        record["destination_priority"] = record["source_priority"]

    classification_counts = Counter(
        record["classification"] for record in classified
    )
    final_records = [
        record
        for record in classified
        if record["destination_hour"] is not None
    ]
    final_ids = {record["debt_id"] for record in final_records}
    if len(final_ids) != len(final_records):
        raise RuntimeError(f"{group} final debt IDs are not unique")
    if final_ids & all_final_ids:
        raise RuntimeError(f"{group} overlaps another final group")
    all_final_ids.update(final_ids)

    audit_path = AUDIT_DIR / group / "row-audit.csv"
    changed_path = AUDIT_DIR / group / "zip-mismatches.csv"
    rescheduled_path = AUDIT_DIR / group / "rescheduled.csv"
    excluded_path = AUDIT_DIR / group / "excluded.csv"
    handles = [
        audit_path.open("w", newline="", encoding="utf-8"),
        changed_path.open("w", newline="", encoding="utf-8"),
        rescheduled_path.open("w", newline="", encoding="utf-8"),
        excluded_path.open("w", newline="", encoding="utf-8"),
    ]
    writers = [
        csv.DictWriter(
            handle, fieldnames=audit_fields, lineterminator="\n"
        )
        for handle in handles
    ]
    for writer in writers:
        writer.writeheader()
    try:
        for record in classified:
            audit_row = {
                "debt_id": record["debt_id"],
                "source_hour": record["source_hour"],
                "source_priority": record["source_priority"],
                "window": record["window"] or "",
                "source_global_ordinal": record["global_ordinal"],
                "source_file": record["source_file"],
                "source_file_ordinal": record["source_file_ordinal"],
                "source_zip5": record["source_zip"],
                "live_interprose_primary_zip5": record["live_zip"],
                "live_primary_row_count": record["primary_row_count"],
                "postal_candidate_gmt_offsets": json.dumps(
                    record["postal_candidates"], separators=(",", ":")
                ),
                "phone_candidate_gmt_offsets": json.dumps(
                    record["phone_candidates"], separators=(",", ":")
                ),
                "legal_hours_after_live_zip_and_phone": json.dumps(
                    sorted(record["legal_hours"]), separators=(",", ":")
                ),
                "classification": record["classification"],
                "destination_hour": (
                    record["destination_hour"]
                    if record["destination_hour"] is not None
                    else ""
                ),
                "destination_priority": (
                    record["destination_priority"]
                    if record["destination_priority"] is not None
                    else ""
                ),
                "queried_at_utc": queried_at,
            }
            writers[0].writerow(audit_row)
            if record["live_zip"] and record["source_zip"] != record["live_zip"]:
                writers[1].writerow(audit_row)
            if record["classification"] == "rescheduled":
                writers[2].writerow(audit_row)
            if record["destination_hour"] is None:
                writers[3].writerow(audit_row)
    finally:
        for handle in handles:
            handle.close()

    destination_counts = Counter()
    partitions = defaultdict(list)
    for record in final_records:
        row = list(record["row"])
        row[3] = record["live_zip"]
        if len(row) != 13:
            raise RuntimeError("corrected output row does not have 13 columns")
        key = (
            record["destination_hour"],
            record["destination_priority"],
            record["window"] or "",
        )
        partitions[key].append((record["global_ordinal"], row))
        destination_counts[key] += 1
    output_files = []
    for (hour, priority, window), rows in sorted(partitions.items()):
        output_path = (
            OUTPUT_DIR
            / group
            / "scheduled_calls"
            / f"hour={hour}"
            / f"priority={priority}"
        )
        if window:
            output_path = output_path / f"window={window}"
        output_path = output_path / "part-00000.csv"
        output_path.parent.mkdir(parents=True, exist_ok=True)
        with output_path.open("w", newline="", encoding="utf-8") as handle:
            writer = csv.writer(handle, lineterminator="\n")
            writer.writerows(row for _, row in sorted(rows))
        output_files.append(
            {
                "relative_path": str(output_path.relative_to(PUBLISH_DIR)),
                "row_count": len(rows),
                "sha256": sha256_path(output_path),
            }
        )

    destination_hour_counts = {
        str(hour): sum(
            count
            for (candidate_hour, _, _), count in destination_counts.items()
            if candidate_hour == hour
        )
        for hour in SELECTED_HOURS
    }
    if any(
        destination_hour_counts[str(hour)] > HOUR_CAPACITIES[hour]
        for hour in SELECTED_HOURS
    ):
        raise RuntimeError(f"{group} destination capacity exceeded")
    if len(records) != len(final_records) + sum(
        count
        for classification, count in classification_counts.items()
        if classification.startswith("excluded_")
    ):
        raise RuntimeError(f"{group} classifications do not reconcile")

    group_summaries[group] = {
        "source_rows": len(records),
        "source_unique_debts": len(records),
        "source_debt_ids_sha256": digest_ids(
            record["debt_id"] for record in records
        ),
        "final_rows": len(final_records),
        "final_unique_debts": len(final_ids),
        "final_debt_ids_sha256": digest_ids(final_ids),
        "zip_mismatch_rows": sum(
            bool(record["live_zip"])
            and record["source_zip"] != record["live_zip"]
            for record in classified
        ),
        "rescheduled_rows": classification_counts["rescheduled"],
        "excluded_rows": sum(
            count
            for classification, count in classification_counts.items()
            if classification.startswith("excluded_")
        ),
        "classification_counts": dict(sorted(classification_counts.items())),
        "source_counts_by_hour_priority": {
            f"{hour}:{priority}": count
            for (hour, priority), count in sorted(source_counts.items())
        },
        "destination_counts_by_hour_priority": {
            ":".join(str(part) for part in key if part != ""): count
            for key, count in sorted(destination_counts.items())
        },
        "destination_counts_by_hour": destination_hour_counts,
        "output_files": output_files,
        "integrate_ready_s3_uri": (
            f"{DEST_ROOT}/integrate-ready/{group}/scheduled_calls/"
        ),
    }

source_total = sum(
    summary["source_rows"] for summary in group_summaries.values()
)
final_total = sum(
    summary["final_rows"] for summary in group_summaries.values()
)
excluded_total = sum(
    summary["excluded_rows"] for summary in group_summaries.values()
)
if source_total != final_total + excluded_total:
    raise RuntimeError("combined ZIP correction counts do not reconcile")

manifest = {
    "manifest_version": "normal-daily-live-primary-zip-correction-v1",
    "run_id": RUN_ID,
    "run_date": RUN_DATE,
    "queried_at_utc": queried_at,
    "source_s3_uris": {
        "daily": SOURCE_URI,
    },
    "destination_s3_root": DEST_ROOT + "/",
    "authority": (
        "direct live production Interprose spring.demographic rows "
        "where demographic_type=PRIMARY"
    ),
    "explicit_non_authorities": [
        "Graph/Persist postal code",
        "interprose_current snapshots",
    ],
    "deployed_solver_script": {
        "s3_uri": SOLVER_SCRIPT_URI,
    },
    "deployed_lcid_mapping": {
        "s3_uri": LCID_URI,
        "sha256": sha256_path(ROOT / "lcid.csv"),
    },
    "timezone_policy": {
        "scheduler_timezone": "America/New_York",
        "scheduled_gmt_offset": scheduled_gmt_offset,
        "north_american_dst_active": dst_active,
        "local_dialtime_hours": list(range(8, 21)),
        "selected_scheduler_hours": list(SELECTED_HOURS),
        "hour_capacities": {
            str(hour): HOUR_CAPACITIES[hour] for hour in SELECTED_HOURS
        },
        "phone_overlay_semantics": (
            "intersection with ZIP hours when NPA-NXX is mapped"
        ),
        "prohibited_phone_area_codes": sorted(
            PROHIBITED_PHONE_AREA_CODES
        ),
    },
    "reallocation_policy": {
        "keep_legal_source_hour": True,
        "processing_order": (
            "source priority ascending, then original Solver global ordinal"
        ),
        "destination_preference": (
            "smallest absolute distance from source hour, earlier hour "
            "as deterministic tie-breaker"
        ),
        "priority_preserved": True,
        "call_window_preserved": True,
        "flex_rows": (
            "kept only when legal in their hour and every later lane hour; "
            "otherwise excluded, never rescheduled"
        ),
        "hour_capacities_enforced": True,
    },
    "groups": group_summaries,
    "totals": {
        "source_rows": source_total,
        "final_rows": final_total,
        "excluded_rows": excluded_total,
        "zip_mismatch_rows": sum(
            summary["zip_mismatch_rows"]
            for summary in group_summaries.values()
        ),
        "rescheduled_rows": sum(
            summary["rescheduled_rows"]
            for summary in group_summaries.values()
        ),
        "cross_group_overlap": 0,
    },
    "integrity": {
        "source_debt_ids_unique": True,
        "final_debt_ids_unique": True,
        "cross_group_overlap_zero": True,
        "every_final_row_has_13_columns": True,
        "every_final_row_zip_is_live_primary_zip5": True,
        "every_final_row_legal_for_assigned_hour": True,
        "every_destination_hour_within_capacity": True,
        "source_equals_final_plus_excluded": True,
    },
}

manifest_path = AUDIT_DIR / "zip-correction-manifest.json"
manifest_path.write_text(
    json.dumps(manifest, indent=2, sort_keys=True) + "\n",
    encoding="utf-8",
)
artifact_records = []
for path in sorted(PUBLISH_DIR.rglob("*")):
    if not path.is_file() or path.name == "artifact-manifest.json":
        continue
    artifact_records.append(
        {
            "relative_path": str(path.relative_to(PUBLISH_DIR)),
            "byte_count": path.stat().st_size,
            "sha256": sha256_path(path),
        }
    )
artifact_manifest_path = AUDIT_DIR / "artifact-manifest.json"
artifact_manifest_path.write_text(
    json.dumps(
        {
            "run_id": RUN_ID,
            "created_at_utc": queried_at,
            "artifact_count": len(artifact_records),
            "artifacts": artifact_records,
        },
        indent=2,
        sort_keys=True,
    )
    + "\n",
    encoding="utf-8",
)

run(
    "aws",
    "s3",
    "sync",
    str(PUBLISH_DIR),
    DEST_ROOT + "/",
    "--only-show-errors",
    "--sse",
    "AES256",
)
print(
    "ZIP_FINAL="
    + json.dumps(
        {
            "run_id": RUN_ID,
            "manifest_s3_uri": (
                f"{DEST_ROOT}/audit/zip-correction/"
                "zip-correction-manifest.json"
            ),
            "artifact_manifest_s3_uri": (
                f"{DEST_ROOT}/audit/zip-correction/"
                "artifact-manifest.json"
            ),
            "groups": {
                group: {
                    key: value
                    for key, value in summary.items()
                    if key
                    in {
                        "source_rows",
                        "final_rows",
                        "zip_mismatch_rows",
                        "rescheduled_rows",
                        "excluded_rows",
                        "integrate_ready_s3_uri",
                    }
                }
                for group, summary in group_summaries.items()
            },
            "totals": manifest["totals"],
        },
        separators=(",", ":"),
        sort_keys=True,
    )
)
