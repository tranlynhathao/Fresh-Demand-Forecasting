// The page: orders for one week of fresh products, set against what was sold and what an empty shelf hid, and the scores
// of the forecasts. Reads data/series.json and data/scores.json; nothing is sent anywhere.
import { CLOSE, OPEN, orderAt, outHours, runs, stateAt, verdict } from "./shelf.js";

const NS = "http://www.w3.org/2000/svg";
const $ = (s, el = document) => el.querySelector(s);
const DAY = 86400000;
const fmt = (x, d = 2) => x.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (x, d = 1, sign = true) => (x == null ? "–" : `${sign && x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x * 100).toFixed(d)}%`);
const signed = (x, d = 3) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(d)}`;
const dateOf = (start, i) => new Date(Date.parse(start + "T00:00:00Z") + i * DAY);
const say = (d, o) => d.toLocaleDateString("en-GB", { ...o, timeZone: "UTC" });
const dshort = (d) => say(d, { day: "numeric", month: "short" });

function el(tag, attrs = {}, parent) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
}
const html = (tag, props = {}, ...inside) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...inside);
  return n;
};

const state = { data: null, scores: null, sid: null, model: null, origin: null, share: 0.5, day: 0, subset: "fully stocked days" };
const current = () => state.data.series.find((s) => s.id === state.sid);
const originIndex = (s, origin) => Math.round((Date.parse(origin) - Date.parse(s.start)) / DAY);
const title = (s) => `Store ${s.store}, product ${s.product}`;

/** The seven days after the chosen Sunday, as recorded. */
function weekOf(s) {
  const first = originIndex(s, state.origin) + 1;
  return Array.from({ length: 7 }, (_, k) => {
    const i = first + k;
    return { date: dateOf(s.start, i), sales: s.sales[i], lost: s.lost[i], stockout: s.stockout[i] ?? 0, status: s.status[i] ?? 0, hours: s.hours[i] ?? new Array(24).fill(0) };
  });
}
const outcome = (s, model = state.model) => verdict(weekOf(s), s.fc[model][state.origin], state.share);

/* ---------- all products of the week ---------- */

/** Most sales lost first; the order stays while the slider moves. */
function drawGoods() {
  const lost = (s) => weekOf(s).reduce((a, d) => a + (d.lost ?? 0), 0);
  const list = state.data.series.map((s) => [s, lost(s)]).sort((a, b) => b[1] - a[1]);
  $("#goods").replaceChildren(...list.map(([s]) => {
    const open = html("button", { type: "button" }, html("span", { className: "sr", textContent: "Store " }), `${s.store}, `, html("span", { className: "sr", textContent: "product " }), `${s.product}`);
    const cells = html("span", { className: "cells" });
    const days = weekOf(s), out = days.map((d) => outHours(d.status).length);
    cells.append(...days.map((d, k) => {
      const c = html("i", { title: `${say(d.date, { weekday: "short" })}: ${out[k] ? `empty ${out[k]} of 16 hours` : "in stock all day"}` });
      c.style.setProperty("--e", out[k] / 16);
      return c;
    }));
    cells.append(html("span", { className: "sr", textContent: `${out.filter(Boolean).length} of 7 days with an empty shelf` }));
    const tr = html("tr", {}, html("td", {}, open), html("td", {}, cells), html("td", { className: "num left" }), html("td", { className: "num short" }));
    tr.dataset.sid = s.id;
    tr.addEventListener("click", () => ((state.sid = s.id), pickDay(), draw(), open.focus({ preventScroll: true })));
    return tr;
  }));
}
function fillGoods() {
  const sum = { over: 0, short: 0 };
  for (const tr of $("#goods").rows) {
    const v = outcome(state.data.series.find((s) => s.id === tr.dataset.sid)), on = tr.dataset.sid === state.sid;
    sum.over += v.over, sum.short += v.short;
    $(".left", tr).textContent = fmt(v.over);
    $(".short", tr).textContent = fmt(v.short);
    tr.classList.toggle("is-on", on);
    if (on) $("button", tr).setAttribute("aria-current", "true");
    else $("button", tr).removeAttribute("aria-current");
  }
  $("#goods-sum").textContent = `left ${fmt(sum.over, 1)}, short ${fmt(sum.short, 1)}`;
}

/* ---------- the chosen product's week ---------- */

/** The day with most lost sales, where the record misleads most. */
function pickDay() {
  const days = weekOf(current());
  state.day = days.reduce((a, d, k) => ((d.lost ?? 0) > (days[a].lost ?? 0) ? k : a), 0);
}
function describe(day) {
  const lines = [`${say(day.date, { weekday: "long", day: "numeric", month: "long" })}: `];
  if (day.sales == null) return lines[0] + "no record.";
  lines.push(`${fmt(day.sales, 1)} sold. `);
  const out = outHours(day.status);
  if (!out.length) return lines.join("") + "In stock all day, so this is demand.";
  lines.push(`Shelf empty ${runs(out).map(([a, b]) => `${a}:00–${b}:00`).join(", ")}. `);
  if (day.lost > 0) lines.push(`About ${fmt(day.lost)} more would have sold, estimated in hindsight.`);
  else if (day.lost === 0) lines.push("Those hours usually sell almost nothing, so the estimated loss rounds to zero.");
  else lines.push(`In stock for less than ${pct(state.scores.method.min_cover, 0, false)} of a usual day’s sales, too little to estimate the loss.`);
  return lines.join("");
}
function row(name, cells) {
  const tr = $(`[data-row="${name}"]`);
  while (tr.cells.length > 1) tr.deleteCell(1);
  tr.append(...cells.map((c, k) => {
    const td = html("td", { className: k === state.day ? "is-on" : "" });
    td.append(...[c].flat());
    return td;
  }));
}
function drawDays() {
  const s = current(), days = weekOf(s), fc = s.fc[state.model][state.origin], orders = fc.map((q) => orderAt(q, state.share));
  const head = $("#days thead tr");
  while (head.cells.length > 1) head.deleteCell(1);
  head.append(...days.map((d, k) => {
    const b = html("button", { type: "button" }, html("b", { textContent: say(d.date, { weekday: "short" }) }), ` ${dshort(d.date)}`);
    b.setAttribute("aria-pressed", String(k === state.day));
    b.addEventListener("click", () => ((state.day = k), drawDays(), $("#days thead").querySelectorAll("button")[k].focus()));
    const th = html("th", { scope: "col", className: k === state.day ? "is-on" : "" }, b);
    return th;
  }));
  row("stock", days.map((d) => {
    const out = outHours(d.status), strip = html("span", { className: "strip" });
    strip.append(...Array.from({ length: CLOSE - OPEN }, (_, h) => html("i", { className: out.includes(OPEN + h) ? "out" : "" })));
    return [strip, html("span", { className: out.length ? "hrs" : "hrs full", textContent: out.length ? `empty ${out.length} h` : "in stock" })];
  }));
  row("order", orders.map((v) => fmt(v)));
  row("sold", days.map((d) => (d.sales == null ? "–" : fmt(d.sales))));
  row("lost", days.map((d) => (d.lost > 0 ? fmt(d.lost) : !d.stockout ? "none" : d.lost === 0 ? "0.00" : "unknown")));
  row("result", days.map((d, k) => {
    const v = verdict([d], [fc[k]], state.share);
    if (v.skipped) return html("span", { className: "dim", textContent: "unknown" });
    return v.short >= 0.005 ? html("span", { className: "is-short", textContent: `${fmt(v.short)} short` }) : `${fmt(v.over)} left`;
  }));
  drawPlot(days, fc, orders);
  drawHours(days[state.day]);
}

/** One scale for the week whatever the model, so that a change of model moves only the forecast and the orders. */
function drawPlot(days, fc, orders) {
  const svg = $("#plot"), W = svg.clientWidth, H = svg.clientHeight, s = current();
  if (!W || !H) return;
  const most = Math.max(...days.map((d) => (d.sales ?? 0) + (d.lost ?? 0)), ...Object.values(s.fc).flatMap((by) => by[state.origin].map((q) => q[2])));
  const step = [0.1, 0.2, 0.5, 1, 2].find((v) => most / v <= 5.5) ?? 5, top = most * 1.04;
  const y = (v) => H - 1 - (v / top) * (H - 10), col = W / 7, axis = $("#axis"), A = axis.clientWidth;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`), axis.setAttribute("viewBox", `0 0 ${A} ${H}`);
  svg.replaceChildren(), axis.replaceChildren();
  el("rect", { x: state.day * col, y: 0, width: col, height: H, class: "col-on" }, svg);
  for (let v = 0; v <= top; v += step) {
    el("line", { x1: 0, x2: W, y1: y(v), y2: y(v), class: v ? "grid" : "base" }, svg);
    if (y(v) > 8) el("text", { x: A - 6, y: Math.min(H - 2, y(v) + 4), "text-anchor": "end" }, axis).textContent = +v.toFixed(1);
  }
  days.forEach((d, k) => {
    const x = k * col, bar = Math.min(56, col * 0.42), at = x + col / 2;
    el("rect", { x: x + col * 0.1, width: col * 0.8, y: y(fc[k][2]), height: y(fc[k][0]) - y(fc[k][2]), class: "band" }, svg);
    if (d.sales != null) el("rect", { x: at - bar / 2, width: bar, y: y(d.sales), height: H - 1 - y(d.sales), class: "sold" }, svg);
    if (d.lost > 0) el("rect", { x: at - bar / 2 + 0.75, width: bar - 1.5, y: y(d.sales + d.lost), height: y(d.sales) - y(d.sales + d.lost), class: "lost" }, svg);
    el("line", { x1: x + col * 0.1, x2: x + col * 0.9, y1: y(orders[k]), y2: y(orders[k]), class: "order" }, svg);
  });
  const hatch = el("pattern", { id: "hatch", width: 6, height: 6, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, el("defs", {}, svg));
  el("rect", { width: 6, height: 6, fill: "#fff" }, hatch), el("rect", { width: 2, height: 6, class: "hatch" }, hatch);
}
$("#plot").addEventListener("click", (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  state.day = Math.min(6, Math.floor(((e.clientX - r.left) / r.width) * 7));
  drawDays();
});

