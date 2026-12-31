#!/usr/bin/env python3
"""Extract GPU data/config for gpu-compare-rebuild.

Read-only on source (~/workspace/github-review/gpu-compare). Writes only:
  assets/js/config.js
  assets/js/data.js
Never prints the anonKey to stdout/stderr/logs.
"""
import glob
import json
import os
import re
import sys
import time
import urllib.request
from collections import Counter

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_ROOT = os.path.dirname(HERE)
SRC_DIR = os.path.abspath(os.path.join(OUT_ROOT, "..", "gpu-compare"))
SRC_HTML = os.path.join(SRC_DIR, "index.html")
BACKUP_DIR = os.path.join(SRC_DIR, "backups")
JS_DIR = os.path.join(OUT_ROOT, "assets", "js")

FIELDS = [
    "id", "vendor", "name", "arch", "type", "vram", "bandwidth",
    "interconnect", "tdp", "fp16", "gpu_count", "chassis", "notes",
    "category", "class", "year",
]
SNAPSHOT_DATE = "2026-12-31"
TIMEOUT = 30
MAX_RETRIES = 3  # retries after the first attempt


def die(msg):
    # msg must never contain key material
    sys.stderr.write("ERROR: %s\n" % msg)
    sys.exit(1)


def parse_source(html):
    """Return (old_default_list, url, anon_key)."""
    m = re.search(r"const DEFAULT_DATA\s*=\s*(\[.*?\n\s*\]);", html, re.S)
    if not m:
        die("DEFAULT_DATA array not found in source index.html")
    try:
        old_data = json.loads(m.group(1))
    except json.JSONDecodeError as e:
        die("DEFAULT_DATA JSON parse failed: %s" % e)
    d = re.search(
        r"const defaults\s*=\s*\{\s*url:\s*'([^']+)'\s*,\s*anonKey:\s*'([^']+)'\s*\}",
        html,
    )
    if not d:
        die("defaults block (url/anonKey) not found in source index.html")
    return old_data, d.group(1), d.group(2)


def fetch_live(url, key):
    """GET {url}/rest/v1/gpus?select=*&order=id.asc with retries. Returns list or None."""
    endpoint = url.rstrip("/") + "/rest/v1/gpus?select=*&order=id.asc"
    headers = {
        "apikey": key,
        "Authorization": "Bearer " + key,
        "Accept": "application/json",
    }
    last_err = ""
    for attempt in range(1, MAX_RETRIES + 2):  # 1 initial + up to MAX_RETRIES retries
        req = urllib.request.Request(endpoint, headers=headers, method="GET")
        try:
            with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
                body = resp.read().decode("utf-8")
            data = json.loads(body)
            if not isinstance(data, list):
                raise ValueError("response is not a JSON array")
            return data
        except Exception as e:  # noqa: BLE001 - report type/status only, never headers
            code = getattr(e, "code", None)
            last_err = "%s%s" % (type(e).__name__, (" HTTP %s" % code) if code else "")
            if attempt <= MAX_RETRIES:
                time.sleep(min(2 * attempt, 5))
    sys.stderr.write("live fetch failed after %d attempts (%s); falling back to backup\n"
                     % (MAX_RETRIES + 1, last_err))
    return None


def load_latest_backup():
    files = sorted(glob.glob(os.path.join(BACKUP_DIR, "backup-*.json")))
    if not files:
        die("no backups/backup-*.json available for fallback")
    latest = files[-1]
    with open(latest, "r", encoding="utf-8") as f:
        data = json.load(f)
    if isinstance(data, dict):
        for k in ("data", "rows", "records", "gpus"):
            if isinstance(data.get(k), list):
                data = data[k]
                break
    if not isinstance(data, list):
        die("latest backup is not a JSON array: %s" % os.path.basename(latest))
    return data, os.path.basename(latest)


def normalize_class(v):
    v = "" if v is None else str(v)
    return "超节点" if v == "Supernode" else v


def clean_record(rec):
    out = {}
    for f in FIELDS:
        v = rec.get(f, "")
        if f == "id":
            try:
                out[f] = int(v)
            except (TypeError, ValueError):
                out[f] = v
            continue
        if v is None:
            v = ""
        elif not isinstance(v, str):
            v = str(v)
        if f == "class":
            v = normalize_class(v)
        out[f] = v
    return out


