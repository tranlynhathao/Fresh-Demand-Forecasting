"""Zero-shot forecasts from pretrained time series models, returned as the same quantile table as the baselines.

The models are loaded once and reused across origins. Chronos models read missing values natively and take the known
covariates (price, campaigns, holidays, weather) both for the past and for the forecast days. TimesFM 2.5 is run on the
target alone; its context has missing days filled by linear interpolation, since it does not accept gaps.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from .data import KNOWN
from .metrics import QCOLS, QUANTILES


def _device() -> str:
    import os

    import torch

    if os.environ.get("FRESHCAST_DEVICE"):
        return os.environ["FRESHCAST_DEVICE"]  # Chronos-3 uses float64 internally, which Apple's MPS lacks

    if torch.cuda.is_available():
        return "cuda"
    if torch.backends.mps.is_available():
        return "mps"
    return "cpu"


class Chronos:
    def __init__(self, repo: str, covariates: bool = True, batch_size: int = 256):
        from chronos import BaseChronosPipeline

        self.pipe = BaseChronosPipeline.from_pretrained(repo, device_map=_device())
        self.covariates = covariates
        self.batch_size = batch_size

    def __call__(
        self, context: pd.DataFrame, future: pd.DataFrame, origin: pd.Timestamp, horizon: int = 7, target: str = "sales"
    ) -> pd.DataFrame:
        cov = KNOWN if self.covariates else []
        ctx = context[["id", "date", target, *cov]].rename(columns={target: "target"})
        fut = future[["id", "date", *cov]] if cov else None
        pred = self.pipe.predict_df(
            ctx,
            future_df=fut,
            id_column="id",
            timestamp_column="date",
            target="target",
            prediction_length=horizon,
            quantile_levels=QUANTILES,
            batch_size=self.batch_size,
            # each series is forecast on its own history, so a forecast does not depend on which series share its batch
            cross_learning=False,
        )
        pred = pred.rename(columns={str(q): str(q) for q in QUANTILES})
        pred.columns = [str(c) for c in pred.columns]
        out = pred[["id", "date", *QCOLS]].copy()
        out[QCOLS] = np.clip(np.sort(out[QCOLS].to_numpy(), axis=1), 0, None)
        return out


class TimesFM25:
    def __init__(self, max_context: int = 1024, batch_size: int = 128):
        import timesfm

        self.model = timesfm.TimesFM_2p5_200M_torch.from_pretrained("google/timesfm-2.5-200m-pytorch")
        self.model.compile(
            timesfm.ForecastConfig(
                max_context=max_context,
                max_horizon=128,
                normalize_inputs=True,
                per_core_batch_size=batch_size,
                use_continuous_quantile_head=True,
                force_flip_invariance=True,
                infer_is_positive=True,
                fix_quantile_crossing=True,
            )
        )
        self.max_context = max_context

    def __call__(
        self, context: pd.DataFrame, future: pd.DataFrame, origin: pd.Timestamp, horizon: int = 7, target: str = "sales"
    ) -> pd.DataFrame:
        ids, inputs = [], []
        for sid, g in context.groupby("id", sort=True):
            y = g.sort_values("date")[target].astype(float).interpolate(limit_direction="both").fillna(0.0).to_numpy()
            ids.append(sid)
            inputs.append(y[-self.max_context :])
        _, quant = self.model.forecast(horizon=horizon, inputs=inputs)
        q = np.asarray(quant)[:, :horizon, 1:10]  # index 0 is the mean, then the deciles 0.1 … 0.9
        dates = pd.date_range(origin + pd.Timedelta(days=1), periods=horizon, freq="D")
        out = pd.DataFrame(q.reshape(-1, len(QUANTILES)), columns=QCOLS)
        out.insert(0, "date", np.tile(dates, len(ids)))
        out.insert(0, "id", np.repeat(ids, horizon))
        out[QCOLS] = np.clip(np.sort(out[QCOLS].to_numpy(), axis=1), 0, None)
        return out
