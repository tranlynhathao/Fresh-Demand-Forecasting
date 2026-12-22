"""A global LightGBM forecaster: one model per quantile, shared by all series, forecasting each of the next seven
days directly.

For an origin ``o`` and a day ``d = o + h``, the features are what is known on ``o``: recent values, same-weekday values
of past weeks, rolling statistics, the share of recent stockout hours, and the planned price, campaigns, holidays and
recorded weather of ``d``. Values are divided by the series' mean of the last 28 days, so one model serves fast and
slow sellers alike, and the forecast is scaled back.

The models are trained once, on the 26 weekly origins that end a week before the first evaluation origin, and are not
retrained for later origins.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from .data import KNOWN
from .metrics import QCOLS, QUANTILES

CATEGORICAL = ["city_id", "first_category_id", "third_category_id", "dow"]


class Matrix:
    """The panel as dense (series x day) arrays, so features for any origin are array slices."""

    def __init__(self, panel: pd.DataFrame, target: str = "sales"):
        self.ids = np.array(sorted(panel["id"].unique()))
        self.dates = pd.date_range(panel["date"].min(), panel["date"].max(), freq="D")
        row = pd.Series(np.arange(len(self.ids)), index=self.ids)[panel["id"]].to_numpy()
        col = ((panel["date"] - self.dates[0]).dt.days).to_numpy()
        shape = (len(self.ids), len(self.dates))

        def dense(values: pd.Series) -> np.ndarray:
            m = np.full(shape, np.nan, dtype=np.float32)
            m[row, col] = values.to_numpy(dtype=np.float32)
            return m

        self.y = dense(panel[target])
        self.stockout = dense(panel["stockout_hours"])
        self.cov = {c: dense(panel[c]) for c in KNOWN}
        static = panel.drop_duplicates("id").set_index("id").loc[self.ids]
        self.static = {c: static[c].to_numpy() for c in ["city_id", "first_category_id", "third_category_id"]}

    def col(self, date: pd.Timestamp) -> int:
        return int((date - self.dates[0]).days)


def features(m: Matrix, origin: pd.Timestamp, horizon: int = 7) -> tuple[pd.DataFrame, np.ndarray, np.ndarray]:
    """Feature rows for every series and day after ``origin``; also the scale and the normalised truth."""
    o = m.col(origin)
    y = m.y[:, : o + 1]
    with np.errstate(all="ignore"):
        mean28 = np.nanmean(y[:, -28:], axis=1)
        scale = np.where(np.isfinite(mean28) & (mean28 > 0), mean28, np.nan)
        base = {
            "mean7": np.nanmean(y[:, -7:], axis=1) / scale,
            "mean91": np.nanmean(y[:, -91:], axis=1) / scale,
            "std28": np.nanstd(y[:, -28:], axis=1) / scale,
            "zero28": np.nanmean(y[:, -28:] == 0, axis=1),
            "stockout28": np.nanmean(m.stockout[:, o - 27 : o + 1], axis=1) / 16,
            "stockout7": np.nanmean(m.stockout[:, o - 6 : o + 1], axis=1) / 16,
            "discount28": np.nanmean(m.cov["discount"][:, o - 27 : o + 1], axis=1),
            "history": np.sum(np.isfinite(y), axis=1).astype(float),
            **{f"lag{k}": y[:, o - k] / scale for k in range(7)},
        }
    rows = []
    truth = []
    for h in range(1, horizon + 1):
        d = o + h
        f = dict(base)
        f["h"] = np.full(len(m.ids), h, dtype=float)
        f["dow"] = np.full(len(m.ids), (m.dates[0] + pd.Timedelta(days=d)).day_of_week)
        for w in (1, 2, 3, 4):
            f[f"week{w}"] = y[:, d - 7 * w] / scale if d - 7 * w <= o else np.nan
        for c in KNOWN:
            f[c] = m.cov[c][:, d] if d < m.cov[c].shape[1] else np.nan
        f.update(m.static)
        rows.append(pd.DataFrame(f))
        truth.append(m.y[:, d] / scale if d < m.y.shape[1] else np.full(len(m.ids), np.nan))
    x = pd.concat(rows, ignore_index=True)
    for c in CATEGORICAL:
        x[c] = x[c].astype("category")
    return x, np.tile(scale, horizon), np.concatenate(truth)


class GBM:
    def __init__(self, n_estimators: int = 400, train_weeks: int = 26, seed: int = 0):
        self.n_estimators = n_estimators
        self.train_weeks = train_weeks
        self.seed = seed
        self.models: dict[str, object] = {}

    def fit(self, m: Matrix, first_origin: pd.Timestamp) -> GBM:
        import lightgbm as lgb

        origins = [first_origin - pd.Timedelta(days=7 * k) for k in range(1, self.train_weeks + 1)]
        parts = [features(m, o) for o in origins]
        x = pd.concat([p[0] for p in parts], ignore_index=True)
        y = np.concatenate([p[2] for p in parts])
        keep = np.isfinite(y)
        x, y = x[keep], y[keep]
        cats = {c: x[c].cat.categories for c in CATEGORICAL}
        self.categories = cats
        for q, name in zip(QUANTILES, QCOLS, strict=True):
            model = lgb.LGBMRegressor(
                objective="quantile",
                alpha=q,
                n_estimators=self.n_estimators,
                learning_rate=0.05,
                num_leaves=63,
                min_child_samples=50,
                subsample=0.8,
                subsample_freq=1,
                colsample_bytree=0.8,
                random_state=self.seed,
                verbose=-1,
            )
            model.fit(x, y)
            self.models[name] = model
        self.columns = list(x.columns)
        return self

    def frame(self, m: Matrix, origin: pd.Timestamp, horizon: int = 7) -> tuple[pd.DataFrame, np.ndarray]:
        x, scale, _ = features(m, origin, horizon)
        for c in CATEGORICAL:
            x[c] = pd.Categorical(x[c].astype(object), categories=self.categories[c])
        return x[self.columns], scale

    def predict(self, m: Matrix, origin: pd.Timestamp, horizon: int = 7) -> pd.DataFrame:
        x, scale = self.frame(m, origin, horizon)
        q = np.column_stack([self.models[c].predict(x) for c in QCOLS]) * scale[:, None]
        q = np.clip(np.sort(q, axis=1), 0, None)
        dates = pd.date_range(origin + pd.Timedelta(days=1), periods=horizon, freq="D")
        out = pd.DataFrame(q, columns=QCOLS)
        out.insert(0, "date", np.repeat(dates, len(m.ids)))
        out.insert(0, "id", np.tile(m.ids, horizon))
        return out
