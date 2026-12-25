# Fresh Demand Forecasting

Seven-day probabilistic forecasts of daily sales for fresh products, and what changes when the models are told about the sales lost to empty shelves.

**Live page:** https://tranlynhathao.github.io/Fresh-Demand-Forecasting/

<p align="center"><a href="https://tranlynhathao.github.io/Fresh-Demand-Forecasting/"><img src="docs/img/demo.png" width="830" alt="The page as an order tool. On the left, 18 products with the hours their shelf was empty and what an order would have left over or short. In the middle, one product from 26 May to 1 June: forecast, order, recorded sales and hatched lost sales for each day, the same figures as a table, and one day hour by hour. On the right, the order rule, the result for the week, and five forecasts compared."></a></p>

When a product sells out at three in the afternoon, the sales record says demand stopped at three. A model trained on that record learns to forecast too little.

This project measures the effect on 1,000 store–product series from FreshRetailNet-LT, which records sales and stock status hour by hour. It then tests one fix: estimate each stockout day's lost sales from the series' hourly profile, and add part of that estimate to the history the models see.

On the days the shelf stayed full, pretrained forecasters under-forecast by 8.0 to 10.5%. Adding a quarter of the estimated lost sales brought that bias to −0.5% for Chronos-3 and −1.2% for TimesFM 2.5. It also cut their weighted quantile loss by 7.4 to 7.7%.

<p align="center"><img src="docs/diagrams/pipeline.svg" width="830" alt="Pipeline. FreshRetailNet-LT provides hourly sales and stock status, discounts, holidays and weather. Demand recovery builds an hourly profile per series, pulled towards its category, and scales each stockout day by the share of the profile it was in stock. The forecasters (seasonal baselines, LightGBM, Chronos-3 and Chronos-2, TimesFM 2.5) receive either raw sales or sales plus a quarter of the lost sales, and forecast seven days ahead as nine quantiles. A rolling backtest over nine weekly origins and 1,000 series, using only data up to each origin, produces the scores and the results page, with paired bootstrap intervals."></p>

## Results

Every model forecast the same 1,000 series, drawn at random (seed 0) from the 10,000 in the dataset's evaluation set.
- **Origins:** nine Sundays from 18 May to 13 July 2025, each forecasting the next seven days as quantiles 0.1 to 0.9. That gives 61,018 scored days.
- **Intervals:** 95% bootstrap intervals over series, with all origins of a series resampled together.
- **In-stock days:** the 45% of days with no hour out of stock between 6:00 and 22:00. Only on these days are recorded sales equal to demand.

| Model | WQL, all days | WQL, in-stock days (95% CI) | Bias, in-stock | 80% interval covers |
| --- | --- | --- | --- | --- |
| **Chronos-3 small, a quarter of lost sales added** | 0.267 | **0.203** (0.199–0.207) | −0.5% | 82% |
| TimesFM 2.5, a quarter of lost sales added | 0.276 | 0.212 (0.207–0.217) | −1.2% | 81% |
| Chronos-3 small | **0.253** | 0.219 (0.214–0.224) | −8.6% | 83% |
| Chronos-3 base | 0.254 | 0.220 (0.214–0.225) | −8.8% | 83% |
| Chronos-2 | 0.260 | 0.227 (0.221–0.232) | −8.0% | 80% |
| Chronos-3 base, no covariates | 0.262 | 0.226 (0.221–0.232) | −7.8% | 86% |
| LightGBM, one model per quantile | 0.262 | 0.221 (0.217–0.227) | −3.0% | 76% |
| TimesFM 2.5 | 0.265 | 0.230 (0.224–0.237) | −10.5% | 82% |
| Same day last week | 0.328 | 0.284 (0.278–0.290) | −7.0% | 75% |
| Weekday quantiles, last 8 weeks | 0.329 | 0.293 (0.285–0.300) | −21.5% | 58% |
| Chronos-3 base, all lost sales added | 0.314 | 0.228 (0.224–0.234) | +9.3% | 84% |
| TimesFM 2.5, all lost sales added | 0.320 | 0.233 (0.228–0.238) | +8.6% | 85% |

WQL is the weighted quantile loss: the pinball loss averaged over the nine quantiles, divided by total sales. Lower is better.

**Pretrained models beat the baselines.** Chronos-3 small has 23% less error than "same day last week" over all days, and it matches Chronos-3 base at a fraction of the size. A global LightGBM trained on 26 earlier weeks of the same series ties the pretrained models on in-stock days, and it under-forecasts least among the models trained on raw sales.

