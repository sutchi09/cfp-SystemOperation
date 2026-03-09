#!/usr/bin/env python3
"""
Build DynamoDB batch-write request JSON files from seed CSVs.

Usage:
  python3 backend/infra/testdata/build_dynamodb_seed_requests.py \
    --config backend/infra/testdata/seed_config.json
"""

from __future__ import annotations

import argparse
import csv
import json
import math
from pathlib import Path
from typing import Dict, List


ORG_STR_COLS = [
    "facilityId",
    "entityKey",
    "createdAt",
    "createdBy",
    "effectiveEnd",
    "effectiveStart",
    "entityId",
    "entityType",
    "entityTypeSortKey",
    "facilityIdValue",
    "facilityName",
    "floorId",
    "floorName",
    "lineId",
    "lineName",
    "parentKey",
    "releaseId",
    "remark",
    "source",
    "updatedAt",
    "updatedBy",
]

ORG_NUM_COLS = ["schemaVersion", "sortOrder", "version"]
ORG_BOOL_COLS = ["isActive"]

SENSOR_STR_COLS = [
    "facilityId",
    "facilitySensorId",
    "areaId",
    "areaName",
    "description",
    "deviceName",
    "facilityName",
    "floorId",
    "floorName",
    "frequency",
    "lineId",
    "lineName",
    "measurementMode",
    "modelId",
    "releaseId",
    "sensorCode",
    "sensorId",
    "sensorModel",
    "source",
    "updatedAt",
    "updatedBy",
    "validFrom",
]
SENSOR_NUM_COLS = ["schemaVersion", "version"]
SENSOR_BOOL_COLS = ["isActive"]
SENSOR_JSON_DDB_MAP_COLS = ["circuits"]

EQUIP_STR_COLS = [
    "facilityId",
    "equipmentKey",
    "equipmentId",
    "equipmentName",
    "floorId",
    "lineId",
    "lineSortKey",
    "remark",
    "createdAt",
    "createdBy",
    "updatedAt",
    "updatedBy",
    "source",
]
EQUIP_NUM_COLS = ["schemaVersion", "sortOrder", "version"]
EQUIP_BOOL_COLS = ["isActive"]


def _s(value: str) -> Dict[str, str]:
    return {"S": value}


def _n(value: str) -> Dict[str, str]:
    return {"N": value}


def _b(value: str) -> Dict[str, bool]:
    return {"BOOL": value.strip().lower() == "true"}


def _strip(value: str | None) -> str:
    return (value or "").strip()


def _load_csv(path: Path) -> List[Dict[str, str]]:
    with path.open("r", encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def _build_org_item(row: Dict[str, str]) -> Dict[str, Dict]:
    item: Dict[str, Dict] = {}
    for c in ORG_STR_COLS:
        v = _strip(row.get(c))
        if v:
            item[c] = _s(v)
    for c in ORG_NUM_COLS:
        v = _strip(row.get(c))
        if v:
            item[c] = _n(v)
    for c in ORG_BOOL_COLS:
        v = _strip(row.get(c))
        if v:
            item[c] = _b(v)
    return item


def _build_sensor_item(row: Dict[str, str]) -> Dict[str, Dict]:
    item: Dict[str, Dict] = {}
    for c in SENSOR_STR_COLS:
        v = _strip(row.get(c))
        if v:
            item[c] = _s(v)
    for c in SENSOR_NUM_COLS:
        v = _strip(row.get(c))
        if v:
            item[c] = _n(v)
    for c in SENSOR_BOOL_COLS:
        v = _strip(row.get(c))
        if v:
            item[c] = _b(v)
    for c in SENSOR_JSON_DDB_MAP_COLS:
        v = _strip(row.get(c))
        if not v:
            continue
        parsed = json.loads(v)
        if not isinstance(parsed, dict):
            raise ValueError(f"{c} must be a JSON object")
        item[c] = {"M": parsed}
    return item


def _build_equipment_item(row: Dict[str, str]) -> Dict[str, Dict]:
    item: Dict[str, Dict] = {}
    for c in EQUIP_STR_COLS:
        v = _strip(row.get(c))
        if v:
            item[c] = _s(v)
    for c in EQUIP_NUM_COLS:
        v = _strip(row.get(c))
        if v:
            item[c] = _n(v)
    for c in EQUIP_BOOL_COLS:
        v = _strip(row.get(c))
        if v:
            item[c] = _b(v)
    return item


def _chunk(items: List[Dict], n: int) -> List[List[Dict]]:
    return [items[i : i + n] for i in range(0, len(items), n)]


def _write_batch_files(table_name: str, items: List[Dict], out_dir: Path, prefix: str, chunk_size: int) -> List[Path]:
    out_dir.mkdir(parents=True, exist_ok=True)
    files: List[Path] = []
    chunks = _chunk(items, chunk_size)
    pad = len(str(max(1, len(chunks))))
    for idx, ch in enumerate(chunks, start=1):
        req = {table_name: [{"PutRequest": {"Item": x}} for x in ch]}
        out_path = out_dir / f"{prefix}-{str(idx).zfill(pad)}.json"
        out_path.write_text(json.dumps(req, ensure_ascii=False, indent=2), encoding="utf-8")
        files.append(out_path)
    return files


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", required=True, help="Path to seed_config.json")
    args = parser.parse_args()

    config_path = Path(args.config)
    cfg = json.loads(config_path.read_text(encoding="utf-8"))

    out_dir = Path(cfg["output_dir"])
    chunk_size = int(cfg.get("chunk_size", 25))
    if chunk_size < 1 or chunk_size > 25:
        raise ValueError("chunk_size must be between 1 and 25")

    org_csv = Path(cfg["org"]["csv_path"])
    org_table = cfg["org"]["table_name"]
    sensor_csv = Path(cfg["sensor"]["csv_path"])
    sensor_table = cfg["sensor"]["table_name"]
    equip_csv = Path(cfg["equipment"]["csv_path"])
    equip_table = cfg["equipment"]["table_name"]

    org_rows = _load_csv(org_csv)
    sensor_rows = _load_csv(sensor_csv)
    equip_rows = _load_csv(equip_csv)

    org_items = [_build_org_item(r) for r in org_rows]
    sensor_items = [_build_sensor_item(r) for r in sensor_rows]
    equip_items = [_build_equipment_item(r) for r in equip_rows]

    org_files = _write_batch_files(org_table, org_items, out_dir, "org-current-batch", chunk_size)
    sensor_files = _write_batch_files(sensor_table, sensor_items, out_dir, "sensor-current-batch", chunk_size)
    equip_files = _write_batch_files(equip_table, equip_items, out_dir, "org-equipment-current-batch", chunk_size)

    summary = {
        "org_rows": len(org_rows),
        "sensor_rows": len(sensor_rows),
        "equipment_rows": len(equip_rows),
        "org_batch_files": [str(p) for p in org_files],
        "sensor_batch_files": [str(p) for p in sensor_files],
        "equipment_batch_files": [str(p) for p in equip_files],
        "total_batch_files": len(org_files) + len(sensor_files) + len(equip_files),
        "max_per_batch": chunk_size,
    }
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
