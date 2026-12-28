// Seed: tests/ui/seeds/ringkasan-owner.seed.ts — run: pnpm ui:run tests/ui/ringkasan-owner.spec.ts
// HYG-AUDIT-72 browser evidence for the Ringkasan Owner weekly trend (UX-20; view.tsx, the kit's ChartCard) with data: eight weeks of K1 (money in, net of
// cash refunds) and K2 (services completed), one week net negative (a cash refund above that week's money in) and a quiet week (Rp0).
// The Owner signs in (enrols TOTP), opens /ringkasan/owner and the spec checks: the Recharts surface after hydration (else the SSR fallback
// svg with role=img and a meaningful aria-label) with both lines drawn; the legend names both series without internal codes; the main figures fit the first screen; the negative-week note; the Rp0 baseline
// (a reference line at the "Rp0" tick, the negative week's K1 point below it); the tooltip by keyboard (focus + arrow keys) and by pointer,
// each showing a rupiah value; the data table carries the negative week; no console error. Layout at 390/820/1180/1440 and 390 @ 200 % text,
// a full-page and a chart close-up screenshot at each.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/ringkasan-owner.spec.ts out-dir (scripts/ui-run.sh; docs/ui-runs.md).
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { targets } from "./support/layout.ts";
import { loaded } from "./support/loaded.ts";

if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("browser evidence (RUN_UI=1)", () => {});
} else {
  await run();
}

async function run() {
const { chromium } = await import(`${process.env.PLAYWRIGHT_CORE}/index.mjs`);
const BASE = process.env.BASE_URL!;
const OUT = process.argv[2];
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; ownerEmail: string; expected: [number, number][] };
mkdirSync(OUT, { recursive: true });
const report: Record<string, unknown> = { layout: {}, flow: [], console: [] };
const flow = report.flow as [string, unknown][];
function totp(secret: string): string {
  const a = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret.toUpperCase()].map((c) => a.indexOf(c).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const ctr = Buffer.alloc(8);
  ctr.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const m = createHmac("sha1", key).update(ctr).digest();
  const o = m[m.length - 1] & 15;
  return String((((m[o] & 0x7f) << 24) | (m[o + 1] << 16) | (m[o + 2] << 8) | m[o + 3]) % 1e6).padStart(6, "0");
}
type Locator = {
  first(): Locator; nth(i: number): Locator; locator(s: string): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string | RegExp): Locator;
  waitFor(o?: object): Promise<void>; click(): Promise<void>; fill(v: string): Promise<void>; focus(): Promise<void>; hover(o?: object): Promise<void>;
  innerText(): Promise<string>; allInnerTexts(): Promise<string[]>; textContent(): Promise<string | null>; count(): Promise<number>; getAttribute(n: string): Promise<string | null>;
  isVisible(): Promise<boolean>; screenshot(o: { path: string }): Promise<unknown>; boundingBox(): Promise<{ x: number; y: number; width: number; height: number } | null>;
  evaluate<T>(f: (e: Element) => T): Promise<T>;
};
type Page = {
  goto(u: string): Promise<unknown>; waitForURL(u: string | RegExp): Promise<void>; waitForTimeout(ms: number): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void>;
  getByLabel(t: string, o?: { exact?: boolean }): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string | RegExp, o?: { exact?: boolean }): Locator; locator(s: string): Locator;
  evaluate<T>(f: () => T): Promise<T>; screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>;
  addStyleTag(o: { content: string }): Promise<unknown>; keyboard: { press(k: string): Promise<void> }; mouse: { move(x: number, y: number): Promise<void>; click(x: number, y: number): Promise<void> };
  on(e: "console", f: (m: { type(): string; text(): string }) => void): void;
};
const rp = (n: number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n).replace(/\s/g, "").replace("-", "\u2212"); // model.ts rp and chart-format.ts: one minus on the whole page
const NEG = seed.expected.findIndex(([k1]) => k1 < 0);
const PATH = "/ringkasan/owner";
const TREND = "section[aria-labelledby=tren-h]";

