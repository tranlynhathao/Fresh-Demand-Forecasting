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
  await page.locator(".bay").first().waitFor();
  return { page, errors, close: () => context.close() };
}
const orders = (page) => page.locator(".rail i").allTextContents().then((all) => all.map(Number));
/** The share of a bay covered with yellow fruit. */
const filled = (page, bay) =>
  page.locator("#pile").evaluate((c, k) => {
    const w = Math.floor(c.width / 7), { data } = c.getContext("2d").getImageData(k * w, 40, w, c.height - 40);
    let n = 0;
    for (let i = 0; i < data.length; i += 4) n += data[i] > 200 && data[i + 1] > 150 && data[i + 2] < 90;
    return n / (data.length / 4);
  }, bay);

const tests = {
  async "each sign shows the recorded sales and the hours without stock"() {
    const { page, errors, close } = await open();
    const s = series.find((x) => x.id === "235_530"), first = (Date.parse("2025-05-26") - Date.parse(s.start)) / 86400000;
    assert.match(await page.locator("#goods-name").textContent(), /Store 235, product 530/);
    assert.deepEqual(await page.locator(".price b").allTextContents(), s.sales.slice(first, first + 7).map((v) => v.toFixed(1)));
    assert.deepEqual(await page.locator(".price small").allTextContents(), s.stockout.slice(first, first + 7).map((h) => (h ? `empty ${h} h` : "sold")));
    assert.deepEqual(errors, []);
    await close();
  },
  async "the clock empties and fills the shelf"() {
    const { page, errors, close } = await open();
    const set = (v) => page.locator("#time").evaluate((e, x) => ((e.value = x), e.dispatchEvent(new Event("input", { bubbles: true }))), v);
    await page.waitForTimeout(100);
    const end = await filled(page, 5);
    await set(8);
    await page.waitForTimeout(100);
    assert.equal(await page.locator("#time-now").textContent(), "8:00");
    const morning = await filled(page, 5);
    assert.ok(morning < end / 2, `fewer fruits stand there in the morning: ${morning}, ${end}`);
    await set(22);
    await page.waitForTimeout(100);
    assert.equal(await filled(page, 5), end);
    assert.deepEqual(errors, []);
    await close();
  },
  async "the week runs by itself until closing and every fruit lands"() {
    const { page, errors, close } = await open({ reducedMotion: "no-preference" });
    await page.waitForFunction(() => parseInt(document.querySelector("#time-now").textContent) < 21);
    await page.waitForFunction(() => document.querySelector("#time-now").textContent === "22:00");
    await page.waitForTimeout(1600);
    const still = await open();
    await still.page.waitForTimeout(150);
    for (const bay of [0, 1, 4, 5]) assert.ok(Math.abs((await filled(page, bay)) - (await filled(still.page, bay))) < 0.004, `bay ${bay}`);
    assert.deepEqual(errors, []);
    await Promise.all([close(), still.close()]);
  },
  async "an order follows the slider, a dragged rail and the chosen model"() {
    const { page, errors, close } = await open();
    const s = series.find((x) => x.id === "235_530"), week = (m, q) => s.fc[m]["2025-05-25"].map((d) => d[q]);
    const same = (shown, exact) => shown.forEach((v, k) => assert.ok(Math.abs(v - exact[k]) < 0.0501, `day ${k}: ${v}, ${exact[k]}`));
    const [own, other] = Object.keys(meta.models);
    same(await orders(page), week(own, 1));
    const share = page.locator("#share");
    await share.focus();
    await page.keyboard.press("End");
    same(await orders(page), week(own, 2));
    assert.equal(await page.locator("#share-now").textContent(), "9 days in 10");
    await page.locator("#model").selectOption(other);
    same(await orders(page), week(other, 2));
    const rail = await page.locator(".rail").nth(3).boundingBox(), before = await orders(page);
    await page.mouse.move(rail.x + 150, rail.y + 4);
    await page.mouse.down();
    await page.mouse.move(rail.x + 150, rail.y + 34, { steps: 4 });
    await page.mouse.up();
    const after = await orders(page);
    after.forEach((v, k) => assert.ok(v < before[k], `day ${k} is ordered lower`));
    assert.ok(Number(await share.inputValue()) < 90);
    assert.deepEqual(errors, []);
    await close();
  },
  async "all products and weeks can be reached by keyboard, and none breaks the page"() {
    const { page, errors, close } = await open();
    await page.locator("#goods [aria-checked=true]").focus();
    const seen = new Set();
    for (const _ of series) {
      await page.keyboard.press("ArrowRight");
      seen.add(await page.locator("#goods-name").textContent());
      assert.equal(await page.locator("#goods [aria-checked=true]").count(), 1);
    }
    assert.equal(seen.size, series.length);
    for (let k = 0; k < meta.origins.length; k += 1) {
      await page.locator("#weeks button").nth(k).click();
      assert.equal(await page.locator(".bay").count(), 7);
      assert.doesNotMatch(await page.locator(".fridge").innerText(), /NaN|undefined|null/);
    }
    await page.getByRole("radio", { name: "All days" }).click();
    assert.match(await page.locator("#subset-note").textContent(), /61,018/);
    assert.deepEqual(errors, []);
    await close();
  },
  async "nothing sticks out at any width, and nothing on a sign runs into the price"() {
    const { page, errors, close } = await open({ viewport: { width: 390, height: 844 } });
    for (const width of [820, 1110, 1280, 1920, 390]) {
      await page.setViewportSize({ width, height: 844 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      const hit = await page.locator(".price").evaluateAll((all) => all.filter((p) => {
        const [b, tag] = ["b", "small"].map((s) => p.querySelector(s).getBoundingClientRect());
        return tag.right > b.left + 1 && tag.left < b.right - 1 && tag.bottom > b.top + 1 && tag.top < b.bottom - 1;
      }).length);
      assert.equal(hit, 0, `signs at ${width} px`);
    }
    const out = await page.locator(".price").evaluateAll((all) => all.filter((p) => p.scrollWidth > p.clientWidth + 1 || p.scrollHeight > p.clientHeight + 1).length);
    assert.equal(out, 0);
    assert.deepEqual(errors, []);
    await close();
  },
};

const results = await Promise.allSettled(Object.values(tests).map((run) => run()));
results.forEach((r, i) => console.log(r.status === "fulfilled" ? "ok  " : "FAIL", Object.keys(tests)[i], r.reason?.message ?? ""));
await browser.close();
server.close();
process.exit(results.some((r) => r.status === "rejected") ? 1 : 0);
