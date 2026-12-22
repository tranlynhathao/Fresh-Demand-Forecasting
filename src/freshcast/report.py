"""Score every run in a folder, on all days and on fully stocked days, with 95% intervals over series.

    uv run python -m freshcast.report runs/full --reference snaive

Fully stocked days (no stockout hour between 6:00 and 22:00) are the days on which recorded sales equal demand. Each
run is scored on the series, origins and days that every run forecast, so the rows compare like with like.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import pandas as pd

from .metrics import QCOLS, paired, summary

SUBSETS = {"all days": lambda p: p, "fully stocked days": lambda p: p[p["stockout_hours"] == 0]}


def load(folder: Path) -> dict[str, pd.DataFrame]:
    runs = {f.stem: pd.read_parquet(f) for f in sorted(folder.glob("*.parquet"))}
    keys = None
    for p in runs.values():
        k = set(map(tuple, p.loc[p[QCOLS].notna().all(axis=1), ["id", "origin", "date"]].to_numpy()))
        keys = k if keys is None else keys & k
    out = {}
    for name, p in runs.items():
        idx = pd.MultiIndex.from_frame(p[["id", "origin", "date"]])
        out[name] = p[idx.isin(list(keys))].reset_index(drop=True)
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("folder")
    ap.add_argument("--reference", default="snaive")
    ap.add_argument("--boot", type=int, default=1000)
    a = ap.parse_args()
    runs = load(Path(a.folder))
    result = {}
    for subset, pick in SUBSETS.items():
        result[subset] = {}
        ref = pick(runs[a.reference]) if a.reference in runs else None
        for name, p in runs.items():
            pts = pick(p)
            row = {"scores": summary(pts, a.boot)}
            if ref is not None and name != a.reference:
                row["minus_reference"] = paired(pts, ref, a.boot)
            row["series"] = int(pts["id"].nunique())
            row["points"] = int(len(pts))
            row["seconds_per_series_origin"] = float(p.groupby("origin")["seconds"].first().mean())
            result[subset][name] = row
            s = row["scores"]
            print(
                f"{subset:20s} {name:28s} WQL {s['WQL'][0]:.3f} [{s['WQL'][1]:.3f}, {s['WQL'][2]:.3f}]"
                f"  WAPE {s['WAPE'][0]:.3f}  MASE {s['MASE'][0]:.3f}  bias {s['bias'][0]:+.3f}"
                f"  cov80 {s['coverage80'][0]:.3f}"
            )
    (Path(a.folder) / "scores.json").write_text(json.dumps(result, indent=1, default=float))


if __name__ == "__main__":
    main()
