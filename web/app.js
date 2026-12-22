// Freshcast results page. Reads data/series.json and data/scores.json; draws with plain SVG.
"use strict";

const NS = "http://www.w3.org/2000/svg";
const $ = (s, el = document) => el.querySelector(s);
const DAY = 86400000;
const fmt = (x, d = 2) => (x == null ? "–" : x.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }));
const pct = (x, d = 1, sign = true) => (x == null ? "–" : `${sign && x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x * 100).toFixed(d)}%`);
const signed = (x, d = 3) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(d)}`;
const dateOf = (start, i) => new Date(Date.parse(start + "T00:00:00Z") + i * DAY);
const dshort = (d) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const dlong = (d) => d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

function el(tag, attrs = {}, parent) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
}
function niceMax(v) {
  if (!(v > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}
function ticks(max, n = 4) {
  const step = niceMax(max / n);
  const out = [];
  for (let t = 0; t <= max + 1e-9; t += step) out.push(+t.toFixed(6));
  return out;
}

const state = { data: null, scores: null, sid: null, model: null, origin: null, day: null, subset: "fully stocked days" };

/* ---------- explorer ---------- */

function current() {
  return state.data.series.find((s) => s.id === state.sid);
}
function originIndex(s, origin) {
  return Math.round((Date.parse(origin + "T00:00:00Z") - Date.parse(s.start + "T00:00:00Z")) / DAY);
}

function buildControls() {
  const { meta, series } = state.data;
  const list = $("#series-list");
  for (const s of series) {
    const out = s.stockout.filter((x) => x > 0).length;
    const days = s.stockout.filter((x) => x != null).length;
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.sid = s.id;
    b.innerHTML = `<span>Store ${s.store} · ${s.product}</span><span class="days"><span class="meter" aria-hidden="true"><i style="width:${Math.round((100 * out) / days)}%"></i></span>${out}<span class="sr"> of ${days} days out of stock</span></span>`;
    b.addEventListener("click", () => selectSeries(s.id));
    li.appendChild(b);
    list.appendChild(li);
  }
  const seg = $("#model-seg");
  Object.entries(meta.models).forEach(([key, label], i) => {
    const lab = document.createElement("label");
    lab.innerHTML = `${i === 0 ? '<span class="dot" aria-hidden="true"></span>' : ""}<input type="radio" name="model" value="${key}">${label}`;
    lab.querySelector("input").addEventListener("change", () => {
      state.model = key;
      draw();
    });
    seg.appendChild(lab);
  });
  const row = $("#week-row");
  for (const o of meta.origins) {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.origin = o;
    const first = new Date(Date.parse(o + "T00:00:00Z") + DAY);
    b.textContent = dshort(first);
    b.setAttribute("aria-label", `Week from ${dlong(first)}, forecast on ${dlong(new Date(Date.parse(o + "T00:00:00Z")))}`);
    b.addEventListener("click", () => {
      state.origin = o;
      state.day = originIndex(current(), o) + 1;
      draw();
    });
    row.appendChild(b);
  }
}

function selectSeries(sid) {
  state.sid = sid;
  const s = current();
  if (state.day == null || state.day >= s.sales.length) state.day = originIndex(s, state.origin) + 1;
  draw();
  // keep the chosen series in view in the horizontal picker on narrow screens, without scrolling the page
  const list = $("#series-list");
  const btn = list.querySelector(`[data-sid="${sid}"]`);
  if (list.scrollWidth > list.clientWidth) list.scrollLeft = btn.offsetLeft - list.offsetLeft - 8;
  else if (list.scrollHeight > list.clientHeight) list.scrollTop = btn.offsetTop - list.offsetTop - 8;
}

function draw() {
  const s = current();
  for (const b of document.querySelectorAll("#series-list button")) b.setAttribute("aria-current", b.dataset.sid === s.id);
  for (const b of document.querySelectorAll("#week-row button")) b.setAttribute("aria-pressed", b.dataset.origin === state.origin);
  for (const i of document.querySelectorAll('#model-seg input')) i.checked = i.value === state.model;
  $("#cap-title").textContent = `Store ${s.store}, product ${s.product} · city ${s.city}, category ${s.category}`;
  drawChart(s);
  drawWeek(s);
  drawDay(s);
}

function drawChart(s) {
  const svg = $("#chart");
  const W = Math.max(300, $("#chart-box").clientWidth);
  const narrow = W < 560;
  const H = narrow ? 300 : 360;
  const m = { l: 34, r: 22, t: 22, b: 44 };
  svg.replaceChildren();
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("width", W);
  svg.setAttribute("height", H);
  const n = s.sales.length;
  const fc = s.fc[state.model][state.origin];
  const o = originIndex(s, state.origin);
  let top = 0;
  s.sales.forEach((v, i) => (top = Math.max(top, (v ?? 0) + (s.lost[i] ?? 0))));
  fc.forEach((q) => (top = Math.max(top, q[2])));
  const ymax = niceMax(top * 1.05);
  const iw = W - m.l - m.r;
  const ih = H - m.t - m.b;
  const bw = iw / n;
  const x = (i) => m.l + i * bw;
  const y = (v) => m.t + ih - (v / ymax) * ih;

  const defs = el("defs", {}, svg);
  const pat = el("pattern", { id: "hatch", width: 4, height: 4, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, defs);
  el("rect", { width: 4, height: 4, fill: "var(--out-soft)" }, pat);
  el("line", { x1: 0, y1: 0, x2: 0, y2: 4, stroke: "var(--out)", "stroke-width": 1.5 }, pat);

  const g = el("g", { class: "grid" }, svg);
  const ax = el("g", { class: "ax" }, svg);
  el("text", { class: "lbl", x: m.l - 30, y: m.t - 2 }, svg).textContent = "normalised sales";
  for (const t of ticks(ymax, narrow ? 3 : 4)) {
    el("line", { x1: m.l, x2: W - m.r, y1: y(t), y2: y(t) }, g);
    const tx = el("text", { x: m.l - 6, y: y(t) + 3.5, "text-anchor": "end" }, ax);
    tx.textContent = t;
  }
  el("rect", { class: "week-shade", x: x(o + 1), y: m.t, width: bw * 7, height: ih }, svg);

  const bars = el("g", {}, svg);
  for (let i = 0; i < n; i++) {
    const v = s.sales[i];
    if (v == null) continue;
    const inWeek = i > o && i <= o + 7;
    const pad = Math.min(1.5, bw * 0.18);
    el("rect", { class: `bar${inWeek ? " in-week" : ""}`, x: x(i) + pad, y: y(v), width: bw - 2 * pad, height: y(0) - y(v) }, bars);
    if (s.lost[i] > 0) el("rect", { class: "lost", x: x(i) + pad, y: y(v + s.lost[i]), width: bw - 2 * pad, height: y(v) - y(v + s.lost[i]) }, bars);
    if (s.stockout[i] > 0) {
      const h = 2 + 7 * (s.stockout[i] / 16);
      el("rect", { class: "outtick", x: x(i) + pad, y: y(0) + 3, width: bw - 2 * pad, height: h }, bars);
    }
  }
  el("line", { x1: m.l, x2: W - m.r, y1: y(0), y2: y(0), stroke: "var(--ink-2)" }, ax);

  // forecast band and median through day centres
  const cx = (k) => x(o + 1 + k) + bw / 2;
  let band = "";
  fc.forEach((q, k) => (band += `${k ? "L" : "M"}${cx(k)},${y(q[2])}`));
  for (let k = fc.length - 1; k >= 0; k--) band += `L${cx(k)},${y(fc[k][0])}`;
  el("path", { class: "band", d: band + "Z" }, svg);
  el("path", { class: "med", d: fc.map((q, k) => `${k ? "L" : "M"}${cx(k)},${y(q[1])}`).join("") }, svg);
  fc.forEach((q, k) => el("circle", { cx: cx(k), cy: y(q[1]), r: 2.4, fill: "var(--fc)" }, svg));

  // x axis: first of month and the forecast week
  const step = narrow ? 14 : 7;
  for (let i = 0; i < n; i += step) {
    const d = dateOf(s.start, i);
    const t = el("text", { x: x(i) + bw / 2, y: y(0) + 26, "text-anchor": "middle" }, ax);
    t.textContent = dshort(d);
  }
  const lab = el("text", { class: "lbl-strong", x: x(o + 8) - 2, y: m.t + 12, "text-anchor": "end" }, svg);
  lab.textContent = "forecast week";
  const lab2 = el("text", { class: "lbl", x: m.l + 4, y: y(0) + 40 }, svg);
  lab2.textContent = narrow ? "orange ticks: hours out of stock" : "orange ticks under the axis: hours out of stock (of 16)";

  const cur = el("line", { class: "cursor", y1: m.t, y2: y(0), x1: -10, x2: -10 }, svg);
  const tip = $("#tip");
  const show = (i, fromKey) => {
    if (i < 0 || i >= n) return;
    state.day = i;
    cur.setAttribute("x1", x(i) + bw / 2);
    cur.setAttribute("x2", x(i) + bw / 2);
    const d = dateOf(s.start, i);
    const k = i - o - 1;
    let html = `<b>${dlong(d)}</b><br>Sales ${fmt(s.sales[i])}`;
    if (s.stockout[i] > 0) html += `<br><span class="t-out">Out of stock ${s.stockout[i]} h</span>`;
    if (s.lost[i] > 0) html += `<br><span class="t-out">Lost, in hindsight ${fmt(s.lost[i])}</span>`;
    if (k >= 0 && k < 7) html += `<br><span class="t-fc">Forecast ${fmt(fc[k][1])} (${fmt(fc[k][0])}–${fmt(fc[k][2])})</span>`;
    tip.innerHTML = html;
    tip.hidden = false;
    const left = x(i) + bw / 2;
    tip.style.left = `${Math.min(Math.max(0, left + 12), W - 170)}px`;
    tip.style.top = `${m.t + 4}px`;
    if (left + 12 > W - 170) tip.style.left = `${Math.max(0, left - 182)}px`;
    drawDay(s);
    if (fromKey) $("#chart-desc").textContent = tip.textContent;
  };
  svg.onpointermove = (e) => {
    const r = svg.getBoundingClientRect();
    show(Math.floor(((e.clientX - r.left) * (W / r.width) - m.l) / bw), false);
  };
  svg.onpointerleave = () => (tip.hidden = true);
  svg.onkeydown = (e) => {
    const d = { ArrowLeft: -1, ArrowRight: 1, Home: -state.day, End: n - 1 - state.day }[e.key];
    if (d == null) return;
    e.preventDefault();
    show(Math.max(0, Math.min(n - 1, state.day + d)), true);
  };
  svg.onblur = () => (tip.hidden = true);

  const outDays = s.stockout.filter((v) => v > 0).length;
  $("#chart-desc").textContent =
    `Daily sales of store ${s.store}, product ${s.product}, from ${dshort(dateOf(s.start, 0))} to ${dshort(dateOf(s.start, n - 1))}; ` +
    `out of stock on ${outDays} days. ${state.data.meta.models[state.model]} forecast for the week from ${dshort(dateOf(s.start, o + 1))}: ` +
    fc.map((q, k) => `${dshort(dateOf(s.start, o + 1 + k))} ${fmt(q[1])}`).join(", ") + ".";
}

function drawWeek(s) {
  const o = originIndex(s, state.origin);
  const fc = s.fc[state.model][state.origin];
  let inside = 0, actual = 0, median = 0, out = 0, stocked = 0, insideStocked = 0;
  fc.forEach((q, k) => {
    const v = s.sales[o + 1 + k];
    if (v == null) return;
    actual += v;
    median += q[1];
    const ok = v >= q[0] && v <= q[2];
    inside += ok;
    if (s.stockout[o + 1 + k] > 0) out++;
    else {
      stocked++;
      insideStocked += ok;
    }
  });
  const first = dateOf(s.start, o + 1);
  const card = $("#week-card");
  card.innerHTML = `<h3>Week from ${dlong(first)}</h3>
  <dl>
    <dt>In-stock days inside 10–90%</dt><dd>${stocked ? `${insideStocked} of ${stocked}` : "no in-stock day"}</dd>
    <dt>Days out of stock</dt><dd>${out} of 7</dd>
    <dt>Sum of daily medians</dt><dd>${fmt(median)}</dd>
    <dt>Recorded sales</dt><dd>${fmt(actual)}</dd>
  </dl>
  <p>${out ? `On the ${out} stockout day${out > 1 ? "s" : ""} the record is what the shelf allowed, not demand, so a forecast above it is not necessarily wrong. All days together, ${inside} of 7 fell inside the band.` : "The shelf never ran empty this week, so recorded sales are demand."}</p>`;
}

function drawDay(s) {
  const i = state.day;
  const svg = $("#hours");
  svg.replaceChildren();
  const W = Math.max(260, svg.parentElement.clientWidth - 32);
  const H = 130;
  const m = { l: 36, r: 14, t: 18, b: 22 };
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("width", W);
  svg.setAttribute("height", H);
  const hrs = s.hours[i];
  const d = dateOf(s.start, i);
  $("#day-title").textContent = `${dlong(d)}, hour by hour`;
  if (!hrs) {
    $("#day-desc").textContent = "No record for this day.";
    return;
  }
  const st = s.status[i];
  const outH = [];
  for (let h = 0; h < 24; h++) if ((st >> h) & 1 && h >= 6 && h < 22) outH.push(h);
  const ymax = niceMax(Math.max(...hrs, 0.05) * 1.1);
  const iw = W - m.l - m.r;
  const ih = H - m.t - m.b;
  const bw = iw / 24;
  const x = (h) => m.l + h * bw;
  const y = (v) => m.t + ih - (v / ymax) * ih;
  el("text", { class: "lbl", x: 2, y: 10 }, svg).textContent = "normalised sales per hour";
  for (const h of outH) el("rect", { x: x(h), y: m.t, width: bw, height: ih, fill: "var(--out-soft)", opacity: 0.7 }, svg);
  const ax = el("g", { class: "ax" }, svg);
  for (const t of ticks(ymax, 2)) {
    el("line", { x1: m.l, x2: W - m.r, y1: y(t), y2: y(t), stroke: "var(--rule)" }, svg);
    el("text", { x: m.l - 5, y: y(t) + 3.5, "text-anchor": "end" }, ax).textContent = t;
  }
  hrs.forEach((v, h) => {
    if (v > 0) el("rect", { x: x(h) + 1, y: y(v), width: bw - 2, height: y(0) - y(v), fill: outH.includes(h) ? "var(--out)" : "var(--bar-hi)" }, svg);
  });
  for (const h of [0, 6, 12, 18, 23]) el("text", { x: x(h) + bw / 2, y: H - 6, "text-anchor": "middle" }, ax).textContent = `${h}:00`;
  let text = `Recorded sales ${fmt(s.sales[i])}`;
  if (outH.length) {
    const runs = [];
    for (const h of outH) {
      const last = runs[runs.length - 1];
      if (last && last[1] === h) last[1] = h + 1;
      else runs.push([h, h + 1]);
    }
    text += `; out of stock ${runs.map(([a, b]) => `${a}:00–${b}:00`).join(", ")} (${outH.length} h, shaded)`;
    const cover = pct(state.scores.method.min_cover, 0, false);
    if (s.lost[i] > 0) text += `; estimated in hindsight, ${fmt(s.lost[i])} more would have sold. Models given recovered demand see a quarter of such estimates, made only from data before their forecast date.`;
    else if (s.lost[i] === 0) text += "; the hours out of stock are ones that usually sell almost nothing, so the estimated loss rounds to zero.";
    else text += `; the shelf was stocked for less than ${cover} of the usual day's sales, too little to estimate what was lost.`;
  } else text += "; in stock all day, so this is demand.";
  $("#day-desc").textContent = text;
}

