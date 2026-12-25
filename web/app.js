// The page: a fridge with one week of one product, and the scores below it. Reads data/series.json and data/scores.json.
import { CLOSE, OPEN, arrivals, orderAt, outHours, runs, spot, stateAt, unitFor, verdict } from "./shelf.js";

const NS = "http://www.w3.org/2000/svg";
const $ = (s, el = document) => el.querySelector(s);
const DAY = 86400000;
const fmt = (x, d = 1) => x.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (x, d = 1, sign = true) => (x == null ? "–" : `${sign && x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x * 100).toFixed(d)}%`);
const signed = (x, d = 3) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(d)}`;
const dateOf = (start, i) => new Date(Date.parse(start + "T00:00:00Z") + i * DAY);
const say = (d, o) => d.toLocaleDateString("en-GB", { ...o, timeZone: "UTC" });
const dshort = (d) => say(d, { day: "numeric", month: "short" });
const calm = matchMedia("(prefers-reduced-motion: reduce)");

function el(tag, attrs = {}, parent) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
}

const state = { data: null, scores: null, sid: null, model: null, origin: null, share: 0.5, time: OPEN, subset: "fully stocked days" };
const current = () => state.data.series.find((s) => s.id === state.sid);
const originIndex = (s, origin) => Math.round((Date.parse(origin) - Date.parse(s.start)) / DAY);

/* ---------- fruit ---------- */

const FRUIT = [
  ["#e8372b", "#ff8d6b", "star"], ["#ff8a1f", "#ffc46b", "dot"], ["#7bbf2a", "#cdec7a", "dot"], ["#6b2d8f", "#b57ad6", "stem"],
  ["#ffcf1f", "#fff08a", "tip"], ["#d8265f", "#ff8fb0", "stem"], ["#2f8f4e", "#8fd69b", "star"], ["#f26a4b", "#ffc0a0", "stem"], ["#33479e", "#8b9be6", "star"],
];
/** One drawn fruit, `size` pixels wide. */
function fruit([dark, light, top], size) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const p = c.getContext("2d"), r = size / 2;
  p.translate(r, r);
  p.scale(r, r);
  const skin = p.createRadialGradient(-0.32, -0.38, 0.05, 0, 0, 1);
  skin.addColorStop(0, light), skin.addColorStop(0.45, dark), skin.addColorStop(1, dark);
  p.fillStyle = skin;
  p.beginPath(), p.arc(0, 0, 0.95, 0, 7), p.fill();
  p.fillStyle = "#00000024"; // the side turned away from the light
  p.beginPath(), p.arc(0, 0, 0.95, 0.1, 2.2), p.arc(-0.22, -0.25, 1.02, 1.75, 0.45, true), p.fill();
  p.fillStyle = p.strokeStyle = "#1c5a2e";
  p.lineWidth = 0.13, p.lineCap = "round";
  if (top === "star")
    for (let k = 0; k < 5; k += 1) p.beginPath(), p.moveTo(0.08, -0.5), p.lineTo(0.08 + 0.36 * Math.cos(k * 1.257 + 0.3), -0.5 + 0.22 * Math.sin(k * 1.257 + 0.3)), p.stroke();
  if (top === "stem") p.beginPath(), p.moveTo(0.05, -0.55), p.quadraticCurveTo(0.1, -0.8, 0.34, -0.88), p.stroke();
  if (top === "dot") p.beginPath(), p.arc(0.12, -0.5, 0.11, 0, 7), p.fill();
  if (top === "tip") p.fillStyle = "#d59a00", p.beginPath(), p.ellipse(0.1, -0.8, 0.2, 0.12, 0.2, 0, 7), p.fill();
  return c;
}
const looks = (sid) => FRUIT[state.data.series.findIndex((s) => s.id === sid) % FRUIT.length];

/* ---------- the shelf ---------- */

const canvas = $("#pile"), pen = canvas.getContext("2d");
let week = null; // what stands in the seven bays

function pickWeek() {
  const s = current(), first = originIndex(s, state.origin) + 1;
  const days = Array.from({ length: 7 }, (_, k) => {
    const i = first + k, date = dateOf(s.start, i);
    return { i, date, sales: s.sales[i], lost: s.lost[i], stockout: s.stockout[i] ?? 0, status: s.status[i] ?? 0, hours: s.hours[i] ?? new Array(24).fill(0) };
  });
  // one scale for the week whatever the model, so that switching models moves only the orders
  const forecasts = Object.values(s.fc).flatMap((by) => by[state.origin].map((q) => q[2]));
  week = { s, days, top: Math.max(...days.map((d) => (d.sales ?? 0) + (d.lost ?? 0)), ...forecasts) * 1.03 };
  buildBays();
  measure();
}

function measure() {
  const w = canvas.clientWidth, h = canvas.clientHeight, dots = Math.min(devicePixelRatio || 1, 3);
  if (w < 140 || !week) return; // the page is not laid out yet
  canvas.width = Math.round(w * dots), canvas.height = Math.round(h * dots);
  const bay = w / 7, inner = bay * 0.86, room = h - 34; // the light strip hangs above
  // the smallest fruit that still reads as fruit: as many as fit, in round units
  const size = Math.max(9, Math.min(30, inner / (Math.round(inner / 29) + 0.5)));
  const cols = Math.max(3, Math.floor(inner / size - 0.5)), wide = inner / (cols + 0.5);
  const rows = Math.floor((room / wide - 1) / 0.87) + 1;
  const unit = unitFor(week.top, cols * rows);
  const tall = (v) => (v / unit / cols) * 0.87 * wide;
  Object.assign(week, { w, h, dots, bay, cols, wide, unit, tall, left: (bay - inner) / 2, sprite: fruit(looks(week.s.id), Math.round(wide * dots)) });
  week.piles = week.days.map((d) => (d.sales == null ? { sold: [], lost: [] } : arrivals(d, unit)));
  $("#unit").innerHTML = `One fruit is ${unit} units sold; a dashed one would have sold, by an estimate made in hindsight. A bay is lit while there is stock. Yellow signs give the day's sales, in relative units because the data is published normalised, and the hours without stock.`;
  setOrders();
  paint();
}

