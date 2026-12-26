// W20-recall GAP-11 browser evidence at 390/820/1180/1440 and 200 % text: the pharmacist opens a recalled room material's batch
// ("Lacak penerima") and the recall panel lists the patients it reached in the treatment room: one who used it ("dipakai") and one
// with it issued to the room and not yet recorded as used. No treatment name, no console error.
// Seed: tests/ui/seeds/recall-trace.seed.ts — run: pnpm ui:run tests/ui/recall-trace.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { targetBad, targets } from "./support/layout.ts";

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
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; people: Record<string, { email: string }>; item: string; batch: string };
mkdirSync(OUT, { recursive: true });
const report: Record<string, unknown> = { layout: {}, flow: [], console: [] };
const flow = report.flow as [string, unknown][];
type Locator = { first(): Locator; filter(o: object): Locator; waitFor(o?: object): Promise<void>; click(): Promise<void>; fill(v: string): Promise<void>; innerText(): Promise<string> };
type Page = {
  goto(u: string): Promise<unknown>; waitForURL(u: string | RegExp): Promise<void>; waitForTimeout(ms: number): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void>;
  getByLabel(t: string): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string | RegExp): Locator; locator(s: string): Locator;
  evaluate<T>(f: () => T): Promise<T>; screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>; addStyleTag(o: { content: string }): Promise<unknown>;
  on(e: "console", f: (m: { type(): string; text(): string }) => void): void;
};
async function measure(page: Page, key: string, shot?: string) {
  (report.layout as Record<string, unknown>)[key] = await page.evaluate(() => ({
    overflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth),
    wide: [...document.querySelectorAll("main *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 3).map((e) => `${e.tagName}:${(e.textContent || "").slice(0, 30)}`),
  }));
  Object.assign((report.layout as Record<string, object>)[key], await targets(page));
  if (shot) await page.screenshot({ path: `${OUT}/${shot}.png`, fullPage: true });
}
const onConsole = (m: { type(): string; text(): string }) =>
  m.type() === "error" && !m.text().includes("caret-color") && !m.text().includes("status of 404") && (report.console as string[]).push(m.text().slice(0, 200));

const browser = await chromium.launch();
try {
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": "203.0.113.77" } });
  const p: Page = await c.newPage();
  p.on("console", onConsole);
  await p.goto(`${BASE}/masuk`);
  await p.getByLabel("Email").fill(seed.people.ph.email);
  await p.getByLabel("Kata sandi").fill(seed.password);
  await p.getByRole("button", { name: "Masuk" }).click();
  await p.waitForURL(new RegExp(`^${BASE}/(?!masuk)[^?#]`)); // the landing page, past "/" (its streamed redirect must not overtake the next goto; HYG-AUDIT-70)
  await p.goto(`${BASE}/stok/item/${seed.item}`);
  await p.getByRole("link", { name: "Lacak Penerima" }).click();
  await p.waitForURL(new RegExp(`lacak=${seed.batch}`));
  const panel = p.locator("details").filter({ hasText: "Penerima batch ini" }).first();
  await panel.waitFor();
  const text = await panel.innerText();
  flow.push(["the recall panel counts and lists the room patients (GAP-11)", text.includes("Penerima batch ini (2)") && text.includes("Ruang tindakan")
    && /Rina Sintetis[^\n]*2 ml · dipakai/.test(text) && /Dewi Sintetis[^\n]*1 ml · dikeluarkan ke ruang, belum dicatat dipakai/.test(text)
    && text.includes("Riwayat status batch")]);
  const path = `/stok/item/${seed.item}?lacak=${seed.batch}`;
  for (const w of [390, 820, 1180, 1440]) {
    for (const zoom of [1, 2]) {
      await p.setViewportSize({ width: w, height: 900 });
      await p.goto(`${BASE}${path}`);
      await panel.waitFor();
      if (zoom === 2) await p.addStyleTag({ content: "html { font-size: 200% !important; }" });
      await p.waitForTimeout(150);
      const shoot = (zoom === 1 && (w === 390 || w === 1440)) || (zoom === 2 && w === 390);
      await measure(p, `recall-${w}${zoom === 2 ? "@200%" : ""}`, shoot ? `recall-${w}${zoom === 2 ? "-200" : ""}` : undefined);
    }
  }
} catch (e) {
  report.error = String(e).split("\n").slice(0, 3).join(" ");
  process.exitCode = 1;
} finally {
  await browser.close();
  const bad = Object.entries(report.layout as Record<string, { overflowX: number; minTarget: number | null; unnamed: number; under?: string[]; touch?: { under: string[] } }>)
    .filter(([, v]) => v.overflowX || targetBad(v) || v.unnamed).map(([k]) => k);
  report.failed = { flows: flow.filter(([, ok]) => ok !== true).map(([k]) => k), layouts: bad, console: (report.console as string[]).length };
  if (flow.some(([, ok]) => ok !== true) || bad.length || (report.console as string[]).length) process.exitCode = 1;
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
}
}
