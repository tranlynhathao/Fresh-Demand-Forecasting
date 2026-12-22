# Brief: Freshcast results page

Audience: hiring managers and engineers opening a portfolio link; a minute or two each. Second reader: someone checking the method.

Job of the page: show, on real series, what a probabilistic 7-day forecast of a fresh product looks like, where shelves ran empty, and the one finding (adding a quarter of the estimated lost sales removes the under-forecast on in-stock days), then the scores with their intervals.

Mode: operate (explore a series) inside a read page (results, method). Static, no server, every number from `web/data/*.json`.

Fails if: any number on the page is not in the data files; the chart hides that the truth on stockout days is capped sales; colour alone separates stockout from sales; the page scrolls sideways at 320 px; the explorer cannot be used from the keyboard; it looks like a generic analytics template (KPI tiles, gradient hero, glass cards).

Direction: a produce-market ledger. Warm off-white paper, ink type, one teal for the forecast, one burnt orange for empty-shelf hours, hatched orange for sales lost to stockouts. Inter only, tabular figures.