async function signIn(page: Page) {
  await page.goto(`${BASE}/masuk`);
  await page.getByLabel("Email").fill(seed.ownerEmail);
  await page.getByLabel("Kata sandi").fill(seed.password);
  await page.getByRole("button", { name: "Masuk" }).click();
  await page.waitForURL(new RegExp(`^${BASE}/(?!masuk)[^?#]`)); // the landing page, past "/" (its streamed redirect must not overtake the next goto; HYG-AUDIT-70)
  await page.goto(`${BASE}${PATH}`);
  await page.waitForURL(`${BASE}/aktifkan-2fa`);
  await page.getByLabel("Kata sandi").fill(seed.password);
  await page.getByRole("button", { name: "Lanjut" }).click();
  const secret = (await page.getByLabel("Kunci autentikator").textContent())!.trim();
  await page.getByLabel("Masukkan kode 6 digit").fill(totp(secret));
  await page.getByRole("button", { name: "Aktifkan" }).click();
  await page.getByRole("checkbox", { name: "Kode sudah saya simpan" }).click(); // step 3 of the enrolment
  await page.getByRole("button", { name: "Selesai" }).click();
  await page.waitForURL(new RegExp(`^${BASE}/(?!masuk|aktifkan-2fa)[^?#]`)); // the landing page, past "/" (HYG-AUDIT-70)
}
// The page, hydrated: the h1 and the Recharts surface replacing the SSR fallback (a timeout here leaves the fallback; the flows say so).
async function open(page: Page) {
  await page.goto(`${BASE}${PATH}`);
  await page.getByRole("heading", { level: 1 }).waitFor(); await loaded(page);
  await page.locator(`${TREND} svg.recharts-surface`).waitFor({ timeout: 10_000 }).catch(() => undefined);
}
async function measure(page: Page, key: string, shot: string) {
  (report.layout as Record<string, unknown>)[key] = await page.evaluate(() => {
    const vis = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const ctl = [...document.querySelectorAll("main a, main button, main input:not([type=hidden]), main textarea, main select, main summary")].filter(vis);
    const chart = document.querySelector("section[aria-labelledby=tren-h] svg.recharts-surface");
    const cr = chart?.getBoundingClientRect();
    return {
      overflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth),
      smallest: ctl.map((e) => [Math.round(e.getBoundingClientRect().height), `${e.tagName}:${(e.textContent ?? "").trim().slice(0, 30)}`] as const)
        .filter(([hgt]) => hgt < 44).slice(0, 4).map(([hgt, d]) => `${hgt}:${d}`),
      squeezed: [...document.querySelectorAll("main dd, main dt, main p, main span")].filter((e) => {
        const r = e.getBoundingClientRect();
        const cs = getComputedStyle(e);
        const em = parseFloat(cs.fontSize);
        const lh = parseFloat(cs.lineHeight) || em * 1.2;
        return !e.classList.contains("sr-only") && cs.display !== "inline" && r.width > 0 && r.width < 4 * em && r.height > 3 * lh && (e.textContent ?? "").trim().length > 4;
      }).map((e) => `${e.tagName}:${(e.textContent || "").trim().slice(0, 30)}`),
      wide: [...document.querySelectorAll("main *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 3)
        .map((e) => `${e.tagName}.${(e.className || "").toString().slice(0, 40)}:${(e.textContent || "").slice(0, 30)}@${e.getBoundingClientRect().right.toFixed(1)}`),
      chart: cr ? { w: Math.round(cr.width), h: Math.round(cr.height), right: Math.round(cr.right) } : null,
      // y-axis ticks the chart drew (clipped tick labels would read short here)
      ticks: [...document.querySelectorAll("section[aria-labelledby=tren-h] .recharts-yAxis-tick-labels .recharts-cartesian-axis-tick-value")].map((e) => (e.textContent ?? "").trim()),
    };
  });
  Object.assign((report.layout as Record<string, object>)[key], await targets(page));
  await page.screenshot({ path: `${OUT}/${shot}.png`, fullPage: true });
  await page.locator(TREND).screenshot({ path: `${OUT}/${shot}-chart.png` });
}

const onConsole = (m: { type(): string; text(): string }) =>
  m.type() === "error" && !m.text().includes("caret-color") && !m.text().includes("status of 404") && (report.console as string[]).push(m.text().slice(0, 200));

const browser = await chromium.launch();
try {
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": "203.0.113.72" } });
  const page: Page = await c.newPage();
  page.on("console", onConsole);
  await signIn(page);

  // 200 % text the way a user has it: present before the page renders (Recharts measures tick text when it renders), so that
  // width runs in its own page whose every document starts with the larger root size. Same context, same signed-in session.
  const big = (await c.newPage()) as Page & { addInitScript(f: () => void): Promise<void> };
  big.on("console", onConsole);
  await big.addInitScript(() => {
    // on <html> itself, before any script runs (an init script can run before <html> exists: wait for it then)
    const apply = () => document.documentElement?.style.setProperty("font-size", "200%", "important");
    if (document.documentElement) apply();
    else new MutationObserver((_, o) => { if (document.documentElement) { apply(); o.disconnect(); } }).observe(document, { childList: true });
  });
  // The header's two links and the primary are in the page at every width; on a phone the links show their icon and keep their name.
  for (const [w, icons] of [[390, true], [1180, false]] as const) {
    await page.setViewportSize({ width: w, height: 900 });
    await open(page);
    const head = page.locator("main:visible [data-slot=page-header]");
    const links = [head.getByRole("link", { name: "Ekspor" }), head.getByRole("link", { name: "Rekap Harian" })];
    const shown = await Promise.all(links.map((l) => l.isVisible()));
    const text = await Promise.all(links.map((l) => l.locator("span").first().evaluate((e) => e.getBoundingClientRect().width > 2)));
    const flows = await head.locator("[data-slot=page-primary]").evaluate((e) => getComputedStyle(e).position !== "fixed");
    flow.push([`header at ${w} px: both links ${icons ? "as icons with their name" : "with their text"}, the primary beside them`,
      shown.every(Boolean) && text.every((v) => v !== icons) && flows]);
  }
  for (const [w, zoom] of [[390, 1], [390, 2], [820, 1], [1180, 1], [1440, 1]] as const) {
    const pg: Page = zoom === 2 ? big : page;
    await pg.setViewportSize({ width: w, height: 900 });
    await open(pg);
    await pg.waitForTimeout(300); // the ResponsiveContainer settles after a resize
    await measure(pg, `owner-${w}${zoom === 2 ? "@200%" : ""}`, `ringkasan-owner-${w}${zoom === 2 ? "-200" : ""}`);
    if (zoom === 2) {
      // NFR-4: axis labels follow the user's text size (rem), and the Y axis widens to fit them (no clipped "Rp1,5 jt").
      const ax = await pg.evaluate(() => {
        // Recharts 3 has no per-axis class on the tick text: Y labels sit left of the plot area, X labels below it.
        const plot = document.querySelector(".recharts-cartesian-grid")?.getBoundingClientRect();
        const ticks = [...document.querySelectorAll(".recharts-cartesian-axis-tick-value")] as SVGGraphicsElement[];
        const t = plot ? ticks.filter((e) => e.getBoundingClientRect().right <= plot.left + 1) : [];
        const x = (plot ? ticks.filter((e) => e.getBoundingClientRect().top >= plot.bottom - 1) : []).map((e) => e.getBoundingClientRect()).sort((a, b) => a.left - b.left);
        const overlapX = x.some((r, i) => i > 0 && r.left < x[i - 1].right - 0.5);
        const edge = ticks[0]?.ownerSVGElement?.getBoundingClientRect().right ?? 0;
        return { n: t.length, nx: x.length, overlapX, cutX: x.some((r) => r.right > edge + 0.5), size: t.length ? parseFloat(getComputedStyle(t[0]).fontSize) : 0, clipped: t.filter((e) => e.getBoundingClientRect().left < (e.ownerSVGElement?.getBoundingClientRect().left ?? 0) - 0.5).length };
      });
      flow.push(["axis label font size at 200 % text (px)", ax.size]);
      flow.push(["axis labels scale with 200 % text (>= 20 px)", ax.size >= 20]);
      flow.push(["Y-axis labels present and unclipped at 200 % text", ax.n > 0 && ax.clipped === 0]);
      flow.push(["X-axis week labels do not overlap at 200 % text", ax.nx > 0 && !ax.overlapX]);
      flow.push(["the last X-axis label is whole at 200 % text", ax.nx > 0 && !ax.cutX]);
    }
  }

  // The arrangement follows the page's own width (ADAPTIVE.md 4.1): how many blocks stand beside the chart, each row closed at the right edge,
  // blocks in reading order, nothing sideways.
  for (const [w, height, across] of [[768, 1024, 1], [1024, 768, 2], [1440, 900, 2], [1920, 1080, 3], [2560, 1440, 4]] as const) {
    await page.setViewportSize({ width: w, height });
    await open(page);
    const at = await page.evaluate(() => {
      const grid = document.querySelector("main [data-slot=dashboard-grid]")!.getBoundingClientRect();
      const cells = [...document.querySelectorAll("main [data-slot=dashboard-cell]")].map((e) => e.getBoundingClientRect());
      const rows = [...new Set(cells.map((c) => Math.round(c.top)))].map((t) => cells.filter((c) => Math.round(c.top) === t));
      return {
        across: rows[0].length, closed: rows.every((r) => Math.abs(Math.max(...r.map((c) => c.right)) - grid.right) < 1.5),
        order: cells.every((c, i) => i === 0 || c.top > cells[i - 1].top + 1 || c.left > cells[i - 1].left), sideways: document.documentElement.scrollWidth - document.documentElement.offsetWidth,
      };
    });
    flow.push([`${w} x ${height}: ${across} across in the chart's row, rows closed, reading order, nothing sideways`, at.across === across && at.closed && at.order && at.sideways <= 0]);
    await page.screenshot({ path: `${OUT}/ringkasan-owner-${w}x${height}.png`, fullPage: true });
  }

  // the numbers come first: at 390 x 844 the first figure is above the tab bar, at 1440 x 900 the whole main row is in view
  const figures = () => page.evaluate(() => {
    const cards = [...document.querySelectorAll('main [role=group][aria-label="Angka utama"] > section')].map((e) => e.getBoundingClientRect());
    return { n: cards.length, first: cards[0]?.bottom ?? Infinity, last: Math.max(...cards.map((r) => r.bottom)), heights: new Set(cards.map((r) => Math.round(r.height))).size };
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  flow.push(["390 x 844: the first figure is visible above the tab bar", (await figures()).first <= 787]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  const row = await figures();
  flow.push(["1440 x 900: all four main figures visible, one height", row.n === 4 && row.last <= 900 && row.heights === 1]);
  const trend = page.locator(TREND);
  const surface = trend.locator("svg.recharts-surface");
  const slider = trend.getByRole("slider");
  const hydrated = (await surface.count()) === 1;
  flow.push(["trend heading", (await trend.locator("h2").innerText()).trim()]);
  flow.push(["chart renders: Recharts surface after hydration", hydrated]); // the fallback alone would skip the checks below
  if (hydrated) {
    const name = (await slider.getAttribute("aria-label")) ?? "";
    flow.push(["focusable chart has the fallback's accessible name", name.includes("uang masuk") && name.includes("layanan selesai")]);
    const curves = await trend.locator("path.recharts-line-curve").count();
    const drawn = await trend.locator("path.recharts-line-curve").first().getAttribute("d");
    flow.push(["chart renders: two lines (K1, K2) drawn", curves === 2 && !!drawn && drawn.length > 10]);
  } else {
    const fb = trend.locator("svg[role=img]");
    const label = (await fb.count()) ? await fb.first().getAttribute("aria-label") : null;
    flow.push(["chart renders: fallback svg role=img with a meaningful aria-label", !!label && label.includes("uang masuk") && label.includes("layanan selesai")]);
  }
  const legend = await trend.getByRole("list", { name: "Keterangan grafik" }).innerText();
  flow.push(["legend shows K1 and K2", legend.includes("Uang masuk") && legend.includes("Layanan selesai") && !/\(K\d/.test(legend)]);
  const note = trend.getByText(/Di bawah garis Rp0 berarti/);
  flow.push(["negative-week note present", (await note.count()) === 1 && (await note.isVisible())]);

  // Rp0 baseline: the reference line sits at the "Rp0" tick, and the negative week's K1 point lies below it (SVG y grows downward)
  const base = await page.evaluate(() => {
    const sec = document.querySelector("section[aria-labelledby=tren-h]")!;
    const ref = sec.querySelector(".recharts-reference-line line, .recharts-reference-line-line");
    // Recharts 3 draws the tick labels in their own layer (.recharts-yAxis-tick-labels), apart from the axis group
    const tickText = [...sec.querySelectorAll(".recharts-yAxis-tick-labels text.recharts-cartesian-axis-tick-value")].find((t) => (t.textContent ?? "").trim() === "Rp0");
    // the points of the K1 line: the plot has no dots, so its path is read at the last point of every curve
    const dots = [...(sec.querySelector("path.recharts-line-curve")?.getAttribute("d") ?? "").matchAll(/(-?[\d.]+),(-?[\d.]+)(?=[MLC]|$)/g)].map((m) => Number(m[2]));
    const fb = sec.querySelector("[data-baseline=rp0]");
    return {
      refY: ref ? Number(ref.getAttribute("y1")) : null,
      tickY: tickText ? Number(tickText.getAttribute("y")) : null,
      k1Dots: dots, fallbackBaseline: !!fb,
    };
  });
  report.baseline = base;
  if (hydrated) {
    flow.push(["Rp0 baseline present (reference line at the Rp0 tick)", base.refY !== null && base.tickY !== null && Math.abs(base.refY - base.tickY) < 6]);
    flow.push(["negative week's K1 point below the baseline", base.refY !== null && base.k1Dots.length === seed.expected.length && base.k1Dots[NEG] > base.refY
      && base.k1Dots.every((y, i) => (seed.expected[i][0] > 0 ? y < base.refY! : true))]);
  } else flow.push(["Rp0 baseline present (fallback data-baseline=rp0)", base.fallbackBaseline]);

  // Read by hand: the values stand above the plot; arrow keys, pointer and tap choose the week, and nothing in the page moves.
  const said = async () => (await trend.locator("[data-read]").allInnerTexts()).join(" ").replace(/\s+/g, " ").trim();
  if (hydrated) {
    const place = await slider.boundingBox();
    await slider.focus();
    await page.keyboard.press("Home");
    await page.waitForTimeout(150);
    const first = await said();
    flow.push(["Home reads the first week in rupiah, and it is spoken", first.includes(rp(seed.expected[0][0])) && ((await slider.getAttribute("aria-valuetext")) ?? "").includes(rp(seed.expected[0][0]))]);
    let seen = first;
    for (let i = 0; i < seed.expected.length && !seen.includes(rp(seed.expected[NEG][0])); i++) {
      await page.keyboard.press("ArrowRight");
      await page.waitForTimeout(120);
      seen = await said();
    }
    flow.push(["arrow keys reach the negative week", seen.includes(rp(seed.expected[NEG][0]))]);
    report.readByKeyboard = seen;
    await page.screenshot({ path: `${OUT}/ringkasan-owner-1440-read-keyboard.png` });
    await page.keyboard.press("Tab");
    // pointer: at the left end of the plot stands the first week
    const line = (await trend.locator("path.recharts-line-curve").first().boundingBox())!;
    await page.mouse.move(line.x + 1, line.y + line.height / 2);
    await page.waitForTimeout(200);
    const hovered = await said();
    flow.push(["the pointer reads the nearest week", hovered.includes(rp(seed.expected[0][0])) && hovered.includes(rp(seed.expected[0][1]))]);
    report.readByPointer = hovered;
    await trend.screenshot({ path: `${OUT}/ringkasan-owner-1440-read-pointer.png` });
    // a click leaves no box around the chart: the ring is for the keyboard
    await page.mouse.click(line.x + line.width / 2, line.y + line.height / 2);
    flow.push(["no outline inside the chart after a click", await trend.evaluate((e) => [...e.querySelectorAll("*")].every((x) => getComputedStyle(x).outlineStyle === "none"))]);
    const now = await slider.boundingBox();
    flow.push(["the plot stands still while it is read", now?.x === place?.x && now?.width === place?.width && now?.height === place?.height]);
    await page.mouse.move(5, 5);
  }

  // "Rincian cepat": the plate of a figure opens its parts, the card itself stays the link, and closing gives the focus back.
  const plate = page.getByRole("button", { name: "Rincian cepat Uang masuk" });
  await plate.click();
  const sheet = page.getByRole("dialog", { name: "Uang masuk" });
  await sheet.waitFor();
  flow.push(["quick detail lists the eight weeks", (await sheet.locator('[aria-label="Per minggu"] > li').count()) === seed.expected.length]);
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });
  flow.push(["focus returns to the plate", await plate.evaluate((e) => e === document.activeElement)]);

  // the data table (the chart's text alternative) carries every week, the negative one included
  await trend.getByText("Tabel data").click();
  const table = await trend.locator("table").innerText();
  flow.push(["data table lists the negative week", table.includes(rp(seed.expected[NEG][0]))]);

  flow.push(["no console error", (report.console as string[]).length === 0]);
  await c.close();
} catch (e) {
  report.error = String(e).split("\n")[0];
  process.exitCode = 1;
} finally {
  await browser.close();
}
writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
}