/* ---------- results ---------- */

const GROUPS = [
  ["Pretrained, given a quarter of the lost sales", ["chronos3-small+latent0.25", "timesfm2.5+latent0.25"]],
  ["Pretrained, raw sales", ["chronos3-small", "chronos3-base", "chronos3-base-nocov", "chronos2", "timesfm2.5"]],
  ["Trained on this data", ["lgbm"]],
  ["Baselines", ["snaive", "weekday"]],
  ["Given all of the lost sales", ["chronos3-base+latent", "timesfm2.5+latent"]],
];

function drawTable() {
  const rows = state.scores.table;
  const by = Object.fromEntries(rows.map((r) => [r.key, r]));
  const sub = state.subset;
  const all = rows.map((r) => r[sub].WQL);
  const lo = Math.min(...all.map((v) => v[1]));
  const hi = Math.max(...all.map((v) => v[2]));
  const span = [Math.floor(lo * 50) / 50, Math.ceil(hi * 50) / 50];
  const sx = (v) => 6 + ((v - span[0]) / (span[1] - span[0])) * 168;
  const best = rows.reduce((a, r) => (r[sub].WQL[0] < a[sub].WQL[0] ? r : a));
  const body = $("#score-table tbody");
  body.replaceChildren();
  for (const [title, keys] of GROUPS) {
    const gr = body.insertRow();
    gr.className = "group";
    const c = gr.insertCell();
    c.colSpan = 6;
    c.textContent = title;
    for (const k of keys) {
      const r = by[k];
      if (!r) continue;
      const s = r[sub];
      const tr = body.insertRow();
      if (r === best) tr.className = "best";
      const [w, wl, wh] = s.WQL;
      tr.innerHTML = `<td>${r.label}</td><td class="num">${w.toFixed(3)}<span class="ci">${wl.toFixed(3)}–${wh.toFixed(3)}</span></td>
        <td class="forest-cell"><svg class="forest" viewBox="0 0 180 16" aria-hidden="true"><line x1="${sx(wl)}" x2="${sx(wh)}" y1="8" y2="8"/><circle cx="${sx(w)}" cy="8" r="3.5"/></svg><span class="sr">${wl.toFixed(3)} to ${wh.toFixed(3)}</span></td>
        <td class="num">${s.WAPE[0].toFixed(3)}</td><td class="num">${pct(s.bias[0])}</td><td class="num">${pct(s.coverage80[0], 0, false)}</td>`;
    }
  }
  $("#subset-note").textContent =
    sub === "fully stocked days"
      ? `In-stock days are the ${pct(state.scores.stocked_share, 0, false)} of forecast days with no hour out of stock between 6:00 and 22:00, where recorded sales are demand.`
      : `All ${state.scores.n_points.toLocaleString("en-US")} forecast days. On stockout days the record is capped by the shelf, so models given lost sales are marked down there by design.`;
  $("#forest-range").textContent = `axis ${span[0].toFixed(2)} to ${span[1].toFixed(2)}`;
}

