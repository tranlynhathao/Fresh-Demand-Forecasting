import numpy as np
import pandas as pd
import pytest

from freshcast import baselines
from freshcast.data import regular
from freshcast.latent import hourly_profiles, recover
from freshcast.metrics import QCOLS, QUANTILES, paired, per_series, scores


def points(y, q, ids=None, scale=1.0):
    y = np.asarray(y, dtype=float)
    df = pd.DataFrame({"id": ids if ids is not None else ["a"] * len(y), "y": y, "scale": scale})
    for c, v in zip(QCOLS, np.atleast_2d(q).T, strict=True):
        df[c] = v
    return df


def test_perfect_forecast_scores_zero():
    y = [1.0, 2.0, 3.0]
    s = scores(per_series(points(y, np.repeat(np.array(y)[:, None], 9, axis=1))))
    assert s["WQL"] == 0 and s["WAPE"] == 0 and s["bias"] == 0 and s["coverage80"] == 1


def test_quantile_loss_matches_definition():
    # one point, y = 10, every quantile forecast 8: loss = mean over q of 2 * q * (10 - 8)
    s = scores(per_series(points([10.0], np.full((1, 9), 8.0))))
    assert s["WQL"] == pytest.approx(np.mean([2 * q * 2 for q in QUANTILES]) / 10)
    assert s["bias"] == pytest.approx(-0.2)


def test_paired_difference_favours_the_better_forecast():
    rng = np.random.default_rng(0)
    ids = np.repeat([f"s{i}" for i in range(50)], 7)
    y = rng.uniform(1, 5, len(ids))
    good = points(y, np.repeat((y + 0.1)[:, None], 9, axis=1), ids)
    bad = points(y, np.repeat((y + 1.0)[:, None], 9, axis=1), ids)
    d = paired(good, bad, n=200)
    assert d["WAPE"][2] < 0  # the whole interval is below zero


def test_regular_keeps_unlisted_days_missing():
    df = pd.DataFrame(
        {
            "id": ["a", "a"],
            "date": pd.to_datetime(["2025-01-01", "2025-01-04"]),
            "sales": [1.0, 2.0],
            "city_id": 0,
            "store_id": 0,
            "management_group_id": 0,
            "first_category_id": 0,
            "second_category_id": 0,
            "third_category_id": 0,
            "product_id": 0,
        }
    )
    out = regular(df)
    assert len(out) == 4
    assert out["observed"].tolist() == [True, False, False, True]
    assert out["sales"].isna().sum() == 2


def day(sales_by_hour, stock_by_hour, sid="a", cat=1):
    h = np.asarray(sales_by_hour, dtype=np.float32)
    st = np.asarray(stock_by_hour, dtype=np.int8)
    return {
        "id": sid,
        "third_category_id": cat,
        "sales": float(h.sum()),
        "stockout_hours": int(st[6:22].sum()),
        "observed": True,
        "hours_sale": h,
        "hours_stock_status": st,
    }


def test_recovered_demand_scales_up_a_day_that_ran_out():
    flat = np.zeros(24)
    flat[6:22] = 1.0  # one unit an hour while open
    in_stock = np.zeros(24, dtype=int)
    rows = [day(flat, in_stock) for _ in range(30)]
    # ran out at 14:00: hours 14..21 empty and recorded as out of stock
    cut = flat.copy()
    cut[14:22] = 0
    out = in_stock.copy()
    out[14:22] = 1
    rows.append(day(cut, out))
    df = pd.DataFrame(rows)
    demand = recover(df, hourly_profiles(df))
    assert demand.iloc[-1] == pytest.approx(16.0, rel=0.05)
    assert demand.iloc[0] == pytest.approx(16.0)


def test_recovered_demand_is_missing_when_little_was_on_the_shelf():
    flat = np.zeros(24)
    flat[6:22] = 1.0
    rows = [day(flat, np.zeros(24, dtype=int)) for _ in range(10)]
    early = np.zeros(24, dtype=int)
    early[8:22] = 1  # out of stock from 8:00
    cut = flat.copy()
    cut[8:22] = 0
    rows.append(day(cut, early))
    df = pd.DataFrame(rows)
    assert np.isnan(recover(df, hourly_profiles(df)).iloc[-1])


def test_seasonal_naive_repeats_last_week():
    dates = pd.date_range("2025-01-01", periods=70, freq="D")
    y = np.tile(np.arange(7, dtype=float), 10)
    ctx = pd.DataFrame({"id": "a", "date": dates, "sales": y})
    f = baselines.seasonal_naive(ctx, dates[-1], 7)
    expected = y[-7:]
    assert np.allclose(f["0.5"].to_numpy(), expected)
    assert np.allclose(f["0.1"].to_numpy(), expected)  # no weekly change, so no spread
