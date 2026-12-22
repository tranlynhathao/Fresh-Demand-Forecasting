"""Rolling-origin backtest: forecast seven days from each origin, using only what was known on the origin.

The origins are the eight Sundays before the official evaluation week and the last day before it. Every day forecast
lies after 15 January 2025, the training cutoff Chronos-3 states, and in a dataset published after Chronos-2 and
TimesFM 2.5 were released, so the pretrained models forecast series they cannot have seen.

    uv run python -m freshcast.backtest --data /path/to/FreshRetailNet-LT --out runs --models snaive chronos3-small
"""

from __future__ import annotations

import argparse
import time
from pathlib import Path

import numpy as np
import pandas as pd

from . import baselines
from .data import KNOWN, eval_ids, load_panel
from .latent import hourly_profiles, recover
from .metrics import QCOLS

OFFICIAL = pd.Timestamp("2025-07-13")
ORIGINS = [*pd.date_range("2025-05-18", "2025-07-06", freq="7D"), OFFICIAL]
# the eight weeks before the first test origin, for choosing settings; their forecast days end on 2025-05-18
VALIDATION = list(pd.date_range("2025-03-23", "2025-05-11", freq="7D"))
HORIZON = 7


def scale(context: pd.DataFrame, target: str = "sales") -> pd.Series:
    """Mean absolute change against the same weekday a week earlier, over each series' context."""
    c = context.sort_values(["id", "date"])
    diff = c.groupby("id")[target].diff(7).abs()
    s = diff.groupby(c["id"]).mean()
    return s.where(s > 0)


def split(panel: pd.DataFrame, origin: pd.Timestamp, horizon: int = HORIZON) -> tuple[pd.DataFrame, pd.DataFrame]:
    context = panel[panel["date"] <= origin]
    end = origin + pd.Timedelta(days=horizon)
    future = panel[(panel["date"] > origin) & (panel["date"] <= end)]
    # a series is forecast only if it has history before the origin and is listed in the forecast week
    ids = set(context.loc[context["observed"], "id"]) & set(future.loc[future["observed"], "id"])
    return context[context["id"].isin(ids)], future[future["id"].isin(ids)]


def model(name: str):
    if name == "snaive":
        return lambda ctx, fut, origin, target: baselines.seasonal_naive(ctx, origin, HORIZON, target)
    if name == "weekday":
        return lambda ctx, fut, origin, target: baselines.weekday_quantiles(ctx, origin, HORIZON, target)
    from . import tsfm

    zoo = {
        "chronos3-small": lambda: tsfm.Chronos("amazon/chronos-3-small"),
        "chronos3-base": lambda: tsfm.Chronos("amazon/chronos-3-base"),
        "chronos3-base-nocov": lambda: tsfm.Chronos("amazon/chronos-3-base", covariates=False),
        "chronos3-small-nocov": lambda: tsfm.Chronos("amazon/chronos-3-small", covariates=False),
        "chronos2": lambda: tsfm.Chronos("amazon/chronos-2"),
        "timesfm2.5": lambda: tsfm.TimesFM25(),
    }
    m = zoo[name]()
    return lambda ctx, fut, origin, target: m(ctx, fut, origin, HORIZON, target)


def run(
    panel: pd.DataFrame, name: str, origins: list[pd.Timestamp], latent: bool = False, alpha: float = 1.0
) -> pd.DataFrame:
    """Forecast points for one model over all origins, joined with the truth.

    With ``latent``, the models see sales + alpha * (recovered demand - sales): alpha 1 is the full recovery, smaller
    values add only part of the estimated lost sales. Days with too little shelf time to recover stay missing.
    """
    if name == "lgbm":
        from .gbm import GBM, Matrix

        mat = Matrix(panel)
        t0 = time.perf_counter()
        gbm = GBM().fit(mat, origins[0])
        print(f"lgbm trained in {time.perf_counter() - t0:.0f}s")

        def fn(ctx, fut, origin, target):
            pred = gbm.predict(mat, origin)
            return pred[pred["id"].isin(set(ctx["id"]))]
    else:
        fn = model(name)
    parts = []
    for origin in origins:
        ctx, fut = split(panel, origin)
        target = "sales"
        if latent:
            ctx = ctx.copy()
            ctx["demand"] = ctx["sales"] + alpha * (recover(ctx, hourly_profiles(ctx)) - ctx["sales"])
            target = "demand"
        t0 = time.perf_counter()
        pred = fn(ctx, fut, origin, target)
        secs = time.perf_counter() - t0
        truth = fut[["id", "date", "sales", "stockout_hours", "observed", *KNOWN]].rename(columns={"sales": "y"})
        pts = truth.merge(pred, on=["id", "date"], how="left")
        pts["origin"] = origin
        pts["h"] = (pts["date"] - origin).dt.days
        pts = pts.join(scale(ctx).rename("scale"), on="id")
        pts["seconds"] = secs / max(1, pts["id"].nunique())
        parts.append(pts[pts["observed"]])
        print(
            f"{name}{f' (latent {alpha})' if latent else ''} {origin.date()}: {pts['id'].nunique()} series, {secs:.1f}s"
        )
    return pd.concat(parts, ignore_index=True)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True, help="folder with FreshRetailNet-LT train.parquet and eval.parquet")
    ap.add_argument("--out", default="runs")
    ap.add_argument("--models", nargs="+", default=["snaive", "weekday"])
    ap.add_argument("--latent", action="store_true", help="give the models recovered demand instead of sales")
    ap.add_argument("--n-series", type=int, default=0, help="a random subset of the evaluation series (0: all)")
    ap.add_argument("--alpha", type=float, default=1.0, help="share of the recovered lost sales added (with --latent)")
    ap.add_argument("--split", choices=["test", "validation"], default="test")
    ap.add_argument("--origins", type=int, default=len(ORIGINS), help="use the last N origins")
    a = ap.parse_args()

    ids = eval_ids(a.data)
    if a.n_series:
        ids = sorted(np.random.default_rng(0).choice(ids, a.n_series, replace=False))
    panel = load_panel(a.data, ids)
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    for name in a.models:
        origins = ORIGINS if a.split == "test" else VALIDATION
        pts = run(panel, name, origins[-a.origins :], latent=a.latent, alpha=a.alpha)
        tag = name + (("+latent" + ("" if a.alpha == 1 else f"{a.alpha:g}")) if a.latent else "")
        pts[["id", "origin", "date", "h", "y", "stockout_hours", "scale", "seconds", *QCOLS]].to_parquet(
            out / f"{tag}.parquet", index=False
        )


if __name__ == "__main__":
    main()