function drawAlpha() {
  const svg = $("#alpha");
  const W = 320, H = 200;
  const m = { l: 40, r: 80, t: 22, b: 34 };
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.replaceChildren();
  const g = state.scores.validation;
  const vals = Object.values(g).flat().map((p) => p.WQL);
  const lo = Math.floor(Math.min(...vals) * 100) / 100, hi = Math.ceil(Math.max(...vals) * 100) / 100;
  const x = (a) => m.l + a * (W - m.l - m.r);
  const y = (v) => m.t + (1 - (v - lo) / (hi - lo)) * (H - m.t - m.b);
  const ax = el("g", { class: "ax" }, svg);
  for (let t = lo; t <= hi + 1e-9; t += 0.01) {
    el("line", { x1: m.l, x2: W - m.r, y1: y(t), y2: y(t), stroke: "var(--rule)" }, svg);
    el("text", { x: m.l - 6, y: y(t) + 3.5, "text-anchor": "end" }, ax).textContent = t.toFixed(2);
  }
  for (const a of [0, 0.25, 0.5, 0.75, 1]) el("text", { x: x(a), y: H - 16, "text-anchor": "middle" }, ax).textContent = a === 0 ? "0" : a === 1 ? "all" : a;
  el("text", { class: "lbl", x: x(0.5), y: H - 2, "text-anchor": "middle" }, svg).textContent = "share of lost sales added";
  el("text", { class: "lbl", x: 2, y: 9 }, svg).textContent = "WQL on in-stock days, lower is better";
  el("line", { x1: x(0.25), x2: x(0.25), y1: m.t, y2: H - m.b, stroke: "var(--fc)", "stroke-dasharray": "3 3" }, svg);
  const names = { "chronos3-small": ["Chronos-3 small", "var(--fc)"], "timesfm2.5": ["TimesFM 2.5", "var(--ink-2)"] };
  for (const [k, pts] of Object.entries(g)) {
    const [name, col] = names[k];
    el("path", { d: pts.map((p, i) => `${i ? "L" : "M"}${x(p.alpha)},${y(p.WQL)}`).join(""), fill: "none", stroke: col, "stroke-width": 2 }, svg);
    for (const p of pts) el("circle", { cx: x(p.alpha), cy: y(p.WQL), r: p.alpha === 0.25 ? 4 : 2.6, fill: p.alpha === 0.25 ? col : "var(--surface)", stroke: col, "stroke-width": 1.6 }, svg);
    const last = pts[pts.length - 1];
    const t = el("text", { x: x(1) + 6, y: y(last.WQL) + 4, fill: col, "font-size": 11, "font-weight": 600 }, svg);
    t.textContent = name.split(" ")[0];
  }
  $("#alpha-desc").textContent =
    "Weighted quantile loss on in-stock days of the eight validation weeks, by share of lost sales added: " +
    Object.entries(g).map(([k, pts]) => `${names[k][0]} ${pts.map((p) => `${p.alpha} → ${p.WQL.toFixed(3)}`).join(", ")}`).join("; ") + ".";
}

