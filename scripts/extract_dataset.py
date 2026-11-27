"""Extract the provided Sponsor Dataset.xlsx into src/data/source.json.

Raw rows are kept exactly as delivered - including the import-retry duplicates -
so the app's analytics engine (not this script) is responsible for de-duplication,
latest-version selection and as-of filtering. Timestamps are naive IST in the
workbook; they are written as ISO 8601 with an explicit +05:30 offset.

Usage:  python scripts/extract_dataset.py
"""
import json
import math
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
XLSX = ROOT / "Sponsor Dataset.xlsx"
OUT = ROOT / "src" / "data" / "source.json"

SHEETS = {
    "event": "Event",
    "targets": "Targets",
    "brands": "Brands",
    "contacts": "Sponsor contacts",
    "campaigns": "Sponsor campaigns",
    "interactions": "Sponsor interactions",
    "qualification": "Brand qualification",
    "opportunities": "Partner opportunities",
    "opportunity_history": "Opportunity history",
    "activations": "Sponsor activations",
}


def clean(v):
    if v is None:
        return None
    if isinstance(v, float) and math.isnan(v):
        return None
    if isinstance(v, pd.Timestamp):
        return v.strftime("%Y-%m-%dT%H:%M:%S") + "+05:30"
    if hasattr(v, "item"):  # numpy scalar
        return v.item()
    return v


def main():
    book = pd.ExcelFile(XLSX)
    out = {"_meta": {"source_file": XLSX.name, "note": "Raw rows incl. import-retry duplicates; engine dedupes by stable ID."}}
    for key, sheet in SHEETS.items():
        df = pd.read_excel(book, sheet)
        rows = [{k: clean(v) for k, v in rec.items()} for rec in df.to_dict(orient="records")]
        out[key] = rows
        print(f"{key:22s} {len(rows):5d} rows")
    readme = pd.read_excel(book, "Read me")
    out["_meta"]["readme"] = [str(x) for x in readme["description"].tolist()]
    OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print("wrote", OUT, f"{OUT.stat().st_size/1024:.0f} KB")


if __name__ == "__main__":
    main()
