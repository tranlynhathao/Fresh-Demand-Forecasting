"""Forecast scores and their uncertainty.

Points are one series, one origin and one forecast day, with the observed value ``y``, the forecast quantiles in
columns named by their level (``"0.1"`` … ``"0.9"``) and ``scale``, the series' mean absolute weekly change before the
origin (for MASE). Scores pool all points (WAPE, WQL, bias, coverage) or average series (MASE). Confidence intervals
resample whole series, so the days of one series stay together; a difference between two systems is resampled on the
same series, which is the paired comparison.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

QUANTILES = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]
QCOLS = [str(q) for q in QUANTILES]


def per_series(points: pd.DataFrame) -> pd.DataFrame:
    """Sums per series that every score is built from, so resampling series is cheap."""
    p = points[points["y"].notna()]
    y = p["y"].to_numpy()
    med = p["0.5"].to_numpy()
    ql = np.zeros(len(p))
    for q, c in zip(QUANTILES, QCOLS, strict=True):
        diff = y - p[c].to_numpy()
        ql += 2 * np.maximum(q * diff, (q - 1) * diff)
    frame = pd.DataFrame(
        {
            "id": p["id"].to_numpy(),
            "abs_y": np.abs(y),
            "abs_err": np.abs(y - med),
            "err": med - y,
            "ql": ql / len(QUANTILES),
            "inside": ((y >= p["0.1"].to_numpy()) & (y <= p["0.9"].to_numpy())).astype(float),
            "n": 1.0,
            "mase_num": np.abs(y - med) / p["scale"].to_numpy(),
        }
    )
    frame = frame[np.isfinite(frame["mase_num"])]
    return frame.groupby("id").sum()


def scores(s: pd.DataFrame) -> dict[str, float]:
    tot = s.sum()
    return {
        "WQL": tot["ql"] / tot["abs_y"],
        "WAPE": tot["abs_err"] / tot["abs_y"],
        "MASE": float((s["mase_num"] / s["n"]).mean()),
        "bias": tot["err"] / tot["abs_y"],
        "coverage80": tot["inside"] / tot["n"],
    }


def bootstrap(s: pd.DataFrame, n: int = 1000, seed: int = 0) -> pd.DataFrame:
    """Scores on ``n`` resamples of the series; rows are resamples, columns are scores."""
    rng = np.random.default_rng(seed)
    arr = s.to_numpy()
    cols = list(s.columns)
    out = []
    for _ in range(n):
        idx = rng.integers(0, len(arr), len(arr))
        out.append(scores(pd.DataFrame(arr[idx], columns=cols)))
    return pd.DataFrame(out)


def summary(points: pd.DataFrame, n: int = 1000, seed: int = 0) -> dict[str, tuple[float, float, float]]:
    """Each score with its 95% interval over series."""
    s = per_series(points)
    point = scores(s)
    boot = bootstrap(s, n, seed)
    return {k: (point[k], *np.quantile(boot[k], [0.025, 0.975])) for k in point}


def paired(a: pd.DataFrame, b: pd.DataFrame, n: int = 1000, seed: int = 0) -> dict[str, tuple[float, float, float]]:
    """Score of ``a`` minus score of ``b`` on the series both forecast, with a 95% interval; below zero favours ``a``
    for WQL, WAPE and MASE."""
    sa, sb = per_series(a), per_series(b)
    common = sa.index.intersection(sb.index)
    sa, sb = sa.loc[common], sb.loc[common]
    rng = np.random.default_rng(seed)
    diffs = []
    for _ in range(n):
        idx = rng.integers(0, len(common), len(common))
        x, y = scores(sa.iloc[idx]), scores(sb.iloc[idx])
        diffs.append({k: x[k] - y[k] for k in x})
    d = pd.DataFrame(diffs)
    x, y = scores(sa), scores(sb)
    return {k: (x[k] - y[k], *np.quantile(d[k], [0.025, 0.975])) for k in x}
