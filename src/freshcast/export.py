"""Write the data the static dashboard reads: a sample of series with their forecasts, and the scores.

    uv run python -m freshcast.export --data DATA --runs runs/full --validation runs/val --out web/data

The sample is drawn at random (seed 1) from the scored series that were forecast at every origin: half from the third
with the most stockout days, half from the rest, so that both kinds of series can be seen. Every number on the page
comes from these files.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd

from .backtest import ORIGINS
from .data import load_panel
from .latent import hourly_profiles, recover
from .metrics import QCOLS, paired, per_series, scores, summary
from .report import SUBSETS, load

MODELS = {
    "chronos3-small+latent0.25": "Chronos-3 small, recovered demand",
    "chronos3-small": "Chronos-3 small",
    "chronos3-base": "Chronos-3 base",
    "chronos3-base-nocov": "Chronos-3 base, no covariates",
    "chronos2": "Chronos-2",
    "timesfm2.5+latent0.25": "TimesFM 2.5, recovered demand",
    "timesfm2.5": "TimesFM 2.5",
    "lgbm": "LightGBM, 9 quantiles",
    "snaive": "Same day last week",
    "weekday": "Weekday quantiles, 8 weeks",
    "chronos3-base+latent": "Chronos-3 base, full recovery",
    "timesfm2.5+latent": "TimesFM 2.5, full recovery",
}
SHOWN = ["chronos3-small+latent0.25", "chronos3-small", "timesfm2.5", "lgbm", "snaive"]
BANDS = ["0.1", "0.5", "0.9"]
WINDOW_START = pd.Timestamp("2025-04-20")
END = pd.Timestamp("2025-07-20")


def r(x: float, d: int = 3) -> float | None:
    return None if x is None or not np.isfinite(x) else round(float(x), d)


def triple(v) -> list[float | None]:
    return [r(x, 4) for x in v]


def pick_series(runs: dict[str, pd.DataFrame], panel: pd.DataFrame, n: int) -> list[str]:
    p = runs["chronos3-small"]
    full = p.groupby("id")["origin"].nunique()
    ids = full[full == len(ORIGINS)].index
    w = panel[(panel["date"] >= WINDOW_START) & panel["id"].isin(ids)]
    stats = w.groupby("id").agg(out=("stockout_hours", lambda s: (s > 0).mean()), mean=("sales", "mean"))
    stats = stats[stats["mean"] > 0.3]
    top = stats["out"] >= stats["out"].quantile(2 / 3)
    rng = np.random.default_rng(1)
    a = rng.choice(stats.index[top], n // 2, replace=False)
    b = rng.choice(stats.index[~top], n - n // 2, replace=False)
    return sorted([*a, *b])


def series_payload(panel: pd.DataFrame, runs: dict[str, pd.DataFrame], sid: str) -> dict:
    s = panel[panel["id"] == sid].sort_values("date")
    ctx = s[s["date"] <= ORIGINS[-1]]
    # hourly profiles from the data up to the last origin; lost sales are shown for every day, forecast weeks included
    s = s.assign(demand=recover(s, hourly_profiles(ctx)))
    w = s[(s["date"] >= WINDOW_START) & (s["date"] <= END)]
    first = w.iloc[0]
    hours, status = [], []
    for h, st in zip(w["hours_sale"], w["hours_stock_status"], strict=True):
        ok = isinstance(h, np.ndarray)
        hours.append([r(x, 2) for x in h] if ok else None)
        status.append(int(sum(int(v) << i for i, v in enumerate(st))) if ok else None)
    lost = []
    for sale, dem, out in zip(w["sales"], w["demand"], w["stockout_hours"], strict=True):
        lost.append(r(dem - sale, 2) if out > 0 and np.isfinite(dem) else None)
    fc = {}
    for m in SHOWN:
        p = runs[m][runs[m]["id"] == sid]
        fc[m] = {
            str(o.date()): [[r(x, 2) for x in row] for row in g.sort_values("date")[BANDS].to_numpy()]
            for o, g in p.groupby("origin")
        }
    return {
        "id": sid,
        "store": int(first["store_id"]),
        "product": int(first["product_id"]),
        "city": int(first["city_id"]),
        "category": int(first["third_category_id"]),
        "start": str(WINDOW_START.date()),
        "sales": [r(x, 2) for x in w["sales"]],
        "stockout": [None if pd.isna(x) else int(x) for x in w["stockout_hours"]],
        "discount": [r(x, 2) for x in w["discount"]],
        "lost": lost,
        "hours": hours,
        "status": status,
        "fc": fc,
    }


def score_payload(runs: dict[str, pd.DataFrame], validation: dict[str, pd.DataFrame], boot: int) -> dict:
    table = []
    for m, label in MODELS.items():
        if m not in runs:
            continue
        row = {"key": m, "label": label}
        for subset, pick in SUBSETS.items():
            s = summary(pick(runs[m]), boot)
            row[subset] = {k: triple(v) for k, v in s.items()}
        table.append(row)
    recovery = {}
    for m in ["chronos3-small", "timesfm2.5"]:
        recovery[m] = {
            subset: {k: triple(v) for k, v in paired(pick(runs[m + "+latent0.25"]), pick(runs[m]), boot).items()}
            for subset, pick in SUBSETS.items()
        }
    grid = {}
    stocked = SUBSETS["fully stocked days"]
    for m in ["chronos3-small", "timesfm2.5"]:
        grid[m] = []
        for a, key in [
            (0, m),
            (0.25, m + "+latent0.25"),
            (0.5, m + "+latent0.5"),
            (0.75, m + "+latent0.75"),
            (1, m + "+latent"),
        ]:
            sc = scores(per_series(stocked(validation[key])))
            grid[m].append({"alpha": a, "WQL": r(sc["WQL"], 4), "bias": r(sc["bias"], 4)})
    by_h = {}
    for m in ["chronos3-small+latent0.25", "chronos3-small", "timesfm2.5", "lgbm", "snaive"]:
        p = stocked(runs[m])
        by_h[m] = [r(scores(per_series(p[p["h"] == h]))["WQL"], 4) for h in range(1, 8)]
    p = runs["chronos3-small"]
    return {
        "table": table,
        "recovery": recovery,
        "validation": grid,
        "by_horizon": by_h,
        "n_series": int(p["id"].nunique()),
        "n_points": int(len(p)),
        "stocked_share": r((p["stockout_hours"] == 0).mean(), 3),
        "origins": [str(o.date()) for o in ORIGINS],
        "bootstrap": boot,
        # method settings the page quotes
        "method": {
            "alpha": 0.25,
            "min_cover": 0.3,
            "profile_shrink": 10,
            "validation_weeks": 8,
            "lgbm_train_weeks": 26,
        },
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True)
    ap.add_argument("--runs", required=True)
    ap.add_argument("--validation", required=True)
    ap.add_argument("--out", default="web/data")
    ap.add_argument("--n", type=int, default=18)
    ap.add_argument("--boot", type=int, default=1000)
    a = ap.parse_args()
    runs = load(Path(a.runs))
    validation = load(Path(a.validation))
    ids = sorted(runs["chronos3-small"]["id"].unique())
    panel = load_panel(a.data, ids)
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    chosen = pick_series(runs, panel, a.n)
    series = [series_payload(panel, runs, sid) for sid in chosen]
    meta = {
        "models": {m: MODELS[m] for m in SHOWN},
        "origins": [str(o.date()) for o in ORIGINS],
        "bands": BANDS,
        "quantiles": QCOLS,
    }
    (out / "series.json").write_text(json.dumps({"meta": meta, "series": series}, separators=(",", ":")))
    (out / "scores.json").write_text(json.dumps(score_payload(runs, validation, a.boot), indent=1))
    print(len(series), "series;", (out / "series.json").stat().st_size // 1024, "KiB")


if __name__ == "__main__":
    main()