let light = new Array(7).fill(1), asked = 0;
function paint() {
  asked = 0;
  if (!week?.piles) return;
  const { w, h, dots, bay, cols, wide, left, sprite, days, piles } = week, T = state.time;
  pen.setTransform(dots, 0, 0, dots, 0, 0);
  pen.clearRect(0, 0, w, h);
  let moving = false;
  days.forEach((day, b) => {
    const x0 = b * bay, now = stateAt(day, T), goal = day.sales == null ? 0 : now.stocked ? 1 : 0;
    light[b] += calm.matches ? goal - light[b] : (goal - light[b]) * 0.16;
    if (Math.abs(goal - light[b]) > 0.01) moving = true;
    else light[b] = goal;
    const lit = light[b];
    const back = pen.createLinearGradient(0, 0, 0, h);
    const mix = (on, off) => `rgb(${on.map((v, i) => Math.round(off[i] + (v - off[i]) * lit)).join(",")})`;
    back.addColorStop(0, mix([255, 255, 255], [20, 72, 70])), back.addColorStop(0.5, mix([214, 247, 233], [13, 56, 56])), back.addColorStop(1, mix([168, 228, 206], [8, 42, 43]));
    pen.fillStyle = back;
    pen.fillRect(x0, 0, bay + 1, h);
    // sixteen lamps, one for every opening hour
    const lamp = (bay * 0.86) / 16, out = outHours(day.status);
    for (let k = 0; k < 16; k += 1) {
      const passed = T > OPEN + k, on = !out.includes(OPEN + k);
      pen.fillStyle = !passed ? "#7fa39a" : on ? (lit > 0.5 ? "#ffc400" : "#ffe78a") : "#0a2426";
      pen.fillRect(x0 + left + k * lamp + 0.75, 9, lamp - 1.5, 7);
    }
    const place = (i, born, draw) => {
      const age = calm.matches ? (T >= born ? 9 : 0) : (T - born) / 0.7;
      if (age <= 0) return;
      const [cx, cy] = spot(i, cols), fall = Math.max(0, 1 - age) ** 2 * 150;
      draw(x0 + left + cx * wide, h - 3 - cy * wide - fall, Math.min(1, age * 3));
    };
    piles[b].sold.forEach((born, i) => place(i, born, (x, y, a) => ((pen.globalAlpha = a), pen.drawImage(sprite, x - wide / 2, y - wide / 2, wide, wide))));
    pen.strokeStyle = lit > 0.5 ? "#0b3b3a" : "#e9fff6";
    pen.lineWidth = 1.4;
    pen.setLineDash([wide * 0.17, wide * 0.14]);
    piles[b].lost.forEach((born, i) =>
      place(piles[b].sold.length + i, born, (x, y, a) => {
        pen.globalAlpha = a;
        pen.beginPath(), pen.arc(x, y, wide * 0.42, 0, 7), pen.stroke();
      }),
    );
    pen.setLineDash([]);
    pen.globalAlpha = 1;
    pen.fillStyle = "#0b3b3a30";
    if (b) pen.fillRect(x0 - 1, 0, 2, h);
  });
  if (moving) redraw();
}
const redraw = () => (asked ||= requestAnimationFrame(paint));