/** Units per hour of the chosen day; the estimate is spread evenly over the empty hours. */
function drawHours(day) {
  $("#says").textContent = describe(day);
  const svg = $("#hours"), W = svg.clientWidth, H = svg.clientHeight;
  svg.replaceChildren();
  if (!W || !H || day.sales == null) return;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  const at = Array.from({ length: 25 }, (_, h) => stateAt(day, h)), per = at.slice(1).map((s, h) => ({ sold: s.sold - at[h].sold, lost: s.lost - at[h].lost }));
  const top = Math.max(...per.map((p) => p.sold + p.lost), 0.01), foot = 20, y = (v) => H - foot - (v / top) * (H - foot - 4), w = W / 24, out = outHours(day.status);
  for (const [a, b] of runs(out)) el("rect", { x: a * w, width: (b - a) * w, y: 0, height: H - foot, class: "empty" }, svg);
  per.forEach((p, h) => {
    if (p.sold > 0) el("rect", { x: h * w + 1.5, width: w - 3, y: y(p.sold), height: H - foot - y(p.sold), class: "sold" }, svg);
    if (p.lost > 0) el("rect", { x: h * w + 2, width: w - 4, y: y(p.sold + p.lost), height: y(p.sold) - y(p.sold + p.lost), class: "lost" }, svg);
    if (h && h % (w < 20 ? 6 : 2) === 0) el("text", { x: h * w, y: H - 5, "text-anchor": "middle" }, svg).textContent = `${h}:00`;
  });
  el("line", { x1: 0, x2: W, y1: H - foot, y2: H - foot, class: "base" }, svg);
}