function fillFacts() {
  const sc = state.scores;
  const by = Object.fromEntries(sc.table.map((r) => [r.key, r]));
  const st = "fully stocked days";
  const set = (k, v) => ($(`[data-k="${k}"]`).textContent = v);
  set("bias0", pct(by["chronos3-small"][st].bias[0]));
  set("bias1", pct(by["chronos3-small+latent0.25"][st].bias[0]));
  set("wql0", by["chronos3-small"][st].WQL[0].toFixed(3));
  set("wql1", by["chronos3-small+latent0.25"][st].WQL[0].toFixed(3));
  const d = sc.recovery["chronos3-small"][st].WQL;
  set("wqlci", `paired difference ${signed(d[0])}, 95% CI ${signed(d[1])} to ${signed(d[2])}`);
  const raw = ["chronos3-small", "chronos3-base", "chronos2", "timesfm2.5"].map((k) => by[k]["all days"].WQL[0]);
  set("vsnaive", pct(Math.min(...raw) / by.snaive["all days"].WQL[0] - 1, 0));
  const rawBias = ["chronos3-small", "chronos3-base", "chronos2", "timesfm2.5"].map((k) => -by[k][st].bias[0] * 100);
  set("lede-under", `${Math.min(...rawBias).toFixed(1)} to ${Math.max(...rawBias).toFixed(1)}%`);
  const rec = ["chronos3-small", "timesfm2.5"];
  set("lede-bias", `about ${Math.round(Math.max(...rec.map((k) => Math.abs(by[k + "+latent0.25"][st].bias[0] * 100))))}%`);
  const rel = rec.map((k) => -sc.recovery[k][st].WQL[0] / by[k][st].WQL[0]);
  set("lede-wql", `${(100 * Math.min(...rel)).toFixed(1)} to ${(100 * Math.max(...rel)).toFixed(1)}%`);
  set("mincover", pct(sc.method.min_cover, 0, false));
  const full = ["chronos3-base", "timesfm2.5"].map((k) => [by[k][st].bias[0], by[k + "+latent"][st].bias[0]]);
  $("#alpha-note").textContent =
    `Adding all of it overshoots: on in-stock days the bias of Chronos-3 base goes from ${pct(full[0][0])} to ${pct(full[0][1])}, and of TimesFM 2.5 from ${pct(full[1][0])} to ${pct(full[1][1])}.`;
}

