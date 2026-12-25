import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { arrivals, orderAt, outHours, runs, spot, stateAt, unitFor, verdict } from "../web/shelf.js";

const { series } = JSON.parse(await readFile(new URL("../web/data/series.json", import.meta.url), "utf8"));
const dayOf = (s, i) => Object.fromEntries(["sales", "hours", "status", "stockout", "lost"].map((k) => [k, s[k][i]]));
const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} is not ${b}`);

test("every day of the data ends with its recorded sales and its estimated loss", () => {
  for (const s of series)
    s.sales.forEach((v, i) => {
      if (v == null || !s.hours[i]) return;
      const day = dayOf(s, i), end = stateAt(day, 24);
      near(end.sold, v);
      near(end.lost, s.lost[i] ?? 0);
      assert.equal(outHours(day.status).length, s.stockout[i], `${s.id} day ${i}`);
    });
});

test("a day that runs out at 15:00", () => {
  const hours = new Array(24).fill(0);
  hours[8] = 2, hours[14] = 2;
  const day = { sales: 4, hours, lost: 7, stockout: 7, status: [15, 16, 17, 18, 19, 20, 21].reduce((b, h) => b | (1 << h), 0) };
  assert.deepEqual(runs(outHours(day.status)), [[15, 22]]);
  assert.deepEqual(stateAt(day, 12), { sold: 2, lost: 0, stocked: true });
  assert.deepEqual(stateAt(day, 16), { sold: 4, lost: 1, stocked: false });
  const { sold, lost } = arrivals(day, 1);
  assert.deepEqual([sold.length, lost.length], [4, 7]);
  assert.ok(sold[0] > 8 && sold[1] < 9 && sold[2] > 14 && sold[3] < 15);
  assert.ok(lost[0] > 15 && lost[6] < 22);
});

test("fruit is piled without overlap and counted in round units", () => {
  const places = Array.from({ length: 30 }, (_, i) => spot(i, 5));
  places.forEach(([x, y], i) => places.slice(i + 1).forEach(([a, b]) => assert.ok(Math.hypot(a - x, b - y) > 0.99)));
  near(unitFor(4.1, 90), 0.05);
  near(unitFor(12, 40), 0.5);
});

test("an order follows the quantiles, and its result adds up", () => {
  near(orderAt([1, 2, 4], 0.5), 2);
  near(orderAt([1, 2, 4], 0.7), 3);
  near(orderAt([1, 2, 4], 0.1), 1);
  const days = [{ sales: 2, lost: null, stockout: 0 }, { sales: 1, lost: 3, stockout: 5 }, { sales: 1, lost: null, stockout: 9 }];
  assert.deepEqual(verdict(days, [[1, 3, 4], [1, 3, 4], [1, 3, 4]], 0.5), { over: 1, short: 1, demand: 6, skipped: 1 });
});