/** All days of the series, small, with the nine forecast weeks to choose from. */
function drawSeason() {
  const s = current(), svg = $("#season"), n = s.sales.length, H = 60, ran = s.stockout.filter((x) => x > 0).length;
  $("#product").textContent = title(s);
  $("#product-sum").textContent = `ran out on ${ran} of ${s.stockout.filter((x) => x != null).length} days`;
  svg.setAttribute("viewBox", `0 0 ${n * 10} ${H}`);
  svg.setAttribute("preserveAspectRatio", "none");
  svg.replaceChildren();
  const top = Math.max(...s.sales.map((v, i) => (v ?? 0) + (s.lost[i] ?? 0))), y = (v) => (v / top) * (H - 2);
  s.sales.forEach((v, i) => {
    if (v == null) return;
    el("rect", { x: i * 10 + 1.5, y: H - y(v), width: 7, height: y(v), class: "sold" }, svg);
    if (s.lost[i] > 0) el("rect", { x: i * 10 + 1.5, y: H - y(v + s.lost[i]), width: 7, height: y(s.lost[i]), class: "gone" }, svg);
  });
  for (const b of $("#weeks").children) {
    b.style.left = `${(100 * (originIndex(s, b.dataset.origin) + 1)) / n}%`;
    b.style.width = `${700 / n}%`;
    b.setAttribute("aria-pressed", String(b.dataset.origin === state.origin));
  }
}