def class_counts(rows):
    return dict(sorted(Counter(r.get("class") or "" for r in rows).items()))


def category_counts(rows):
    return dict(sorted(Counter(r.get("category") or "" for r in rows).items()))


def write_js(path, content):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(content)


def main():
    with open(SRC_HTML, "r", encoding="utf-8") as f:
        html = f.read()
    old_data, url, key = parse_source(html)

    live = fetch_live(url, key)
    if live is not None:
        rows_raw = live
        source = "live"
        backup_name = None
    else:
        rows_raw, backup_name = load_latest_backup()
        source = "backup:" + backup_name

    # order by id asc (REST already ordered; backup may not be)
    try:
        rows_raw = sorted(rows_raw, key=lambda r: int(r.get("id")))
    except (TypeError, ValueError):
        pass
    rows = [clean_record(r) for r in rows_raw]

    # latest backup count for reconciliation
    backup_rows, latest_backup_name = (rows_raw, backup_name) if backup_name else (None, None)
    if backup_rows is None:
        try:
            backup_rows, latest_backup_name = load_latest_backup()
        except SystemExit:
            backup_rows, latest_backup_name = [], None

    # ---- write assets/js/config.js (key verbatim, never logged) ----
    config_obj = {
        "supabaseUrl": url,
        "supabaseAnonKey": key,
        "table": "gpus",
        "rpcVerify": "verify_password",
        "rpcChange": "change_password",
    }
    config_js = (
        "// GENERATED by tools/extract-data.py — do not edit by hand.\n"
        "window.GPU_CONFIG = " + json.dumps(config_obj, ensure_ascii=False, indent=2) + ";\n"
    )
    config_path = os.path.join(JS_DIR, "config.js")
    write_js(config_path, config_js)

    # ---- write assets/js/data.js ----
    meta = {
        "total": len(rows),
        "byClass": class_counts(rows),
        "byCategory": category_counts(rows),
        "source": source,
        "snapshotDate": SNAPSHOT_DATE,
        "oldDefaultTotal": len(old_data),
    }
    data_js = (
        "// GENERATED by tools/extract-data.py — do not edit by hand.\n"
        "window.GPU_FALLBACK_DATA = " + json.dumps(rows, ensure_ascii=False, indent=1) + ";\n"
        "window.GPU_DATA_META = " + json.dumps(meta, ensure_ascii=False, indent=2) + ";\n"
    )
    data_path = os.path.join(JS_DIR, "data.js")
    write_js(data_path, data_js)

    # ---- reconciliation report (no key) ----
    old_ids = set(r.get("id") for r in old_data)
    live_ids = set(r.get("id") for r in rows)
    backup_ids = set(r.get("id") for r in (backup_rows or []))
    old_class = Counter(r.get("class") for r in old_data)

    print("== reconciliation ==")
    print("oldDefault: total=%d byClass=%s byCategory=%s" % (
        len(old_data), dict(sorted(old_class.items())), category_counts(old_data)))
    print("live/final: total=%d byClass=%s byCategory=%s" % (
        len(rows), meta["byClass"], meta["byCategory"]))
    print("backupLatest: file=%s total=%d byClass=%s" % (
        latest_backup_name, len(backup_rows or []), class_counts(backup_rows or [])))
    print("ids: live==backup: %s (live=%d backup=%d) | oldDefault subset of live: %s (old=%d)" % (
        live_ids == backup_ids, len(live_ids), len(backup_ids),
        old_ids.issubset(live_ids), len(old_ids)))
    if live_ids != backup_ids:
        print("  live-only ids: %s" % sorted(live_ids - backup_ids))
        print("  backup-only ids: %s" % sorted(backup_ids - live_ids))
    print("source: %s" % source)
    print("config.js: %s (%d bytes)" % (os.path.relpath(config_path, OUT_ROOT), os.path.getsize(config_path)))
    print("data.js:   %s (%d bytes)" % (os.path.relpath(data_path, OUT_ROOT), os.path.getsize(data_path)))


if __name__ == "__main__":
    main()