/* ---------- start ---------- */

async function start() {
  const [data, scores] = await Promise.all([fetch("data/series.json").then((r) => r.json()), fetch("data/scores.json").then((r) => r.json())]);
  state.data = data;
  state.scores = scores;
  state.model = Object.keys(data.meta.models)[0];
  state.origin = data.meta.origins[data.meta.origins.length - 1];
  buildControls();
  // open on the series with the most stockout days in the last forecast week, so the first view shows the point
  const pickFirst = data.series
    .map((s) => ({ s, n: s.stockout.slice(originIndex(s, state.origin) + 1).filter((v) => v > 0).length }))
    .sort((a, b) => b.n - a.n)[0].s;
  state.day = originIndex(pickFirst, state.origin) + 1;
  selectSeries(pickFirst.id);
  for (const b of document.querySelectorAll("#subset-seg button"))
    b.addEventListener("click", () => {
      state.subset = b.dataset.subset;
      for (const o of document.querySelectorAll("#subset-seg button")) o.setAttribute("aria-checked", o === b);
      drawTable();
    });
  $("#subset-seg").addEventListener("keydown", (e) => {
    if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    const bs = [...document.querySelectorAll("#subset-seg button")];
    const i = bs.findIndex((b) => b.getAttribute("aria-checked") === "true");
    const nb = bs[(i + (e.key === "ArrowRight" ? 1 : bs.length - 1)) % bs.length];
    nb.click();
    nb.focus();
  });
  drawTable();
  drawAlpha();
  fillFacts();
  let t;
  new ResizeObserver(() => {
    clearTimeout(t);
    t = setTimeout(draw, 60);
  }).observe($("#chart-box"));
}

start().catch((e) => {
  $("#cap-title").textContent = "The data could not be loaded.";
  console.error(e);
});
