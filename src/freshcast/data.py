"""Load FreshRetailNet-LT as one daily panel per store-product series.

Each row is one series and one calendar day. Days the source does not list for a series are kept as rows with
``observed = False`` and missing values, so that every series has a regular daily index and a model never mistakes an
unlisted day for a day with zero sales.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

KEYS = ["store_id", "product_id"]
STATIC = ["city_id", "store_id", "management_group_id", "first_category_id", "second_category_id", "third_category_id"]
# known ahead of the forecast day: planned price and campaigns, the calendar, and the weather as recorded
# (the weather is the observed value, so a model that uses it is given a perfect weather forecast)
KNOWN = ["discount", "holiday_flag", "activity_flag", "precpt", "avg_temperature", "avg_humidity", "avg_wind_level"]
OPEN_HOURS = slice(6, 22)  # the source counts stockout hours from 6:00 to 22:00


def series_id(df: pd.DataFrame) -> pd.Series:
    return df["store_id"].astype(str) + "_" + df["product_id"].astype(str)


def _hours(col) -> list[np.ndarray]:
    """A list column of 24 values per row, as one row view per day of a single (n, 24) array."""
    import pyarrow as pa

    col = col.combine_chunks() if isinstance(col, pa.ChunkedArray) else col
    flat = col.flatten().to_numpy(zero_copy_only=False)
    return list(flat.reshape(len(col), 24))


def load_split(path: str | Path, ids: list[str] | None = None, hourly: bool = True) -> pd.DataFrame:
    import pyarrow.compute as pc
    import pyarrow.parquet as pq

    cols = [*STATIC, "product_id", "dt", "sale_amount", "stock_hour6_22_cnt", *KNOWN]
    if hourly:
        cols += ["hours_sale", "hours_stock_status"]
    table = pq.read_table(path, columns=cols)
    if ids is not None:
        # filter before anything is converted: the full split has millions of rows with two hourly lists each
        wanted = pa_keys(ids)
        key = pc.add(pc.multiply(pc.cast(table["store_id"], "int64"), 1_000_000), pc.cast(table["product_id"], "int64"))
        table = table.filter(pc.is_in(key, value_set=wanted))
    df = table.drop_columns(["hours_sale", "hours_stock_status"] if hourly else []).to_pandas()
    if hourly:
        df["hours_sale"] = _hours(table["hours_sale"])
        df["hours_stock_status"] = _hours(table["hours_stock_status"])
    df["date"] = pd.to_datetime(df["dt"])
    df["id"] = series_id(df)
    return df.drop(columns="dt").rename(columns={"sale_amount": "sales", "stock_hour6_22_cnt": "stockout_hours"})


def pa_keys(ids: list[str]):
    import pyarrow as pa

    return pa.array([int(s) * 1_000_000 + int(p) for s, p in (i.split("_") for i in ids)], type=pa.int64())


def regular(df: pd.DataFrame) -> pd.DataFrame:
    """Reindex every series to consecutive days between its first and last listed day."""
    df = df.sort_values(["id", "date"])
    spans = df.groupby("id")["date"].agg(["min", "max"])
    days = ((spans["max"] - spans["min"]).dt.days + 1).to_numpy()
    ids = np.repeat(spans.index.to_numpy(), days)
    offsets = np.arange(days.sum()) - np.repeat(np.cumsum(days) - days, days)
    dates = np.repeat(spans["min"].to_numpy(), days) + offsets.astype("timedelta64[D]")
    index = pd.MultiIndex.from_arrays([ids, dates], names=["id", "date"])
    out = df.set_index(["id", "date"]).reindex(index)
    out["observed"] = out["sales"].notna()
    static = df.drop_duplicates("id").set_index("id")[[*STATIC, "product_id"]]
    out = out.drop(columns=[*STATIC, "product_id"]).join(static, on="id")
    return out.reset_index()


def load_panel(data_dir: str | Path, ids: list[str] | None = None, hourly: bool = True) -> pd.DataFrame:
    """Train and eval splits joined into one regular daily panel, optionally restricted to some series."""
    data_dir = Path(data_dir)
    parts = [load_split(data_dir / f"{s}.parquet", ids, hourly=hourly) for s in ("train", "eval")]
    df = pd.concat(parts, ignore_index=True)
    df = df.drop_duplicates(["id", "date"], keep="last")
    return regular(df)


def eval_ids(data_dir: str | Path) -> list[str]:
    """The series that carry the official evaluation week."""
    ev = pd.read_parquet(Path(data_dir) / "eval.parquet", columns=["store_id", "product_id"])
    return sorted(series_id(ev).unique())
