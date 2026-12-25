// What stands in a bay of the fridge: how much was sold by an hour, how the fruit is piled, and what an order comes to.

export const OPEN = 6; // the source counts stock from 6:00
export const CLOSE = 22; // to 22:00

/** Hours between opening and closing in which the shelf was empty; `status` has one bit per hour, set when out of stock. */
export function outHours(status) {
  const out = [];
  for (let h = OPEN; h < CLOSE; h += 1) if ((status >> h) & 1) out.push(h);
  return out;
}

/** Neighbouring hours as [from, to) runs. */
export function runs(hours) {
  const out = [];
  for (const h of hours) if (out.length && out.at(-1)[1] === h) out.at(-1)[1] = h + 1;
  else out.push([h, h + 1]);
  return out;
}

/**
 * The state of a bay at a clock time: units sold so far, units that would have sold (the day's estimate, spread evenly
 * over the hours the shelf was empty), and whether there is stock.
 */
export function stateAt(day, time) {
  const passed = (h) => Math.min(1, Math.max(0, time - h));
  const all = day.hours.reduce((a, b) => a + b, 0), out = outHours(day.status);
  const share = all > 0 ? day.hours.reduce((sum, v, h) => sum + v * passed(h), 0) / all : passed(OPEN);
  const missed = out.length ? out.reduce((sum, h) => sum + passed(h), 0) / out.length : 0;
  const now = Math.min(CLOSE - 1, Math.max(OPEN, Math.ceil(time) - 1));
  return { sold: day.sales * share, lost: (day.lost ?? 0) * missed, stocked: !out.includes(now) };
}

/** Clock times at which each of `n` fruits is there, by the same rule as stateAt; the sold ones first, then the lost. */
export function arrivals(day, unit) {
  const steps = [];
  for (let time = 0; time <= 24; time += 0.25) steps.push([time, stateAt(day, time)]);
  const when = (key, n) => {
    const times = [];
    let k = 0;
    for (let i = 0; i < n; i += 1) {
      while (k < steps.length - 1 && steps[k][1][key] < (i + 0.5) * unit) k += 1;
      const [t1, s1] = steps[k], [t0, s0] = steps[Math.max(0, k - 1)];
      const rise = s1[key] - s0[key];
      times.push(rise > 0 ? t0 + ((t1 - t0) * ((i + 0.5) * unit - s0[key])) / rise : t1);
    }
    return times;
  };
  return { sold: when("sold", Math.round(day.sales / unit)), lost: when("lost", Math.round((day.lost ?? 0) / unit)) };
}

/** A round number of units per fruit so that `top` units fill at most `room` fruits. */
export function unitFor(top, room) {
  const least = top / room, p = 10 ** Math.floor(Math.log10(least));
  return p * [1, 2, 2.5, 5, 10].find((m) => m * p >= least - 1e-12);
}

/** Centre of the i-th fruit in a pile `cols` wide, in fruit widths from the lower left corner; rows sit in the gaps below. */
export function spot(i, cols) {
  const row = Math.floor(i / cols);
  return [(i % cols) + (row % 2 ? 0.75 : 0.25) + 0.25, row * 0.87 + 0.5];
}

/** Units to order from [q10, q50, q90] so that demand is covered with probability `share`, straight between the three. */
export function orderAt([low, mid, high], share) {
  const s = Math.min(0.9, Math.max(0.1, share));
  return s <= 0.5 ? low + ((s - 0.1) / 0.4) * (mid - low) : mid + ((s - 0.5) / 0.4) * (high - mid);
}

/** What the orders would have left over and left short, against sales plus the estimated loss. Days without an estimate are skipped. */
export function verdict(days, forecast, share) {
  const sum = { over: 0, short: 0, demand: 0, skipped: 0 };
  days.forEach((day, i) => {
    if (day.sales == null || (day.stockout > 0 && day.lost == null)) return void (sum.skipped += 1);
    const demand = day.sales + (day.lost ?? 0), order = orderAt(forecast[i], share);
    sum.demand += demand;
    sum.over += Math.max(0, order - demand);
    sum.short += Math.max(0, demand - order);
  });
  return sum;
}
