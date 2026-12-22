"""Two forecasts that need no model: last week again, and the spread of the same weekday over recent weeks."""

from __future__ import annotations

import numpy as np
import pandas as pd

from .metrics import QCOLS, QUANTILES


def _future(context: pd.DataFrame, origin: pd.Timestamp, horizon: int) -> pd.DataFrame:
    ids = context["id"].unique()
    dates = pd.date_range(origin + pd.Timedelta(days=1), periods=horizon, freq="D")
    return pd.DataFrame({"id": np.repeat(ids, horizon), "date": np.tile(dates, len(ids))})


def _weekday_history(context: pd.DataFrame, target: str, weeks: int) -> pd.DataFrame:
    """For each series and weekday, its last ``weeks`` values (most recent first), as columns w1..wN."""
    c = context[["id", "date", target]].copy()
    c["dow"] = c["date"].dt.day_of_week
    c = c.sort_values("date", ascending=False)
    c["k"] = c.groupby(["id", "dow"]).cumcount() + 1
    c = c[c["k"] <= weeks]
    return c.pivot_table(index=["id", "dow"], columns="k", values=target, aggfunc="first", dropna=False)


def seasonal_naive(
    context: pd.DataFrame, origin: pd.Timestamp, horizon: int = 7, target: str = "sales"
) -> pd.DataFrame:
    """The same weekday last week; quantiles from the last eight weekly changes of the series."""
    hist = _weekday_history(context, target, 9)
    out = _future(context, origin, horizon)
    out["dow"] = out["date"].dt.day_of_week
    out = out.join(hist[1].rename("last"), on=["id", "dow"])
    # weekly changes y_t - y_{t-7} over the last eight weeks, pooled over the seven weekdays of the series
    changes = []
    for k in range(1, 9):
        if k in hist.columns and k + 1 in hist.columns:
            changes.append((hist[k] - hist[k + 1]).rename(k))
    ch = pd.concat(changes, axis=1).groupby(level="id").apply(lambda g: g.to_numpy().ravel())
    qs = ch.map(lambda a: np.nanquantile(a, QUANTILES) if np.isfinite(a).sum() >= 4 else np.zeros(len(QUANTILES)))
    spread = pd.DataFrame(np.stack(qs.to_numpy()), index=qs.index, columns=QCOLS)
    spread = spread - spread["0.5"].to_numpy()[:, None]  # centre on last week's value
    out = out.join(spread, on="id")
    for c in QCOLS:
        out[c] = np.clip(out["last"] + out[c], 0, None)
    return out[["id", "date", *QCOLS]]


def weekday_quantiles(
    context: pd.DataFrame, origin: pd.Timestamp, horizon: int = 7, target: str = "sales", weeks: int = 8
) -> pd.DataFrame:
    """Empirical quantiles of the same weekday over the last ``weeks`` weeks."""
    hist = _weekday_history(context, target, weeks)
    q = np.nanquantile(hist.to_numpy(dtype=float), QUANTILES, axis=1).T
    qdf = pd.DataFrame(q, index=hist.index, columns=QCOLS)
    out = _future(context, origin, horizon)
    out["dow"] = out["date"].dt.day_of_week
    out = out.join(qdf, on=["id", "dow"])
    return out[["id", "date", *QCOLS]]