/* ---------- the order rule and what it comes to ---------- */

function drawRule() {
  const v = outcome(current());
  const part = (name, value, cls = "") => html("div", { className: cls }, html("dt", { textContent: name }), html("dd", { textContent: value }));
  $("#verdict").replaceChildren(part("Left over", fmt(v.over)), part("Short", fmt(v.short), "is-short"), part("Demand, estimated", fmt(v.demand)));
  $("#skipped").textContent = v.skipped ? `${v.skipped} day${v.skipped > 1 ? "s" : ""} not counted: the shelf was empty too long to estimate demand.` : "All seven days counted.";
  $("#share").value = Math.round(state.share * 100);
  $("#share-now").textContent = `${+(state.share * 10).toFixed(1)} day${state.share === 0.1 ? "" : "s"} in 10`;
  const all = Object.keys(state.data.meta.models).map((m) => [m, state.data.series.map((s) => outcome(s, m)).reduce((a, r) => ({ over: a.over + r.over, short: a.short + r.short }))]);
  for (const [m, r] of all) {
    const tr = $(`#models tr[data-model="${m}"]`);
    $("input", tr).checked = m === state.model;
    tr.classList.toggle("is-on", m === state.model);
    $(".left", tr).textContent = fmt(r.over, 1);
    $(".short", tr).textContent = fmt(r.short, 1);
  }
}
function buildControls() {
  const { meta } = state.data;
  $("#models").append(...Object.entries(meta.models).map(([key, label]) => {
    const input = html("input", { type: "radio", name: "model", value: key });
    input.addEventListener("change", () => ((state.model = key), update()));
    const tr = html("tr", {}, html("td", {}, html("label", {}, input, html("span", { textContent: label }))), html("td", { className: "num left" }), html("td", { className: "num short" }));
    tr.dataset.model = key;
    return tr;
  }));
  $("#share").addEventListener("input", (e) => ((state.share = e.target.value / 100), update()));
  $("#weeks").append(...meta.origins.map((o) => {
    const first = new Date(Date.parse(o) + DAY), b = html("button", { type: "button" }, html("span", { textContent: dshort(first) }));
    b.dataset.origin = o;
    b.setAttribute("aria-label", `${dshort(first)}, the week from ${say(first, { weekday: "long", day: "numeric", month: "long" })}`);
    b.addEventListener("click", () => ((state.origin = o), drawGoods(), pickDay(), draw()));
    return b;
  }));
  $("#csv").addEventListener("click", () => {
    const lines = [["store", "product", "date", "order", "forecast_low", "forecast_mid", "forecast_high"]];
    for (const s of state.data.series) weekOf(s).forEach((d, k) => {
      const q = s.fc[state.model][state.origin][k];
      lines.push([s.store, s.product, d.date.toISOString().slice(0, 10), orderAt(q, state.share).toFixed(3), ...q]);
    });
    const a = html("a", { href: URL.createObjectURL(new Blob([lines.map((l) => l.join(",")).join("\r\n") + "\r\n"], { type: "text/csv" })), download: `orders-${new Date(Date.parse(state.origin) + DAY).toISOString().slice(0, 10)}.csv` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
}
const update = () => (fillGoods(), drawDays(), drawRule());
const draw = () => (drawSeason(), update());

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
  const sx = (v) => ((v - span[0]) / (span[1] - span[0])).toFixed(4);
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
        <td class="forest-cell"><span class="forest" style="--lo:${sx(wl)}; --v:${sx(w)}; --hi:${sx(wh)}" aria-hidden="true"></span><span class="sr">${wl.toFixed(3)} to ${wh.toFixed(3)}</span></td>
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
    el("line", { x1: m.l, x2: W - m.r, y1: y(t), y2: y(t), stroke: "var(--line)" }, svg);
    el("text", { x: m.l - 6, y: y(t) + 3.5, "text-anchor": "end" }, ax).textContent = t.toFixed(2);
  }
  for (const a of [0, 0.25, 0.5, 0.75, 1]) el("text", { x: x(a), y: H - 16, "text-anchor": "middle" }, ax).textContent = a === 0 ? "0" : a === 1 ? "all" : a;
  el("text", { class: "lbl", x: x(0.5), y: H - 2, "text-anchor": "middle" }, svg).textContent = "share of lost sales added";
  el("text", { class: "lbl", x: 2, y: 9 }, svg).textContent = "WQL on in-stock days, lower is better";
  el("line", { x1: x(0.25), x2: x(0.25), y1: m.t, y2: H - m.b, stroke: "var(--order)", "stroke-dasharray": "3 3" }, svg);
  const names = { "chronos3-small": ["Chronos-3 small", "var(--order)"], "timesfm2.5": ["TimesFM 2.5", "var(--ink)"] };
  for (const [k, pts] of Object.entries(g)) {
    const [name, col] = names[k];
    el("path", { d: pts.map((p, i) => `${i ? "L" : "M"}${x(p.alpha)},${y(p.WQL)}`).join(""), fill: "none", stroke: col, "stroke-width": 2 }, svg);
    for (const p of pts) el("circle", { cx: x(p.alpha), cy: y(p.WQL), r: p.alpha === 0.25 ? 4 : 2.6, fill: p.alpha === 0.25 ? col : "#fff", stroke: col, "stroke-width": 1.6 }, svg);
    const last = pts[pts.length - 1];
    const t = el("text", { x: x(1) + 6, y: y(last.WQL) + 4, fill: col, "font-size": 13, "font-weight": 600 }, svg);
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
  const set = (k, v) => document.querySelectorAll(`[data-k="${k}"]`).forEach((n) => (n.textContent = v));
  set("bias0", pct(by["chronos3-small"][st].bias[0]));
  set("bias1", pct(by["chronos3-small+latent0.25"][st].bias[0]));
  set("wql0", by["chronos3-small"][st].WQL[0].toFixed(3));
  set("wql1", by["chronos3-small+latent0.25"][st].WQL[0].toFixed(3));
  const d = sc.recovery["chronos3-small"][st].WQL;
  set("wqlci", `paired difference ${signed(d[0])}, 95% CI ${signed(d[1])} to ${signed(d[2])}`);
  const raw = ["chronos3-small", "chronos3-base", "chronos2", "timesfm2.5"].map((k) => by[k]["all days"].WQL[0]);
  set("vsnaive", pct(Math.min(...raw) / by.snaive["all days"].WQL[0] - 1, 0));
  set("mincover", pct(sc.method.min_cover, 0, false));
  const full = ["chronos3-base", "timesfm2.5"].map((k) => [by[k][st].bias[0], by[k + "+latent"][st].bias[0]]);
  $("#alpha-note").textContent =
    `Adding all of it overshoots: on in-stock days the bias of Chronos-3 base goes from ${pct(full[0][0])} to ${pct(full[0][1])}, and of TimesFM 2.5 from ${pct(full[1][0])} to ${pct(full[1][1])}.`;
}

/* ---------- views ---------- */

const tabs = [...document.querySelectorAll("[role=tab]")];
function show(id) {
  if (!tabs.some((t) => t.hash === `#${id}`)) id = "orders";
  for (const t of tabs) {
    const on = t.hash === `#${id}`;
    t.setAttribute("aria-selected", String(on));
    t.tabIndex = on ? 0 : -1;
    $(t.hash).hidden = !on;
  }
}
for (const t of tabs) t.addEventListener("click", (e) => (e.preventDefault(), history.replaceState(null, "", t.hash), show(t.hash.slice(1))));
$(".tabs").addEventListener("keydown", (e) => {
  const by = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (!by) return;
  e.preventDefault();
  const next = tabs[(tabs.indexOf(document.activeElement) + by + tabs.length) % tabs.length];
  next.focus();
  next.click();
});
addEventListener("hashchange", () => show(location.hash.slice(1)));

/* ---------- start ---------- */

async function start() {
  const [data, scores] = await Promise.all(["series", "scores"].map((f) => fetch(`data/${f}.json`).then((r) => r.json())));
  Object.assign(state, { data, scores, model: Object.keys(data.meta.models)[0] });
  buildControls();
  // open on the week with the largest estimated loss relative to its sales, so the first view shows the point
  let best = 0;
  for (const s of data.series)
    for (const o of data.meta.origins) {
      const at = originIndex(s, o) + 1, sum = (list) => list.slice(at, at + 7).reduce((a, b) => a + (b ?? 0), 0);
      const known = s.stockout.slice(at, at + 7).filter((x, k) => !x || s.lost[at + k] != null).length;
      const full = s.stockout.slice(at, at + 7).filter((x) => x === 0).length;
      const score = known === 7 && full >= 2 && full <= 4 ? sum(s.lost) / sum(s.sales) : 0;
      if (score > best) (best = score), (state.sid = s.id), (state.origin = o);
    }
  drawTable();
  drawAlpha();
  fillFacts();
  const seg = [...document.querySelectorAll("#subset-seg button")];
  for (const b of seg) b.addEventListener("click", () => {
    state.subset = b.dataset.subset;
    for (const o of seg) o.setAttribute("aria-checked", String(o === b)), (o.tabIndex = o === b ? 0 : -1);
    drawTable();
  });
  $("#subset-seg").addEventListener("keydown", (e) => {
    if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    const other = seg.find((b) => b.getAttribute("aria-checked") !== "true");
    other.click();
    other.focus();
  });
  drawGoods();
  pickDay();
  show(location.hash.slice(1));
  draw();
  $("#goods .is-on").scrollIntoView({ block: "nearest" });
  new ResizeObserver(drawDays).observe($(".week"));
  document.documentElement.dataset.ready = "true";
}

start().catch((e) => {
  $("#says").textContent = "The data could not be loaded. Reload the page to try again.";
  console.error(e);
});