function describe(day) {
  const lines = [`${say(day.date, { weekday: "long", day: "numeric", month: "long" })}: `];
  if (day.sales == null) return lines[0] + "no record.";
  lines.push(`${fmt(day.sales)} sold. `);
  const out = outHours(day.status);
  if (!out.length) return lines.join("") + "In stock all day, so this is demand.";
  lines.push(`Out of stock ${runs(out).map(([a, b]) => `${a}:00–${b}:00`).join(", ")}. `);
  if (day.lost > 0) lines.push(`About ${fmt(day.lost)} more would have sold, estimated in hindsight.`);
  else if (day.lost === 0) lines.push("Those hours usually sell almost nothing, so the estimated loss rounds to zero.");
  else lines.push(`In stock for less than ${pct(state.scores.method.min_cover, 0, false)} of a usual day's sales, too little to estimate the loss.`);
  return lines.join("");
}

function buildBays() {
  $("#bays").replaceChildren(
    ...week.days.map((day) => {
      const bay = document.createElement("button"), out = outHours(day.status);
      bay.type = "button";
      bay.className = "bay";
      bay.setAttribute("aria-label", describe(day));
      bay.innerHTML = `<span class="band"></span><span class="rail"><i></i></span>
        <span class="price${out.length ? " is-out" : ""}"><span>${say(day.date, { weekday: "short" })} <em>${dshort(day.date)}</em></span><b>${day.sales == null ? "–" : fmt(day.sales)}</b><small>${out.length ? `<i>empty </i>${out.length} h` : "sold"}</small></span>`;
      const tell = () => ($("#says").textContent = describe(day));
      bay.addEventListener("pointerenter", tell);
      bay.addEventListener("focus", tell);
      bay.addEventListener("click", tell);
      return bay;
    }),
  );
  const worst = week.days.reduce((a, d) => ((d.lost ?? 0) > (a.lost ?? 0) ? d : a));
  $("#says").textContent = describe(worst);
}

/** Move the forecast band and the order rail of every bay, and say what the orders come to. */
function setOrders() {
  const fc = week.s.fc[state.model][state.origin], bottom = (v) => `${week.tall(v) + 3}px`;
  [...$("#bays").children].forEach((bay, k) => {
    const [low, , high] = fc[k], order = orderAt(fc[k], state.share);
    Object.assign(bay.querySelector(".band").style, { bottom: bottom(low), height: `${week.tall(high - low)}px` });
    bay.querySelector(".rail").style.bottom = bottom(order);
    bay.querySelector("i").textContent = fmt(order);
  });
  const v = verdict(week.days, fc, state.share);
  $("#verdict").innerHTML = `This week <b>${fmt(v.over)}</b> left over, <b>${fmt(v.short)}</b> short, against an estimated demand of ${fmt(v.demand)}${v.skipped ? `. ${v.skipped} day${v.skipped > 1 ? "s" : ""} left out: too little stock to estimate demand` : ""}.`;
  $("#share").value = state.share * 100;
  $("#share-now").textContent = `${+(state.share * 10).toFixed(1)} day${state.share === 0.1 ? "" : "s"} in 10`;
}

