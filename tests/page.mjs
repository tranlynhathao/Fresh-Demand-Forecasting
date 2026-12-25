// The page in a browser, on the published data: node tests/page.mjs (needs Playwright; PLAYWRIGHT may name its folder)
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { extname, join } from "node:path";

const root = new URL("../web/", import.meta.url).pathname;
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? join(execSync("npm root -g").toString().trim(), "playwright"));
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml" };
const server = createServer(async (req, res) => {
  const path = new URL(req.url, "http://x").pathname.replace(/\/$/, "/index.html");
  const body = await readFile(join(root, path)).catch(() => null);
  res.writeHead(body ? 200 : 404, { "content-type": types[extname(path)] ?? "application/octet-stream" }).end(body);
}).listen(0);
await new Promise((ok) => server.once("listening", ok));
const home = `http://localhost:${server.address().port}/`;
const { series, meta } = JSON.parse(await readFile(join(root, "data/series.json"), "utf8"));
const browser = await chromium.launch();

async function open(options = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", ...options });
  const page = await context.newPage(), errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(home);
  await page.waitForSelector("[data-ready]");
  return { page, errors, close: () => context.close() };
}
const row = (page, name) => page.$$eval(`[data-row="${name}"] td`, (all) => all.map((td) => td.textContent));
const near = (shown, exact, e = 0.0051) => shown.forEach((v, k) => assert.ok(Math.abs(Number(v) - exact[k]) < e, `day ${k}: ${v}, ${exact[k]}`));
const first = series.find((x) => x.id === "235_530"), from = (Date.parse("2025-05-26") - Date.parse(first.start)) / 86400000;
const slice = (key) => first[key].slice(from, from + 7);

