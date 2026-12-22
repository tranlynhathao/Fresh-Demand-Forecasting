"""Recover daily demand on days with a stockout, from the hours the product was on the shelf.

On a day when a product ran out at 15:00, recorded sales stop at 15:00 although customers kept coming. Each series has a
typical hourly profile, the share of a day's sales that falls in each hour, learnt only from its fully stocked days and
pulled towards the profile of its category when it has few of them. A day's demand is then its sales divided by the
share of the profile that fell in its in-stock hours. A day that was in stock for less than ``min_cover`` of the
profile is left missing: too little of it was seen to scale up.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from .data import OPEN_HOURS


def _stack(col: pd.Series) -> np.ndarray:
    return np.stack(col.to_numpy()).astype(np.float64)


def hourly_profiles(df: pd.DataFrame, shrink: float = 10.0) -> pd.DataFrame:
    """Hourly sales shares per series (24 columns), from days with no stockout hour and some sales."""
    full = df[df["observed"] & (df["stockout_hours"] == 0) & (df["sales"] > 0)]
    hours = _stack(full["hours_sale"])
    total = hours.sum(axis=1, keepdims=True)
    shares = pd.DataFrame(hours / np.where(total > 0, total, 1.0), index=full.index)
    shares["id"] = full["id"].to_numpy()
    shares["cat"] = full["third_category_id"].to_numpy()
    by_series = shares.groupby("id")[list(range(24))].mean()
    n = shares.groupby("id").size()
    by_cat = shares.groupby("cat")[list(range(24))].mean()
    every = df.drop_duplicates("id").set_index("id")["third_category_id"]
    flat = np.full(24, 1 / 24)
    cat = np.stack([by_cat.loc[c].to_numpy() if c in by_cat.index else flat for c in every.to_numpy()])
    own = by_series.reindex(every.index).to_numpy()
    k = n.reindex(every.index).fillna(0).to_numpy()[:, None]
    mixed = np.where(np.isnan(own), cat, (k * np.nan_to_num(own) + shrink * cat) / (k + shrink))
    mixed = mixed / mixed.sum(axis=1, keepdims=True)
    return pd.DataFrame(mixed, index=every.index)


def recover(df: pd.DataFrame, profiles: pd.DataFrame, min_cover: float = 0.3) -> pd.Series:
    """Estimated daily demand: equal to sales on fully stocked days, scaled up on days with a stockout."""
    demand = df["sales"].astype(float).copy()
    hit = df["observed"] & (df["stockout_hours"] > 0)
    if not hit.any():
        return demand
    rows = df[hit]
    status = _stack(rows["hours_stock_status"])
    out = np.zeros_like(status, dtype=bool)
    out[:, OPEN_HOURS] = status[:, OPEN_HOURS] > 0  # only open hours count as lost; the night is not a stockout
    share = profiles.loc[rows["id"]].to_numpy()
    cover = (share * ~out).sum(axis=1)
    est = rows["sales"].to_numpy() / np.where(cover > 0, cover, np.nan)
    demand.loc[rows.index] = np.where(cover >= min_cover, est, np.nan)
    return demand