/** Drag a red rail up or down: the other days follow at the same share. */
$("#bays").addEventListener("pointerdown", (e) => {
  const rail = e.target.closest(".rail");
  if (!rail) return;
  e.preventDefault();
  const bays = $("#bays"), q = week.s.fc[state.model][state.origin][[...bays.children].indexOf(rail.parentElement)];
  const move = (ev) => {
    const want = (bays.getBoundingClientRect().bottom - ev.clientY - 3) / week.tall(1);
    let best = 0.1;
    for (let s = 10; s <= 90; s += 1) if (Math.abs(orderAt(q, s / 100) - want) < Math.abs(orderAt(q, best) - want)) best = s / 100;
    state.share = best;
    setOrders();
  };
  const end = () => (bays.classList.remove("dragging"), removeEventListener("pointermove", move), removeEventListener("pointerup", end), removeEventListener("pointercancel", end));
  bays.classList.add("dragging");
  addEventListener("pointermove", move);
  addEventListener("pointerup", end);
  addEventListener("pointercancel", end);
});

/* ---------- the clock ---------- */

const SETTLED = CLOSE + 3; // past closing, so that the last sales are counted and the last fruit has landed
let running = 0;
function setTime(clock) {
  const t = Math.min(CLOSE, clock);
  state.time = clock;
  $("#time").value = t;
  $("#time-now").textContent = `${Math.floor(t)}:${String(Math.floor((t % 1) * 60)).padStart(2, "0")}`;
  redraw();
}
function run(seconds = 5) {
  cancelAnimationFrame(running);
  if (calm.matches) return setTime(SETTLED);
  const began = performance.now();
  const step = (now) => {
    const t = Math.min(SETTLED, OPEN + (Math.max(0, now - began) / (seconds * 1000)) * (CLOSE - OPEN));
    setTime(t);
    if (t < SETTLED) running = requestAnimationFrame(step);
  };
  running = requestAnimationFrame(step);
}

/* ---------- product, week, model ---------- */

function buildControls() {
  const { meta, series } = state.data;
  $("#goods").append(
    ...series.map((s) => {
      const b = document.createElement("button"), out = s.stockout.filter((x) => x > 0).length;
      b.type = "button";
      b.setAttribute("role", "radio");
      b.dataset.sid = s.id;
      b.dataset.name = `Store ${s.store}, product ${s.product}: ran out on ${out} of ${s.stockout.filter((x) => x != null).length} days`;
      b.setAttribute("aria-label", b.dataset.name);
      b.append(fruit(looks(s.id), 96));
      b.addEventListener("click", () => choose(s.id));
      b.addEventListener("pointerenter", () => ($("#goods-name").textContent = b.dataset.name));
      b.addEventListener("pointerleave", () => name());
      return b;
    }),
  );
  $("#goods").addEventListener("keydown", (e) => {
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!by) return;
    e.preventDefault();
    const i = series.findIndex((s) => s.id === state.sid);
    choose(series[(i + by + series.length) % series.length].id);
    $("#goods [aria-checked=true]").focus();
  });
  for (const [key, label] of Object.entries(meta.models)) $("#model").add(new Option(label, key));
  $("#model").addEventListener("change", (e) => ((state.model = e.target.value), setOrders()));
  $("#share").addEventListener("input", (e) => ((state.share = e.target.value / 100), setOrders()));
  $("#time").addEventListener("input", (e) => (cancelAnimationFrame(running), setTime(+e.target.value >= CLOSE ? SETTLED : +e.target.value)));
  $("#play").addEventListener("click", () => run());
  $("#weeks").append(
    ...meta.origins.map((o) => {
      const b = document.createElement("button"), first = new Date(Date.parse(o) + DAY);
      b.type = "button";
      b.dataset.origin = o;
      b.innerHTML = `<span>${dshort(first)}</span>`;
      b.setAttribute("aria-label", `Week from ${say(first, { weekday: "long", day: "numeric", month: "long" })}`);
      b.addEventListener("click", () => ((state.origin = o), show(2.2)));
      return b;
    }),
  );
}