**Adding lost sales helps only in part.**
- *Adding all of it overshoots:* the bias on in-stock days flips from about −9% to +9%, and WQL gets slightly worse.
- *How the share was chosen:* on eight earlier weeks (23 March to 11 May, before every test day), by a rule written down before the test run. The rule picks the share with the lowest WQL on in-stock days, from 0, ¼, ½, ¾ and all. Both models picked ¼.
- *Test result:* that share was then run once on the test weeks. The paired change in WQL on in-stock days was −0.016 (95% CI −0.019 to −0.013) for Chronos-3 small and −0.018 (−0.021 to −0.015) for TimesFM 2.5.
- *All days get worse,* by +0.013 and +0.011. On a stockout day the record is the sales the shelf allowed, so a model that forecasts demand is scored against a capped number there.

## Leakage and limits

- **Training cutoffs.** Every forecast day is after 15 January 2025, the training cutoff Chronos-3 states. FreshRetailNet-LT was published in February 2026, after the models used here. FreshRetailNet-50K, a related dataset from the same company, is in Chronos-3's training list, so it is not used.
- **Only past data.** Each forecast and each hourly profile uses only data up to its origin. LightGBM is trained once, on the 26 weekly origins before the first test week.
- **Weather.** The weather covariates are the recorded values, which are better than any real weather forecast would be. Discounts and campaigns are treated as planned ahead.
- **Selected days.** In-stock days are known only after the fact. They are the right days to score demand on, but a stockout-free day is not a random day.
- **Units.** Sales are published normalised (multiplied by one fixed coefficient), so all quantities are relative.
- **Scope.** The result holds for these 1,000 series and nine weeks; a full run over the 10,000 evaluation series was not done.

## Run it

```bash
uv sync --group models                      # Python 3.12; chronos-forecasting, timesfm, lightgbm, torch
hf download Dingdong-Inc/FreshRetailNet-LT --repo-type dataset --local-dir data/lt

# baselines and LightGBM run on a CPU; the pretrained models want a GPU
uv run python -m freshcast.backtest --data data/lt/data --out runs/full --n-series 1000 --models snaive weekday lgbm
uv run python -m freshcast.backtest --data data/lt/data --out runs/full --n-series 1000 --models chronos3-small timesfm2.5
uv run python -m freshcast.backtest --data data/lt/data --out runs/full --n-series 1000 --models chronos3-small --latent --alpha 0.25

uv run python -m freshcast.report runs/full          # scores with 95% intervals
uv run python -m freshcast.export --data data/lt/data --runs runs/full --validation runs/val --out web/data
```

- **On Modal.** `jobs/modal_backtest.py` runs the same commands on Modal, one container per job: T4 GPUs for the pretrained models and a CPU container for LightGBM. The whole study took about 90 T4-minutes.
- **The page.** It is static: `web/` reads `web/data/*.json` and needs no build step (`python -m http.server -d web`). Choose a product and a week, set how many days in ten the stock should last, and compare what each forecast would have left over or short; the week's orders are saved as CSV.
- **Tests.** `uv run pytest` covers the metrics, the recovery of lost sales, calendar gaps and the baselines. `node --test tests/shelf.test.mjs` checks the arithmetic of a day against the published data, and `node tests/page.mjs` drives the page in a browser (needs Playwright).

## Layout

| Path | What it does |
| --- | --- |
| `src/freshcast/data.py` | Loads the train and eval splits as one daily panel, with the hourly arrays and a flag for missing days |
| `src/freshcast/latent.py` | Hourly profiles and the estimate of demand on stockout days |
| `src/freshcast/baselines.py`, `gbm.py`, `tsfm.py` | Seasonal baselines, the LightGBM quantile models, Chronos and TimesFM wrappers |
| `src/freshcast/backtest.py` | Rolling-origin backtest, test and validation origins |
| `src/freshcast/metrics.py`, `report.py` | WQL, WAPE, MASE, bias and coverage, bootstrap and paired intervals |
| `src/freshcast/export.py` | The JSON the results page reads |
| `web/` | The results page; `web/shelf.js` holds the arithmetic of a day and an order |
| `docs/diagrams/` | Diagram sources (draw.io) and exports |

## Credits

- **Data:** [FreshRetailNet-LT](https://huggingface.co/datasets/Dingdong-Inc/FreshRetailNet-LT) by Dingdong-Inc, CC BY 4.0.
- **Models:** [Chronos-3 and Chronos-2](https://github.com/amazon-science/chronos-forecasting) (Amazon) and [TimesFM 2.5](https://github.com/google-research/timesfm) (Google), all Apache 2.0.
- **Fonts:** Sansita and Asap, SIL Open Font License.

Code is released under the Apache 2.0 licence.