const tests = {
  async "products, week, hours, rule and comparison are seen together"() {
    for (const viewport of [{ width: 1440, height: 900 }, { width: 2560, height: 1355 }]) {
      const { page, errors, close } = await open({ viewport });
      const look = await page.evaluate(() => {
        const inside = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth; };
        const words = [...document.querySelectorAll("body *")].filter((e) => e.checkVisibility() && !e.children.length && e.textContent.trim() && !e.closest("svg"));
        return {
          scrolls: document.documentElement.scrollHeight - innerHeight,
          hidden: ["#goods tr", "#weeks button", "#days tr", "#plot", "#hours", "#share", "#verdict div", "#models tr", "#csv"].filter((q) => ![...document.querySelectorAll(q)].every(inside)),
          sizes: [...new Set(words.map((e) => parseFloat(getComputedStyle(e).fontSize)))],
        };
      });
      assert.deepEqual([look.scrolls, look.hidden], [0, []]);
      assert.ok(Math.max(...look.sizes) <= 20 && look.sizes.length <= 5, `type sizes ${look.sizes}`);
      assert.equal(await page.locator("#goods tr").count(), series.length);
      assert.deepEqual(errors, []);
      await close();
    }
  },
  async "the week shows the recorded sales, the empty hours and the estimate"() {
    const { page, errors, close } = await open();
    assert.equal(await page.textContent("#product"), "Store 235, product 530");
    near(await row(page, "sold"), slice("sales"));
    const out = slice("stockout"), lost = slice("lost");
    assert.deepEqual((await row(page, "stock")).map((t) => t.trim()), out.map((h) => (h ? `empty ${h} h` : "in stock")));
    assert.deepEqual(await row(page, "lost"), lost.map((v, k) => (v > 0 ? v.toFixed(2) : out[k] ? (v === 0 ? "0.00" : "unknown") : "none")));
    assert.match(await page.textContent("#says"), /^Tuesday 27 May: 0\.7 sold\. Shelf empty 12:00–22:00\. About 1\.45 more/);
    await page.click("#days thead th:nth-of-type(4) button");
    assert.match(await page.textContent("#says"), /^Thursday 29 May: 0\.3 sold\. In stock all day/);
    assert.deepEqual(errors, []);
    await close();
  },
  async "orders follow the rule and the chosen forecast, and the sums add up"() {
    const { page, errors, close } = await open();
    const week = (m, q) => first.fc[m]["2025-05-25"].map((d) => d[q]), [own, other] = Object.keys(meta.models);
    near(await row(page, "order"), week(own, 1));
    await page.locator("#share").focus();
    await page.keyboard.press("End");
    near(await row(page, "order"), week(own, 2));
    assert.equal(await page.textContent("#share-now"), "9 days in 10");
    await page.keyboard.press("Home");
    near(await row(page, "order"), week(own, 0));
    await page.check(`#models input[value="${other}"]`);
    near(await row(page, "order"), week(other, 0));
    const sums = await page.$$eval("#goods tr", (all) => all.map((tr) => [...tr.cells].slice(2).map((c) => Number(c.textContent))));
    const shown = await page.$eval("#models .is-on", (tr) => [...tr.cells].slice(1).map((c) => Number(c.textContent)));
    near(shown, [0, 1].map((k) => sums.reduce((a, r) => a + r[k], 0)), 0.15);
    const demand = slice("sales").reduce((a, v, k) => a + v + (slice("lost")[k] ?? 0), 0);
    near([await page.textContent("#verdict div:nth-child(3) dd")], [demand]);
    assert.deepEqual(errors, []);
    await close();
  },
  async "another product and another week, and the file of orders"() {
    const { page, errors, close } = await open({ acceptDownloads: true });
    await page.click('#goods tr[data-sid="533_484"]');
    assert.equal(await page.textContent("#product"), "Store 533, product 484");
    await page.click('#weeks [data-origin="2025-07-13"]');
    assert.match(await page.textContent("#days thead"), /Mon 14 Jul.*Sun 20 Jul/);
    const wait = page.waitForEvent("download");
    await page.click("#csv");
    const file = await wait, lines = (await readFile(await file.path(), "utf8")).trim().split("\r\n");
    assert.equal(file.suggestedFilename(), "orders-2025-07-14.csv");
    assert.equal(lines.length, 1 + 7 * series.length);
    const s = series[0], q = s.fc[Object.keys(meta.models)[0]]["2025-07-13"][0];
    assert.deepEqual(lines[1].split(","), [s.store, s.product, "2025-07-14", q[1].toFixed(3), ...q].map(String));
    // days whose loss cannot be estimated are said to be unknown, not counted as nothing
    const unknown = series.flatMap((x) => meta.origins.map((o) => [x, o, (Date.parse(o) - Date.parse(x.start)) / 86400000 + 1])).find(([x, , at]) => x.stockout.slice(at, at + 7).some((h, k) => h > 0 && x.lost[at + k] == null));
    await page.click(`#goods tr[data-sid="${unknown[0].id}"]`);
    await page.click(`#weeks [data-origin="${unknown[1]}"]`);
    assert.ok((await row(page, "result")).includes("unknown"));
    assert.match(await page.textContent("#skipped"), /not counted/);
    assert.deepEqual(errors, []);
    await close();
  },
  async "the scores and the method have their own views"() {
    const { page, errors, close } = await open();
    await page.click("#tab-scores");
    assert.equal(await page.locator("#score-table tbody tr:not(.group)").count(), 12);
    assert.match(await page.textContent("#score-table .best"), /Chronos-3 small, recovered demand.*0\.203.*−0\.5%/s);
    await page.click('[data-subset="all days"]');
    assert.match(await page.textContent("#score-table .best"), /Chronos-3 small.*0\.253/s);
    assert.equal(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight), 0);
    await page.keyboard.press("Escape");
    await page.focus("#tab-scores");
    await page.keyboard.press("ArrowRight");
    assert.ok(await page.locator("#method img").isVisible());
    assert.deepEqual(errors, []);
    await close();
  },
  async "a phone never scrolls sideways"() {
    for (const width of [390, 320]) {
      const { page, errors, close } = await open({ viewport: { width, height: 844 } });
      for (const tab of ["orders", "scores", "method"]) {
        await page.click(`#tab-${tab}`);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, tab);
      }
      assert.deepEqual(errors, []);
      await close();
    }
  },
};

const results = await Promise.allSettled(Object.values(tests).map((run) => run()));
results.forEach((r, i) => console.log(r.status === "fulfilled" ? "ok  " : "FAIL", Object.keys(tests)[i], r.reason?.message ?? ""));
await browser.close();
server.close();
process.exit(results.some((r) => r.status === "rejected") ? 1 : 0);