function name() {
  $("#goods-name").textContent = $(`#goods [data-sid="${state.sid}"]`).dataset.name;
}
function choose(sid) {
  state.sid = sid;
  show(2.2);
}
function show(seconds) {
  for (const b of $("#goods").children) {
    b.setAttribute("aria-checked", b.dataset.sid === state.sid);
    b.tabIndex = b.dataset.sid === state.sid ? 0 : -1;
  }
  for (const b of $("#weeks").children) b.setAttribute("aria-pressed", b.dataset.origin === state.origin);
  name();
  pickWeek();
  drawSeason();
  run(seconds);
}

/** All days of the series, small, with the nine forecast weeks to choose from. */
function drawSeason() {
  const s = current(), svg = $("#season"), n = s.sales.length, H = 62;
  svg.setAttribute("viewBox", `0 0 ${n * 10} ${H}`);
  svg.setAttribute("preserveAspectRatio", "none");
  svg.replaceChildren();
  const top = Math.max(...s.sales.map((v, i) => (v ?? 0) + (s.lost[i] ?? 0))), y = (v) => (v / top) * (H - 2);
  s.sales.forEach((v, i) => {
    if (v == null) return;
    el("rect", { x: i * 10 + 1, y: H - y(v), width: 8, height: y(v), fill: looks(s.id)[0] }, svg);
    if (s.lost[i] > 0) el("rect", { x: i * 10 + 1, y: H - y(v + s.lost[i]), width: 8, height: y(s.lost[i]), class: "gone" }, svg);
  });
  for (const b of $("#weeks").children) {
    const at = originIndex(s, b.dataset.origin) + 1;
    b.style.left = `${(100 * at) / n}%`;
    b.style.width = `${700 / n}%`;
  }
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
  el("line", { x1: x(0.25), x2: x(0.25), y1: m.t, y2: H - m.b, stroke: "var(--tomato)", "stroke-dasharray": "3 3" }, svg);
  const names = { "chronos3-small": ["Chronos-3 small", "var(--tomato)"], "timesfm2.5": ["TimesFM 2.5", "var(--ink)"] };
  for (const [k, pts] of Object.entries(g)) {
    const [name, col] = names[k];
    el("path", { d: pts.map((p, i) => `${i ? "L" : "M"}${x(p.alpha)},${y(p.WQL)}`).join(""), fill: "none", stroke: col, "stroke-width": 2 }, svg);
    for (const p of pts) el("circle", { cx: x(p.alpha), cy: y(p.WQL), r: p.alpha === 0.25 ? 4 : 2.6, fill: p.alpha === 0.25 ? col : "#fff", stroke: col, "stroke-width": 1.6 }, svg);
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
  const [data, scores] = await Promise.all(["series", "scores"].map((f) => fetch(`data/${f}.json`).then((r) => r.json())));
  state.data = data;
  state.scores = scores;
  state.model = Object.keys(data.meta.models)[0];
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
  for (const b of document.querySelectorAll("#subset-seg button"))
    b.addEventListener("click", () => {
      state.subset = b.dataset.subset;
      for (const o of document.querySelectorAll("#subset-seg button")) o.setAttribute("aria-checked", o === b);
      drawTable();
    });
  $("#subset-seg").addEventListener("keydown", (e) => {
    if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    const bs = [...document.querySelectorAll("#subset-seg button")];
    const other = bs.find((b) => b.getAttribute("aria-checked") !== "true");
    other.click();
    other.focus();
  });
  show(5);
  new ResizeObserver(measure).observe(canvas);
}

start().catch((e) => {
  $("#says").textContent = "The data could not be loaded.";
  console.error(e);
});
