// The cashier's one path in the browser (N01, GAPS-NEXT section 7) at 390/820/1440 and 200 % text. The BC marks a package of the plan for Ayu and records
// that Budi buys nothing; the cashier finds both in Kasir: "Paket dipilih" opens Jual Paket filled in, the consultation fee of Budi can be billed at
// once, and the fee of Citra, still with the doctor, says what it waits for. The fee's bill can be printed while it is unpaid; after the payment the visit
// is closed from the bill. No console error.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/jalur-kasir.spec.ts out-dir
// Seed: tests/ui/seeds/jalur-kasir.seed.ts — run: pnpm ui:run tests/ui/jalur-kasir.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pickOption } from "./_select.ts";
import { targets } from "./support/layout.ts";
import { hydrated, loaded } from "./support/loaded.ts";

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
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; people: Record<string, { email: string }>; visits: Record<string, string> };
mkdirSync(OUT, { recursive: true });
const report: Record<string, unknown> = { layout: {}, flow: [], console: [] };
const check = (name: string, pass: boolean) => (report.flow as [string, boolean][]).push([name, pass]);
type Locator = {
  first(): Locator; filter(o: object): Locator; getByRole(r: string, o?: object): Locator; getByLabel(t: string | RegExp, o?: object): Locator; getByText(t: string | RegExp, o?: object): Locator;
  waitFor(o?: object): Promise<void>; click(): Promise<void>; fill(v: string): Promise<void>; innerText(): Promise<string>; count(): Promise<number>; selectOption(v: string): Promise<unknown>;
};
type Page = {
  goto(u: string): Promise<unknown>; url(): string; waitForURL(u: string | RegExp): Promise<void>; waitForTimeout(ms: number): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void>;
  getByLabel(t: string | RegExp, o?: object): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string | RegExp, o?: object): Locator; locator(s: string): Locator; evaluate<T>(f: () => T): Promise<T>;
  screenshot(o: object): Promise<unknown>; addStyleTag(o: { content: string }): Promise<unknown>; on(e: "console", f: (m: { type(): string; text(): string }) => void): void;
};
const browser = await chromium.launch();
let current: Page | null = null;
let ip = 230;
async function open(key: string): Promise<Page> {
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": `203.0.113.${ip++}` } });
  const p: Page = await c.newPage();
  current = p;
  p.on("console", (m) => { if (m.type() === "error" && !m.text().includes("caret-color")) (report.console as string[]).push(`${key}: ${m.text().slice(0, 200)}`); });
  await p.goto(`${BASE}/masuk`);
  await p.getByLabel("Email").fill(seed.people[key].email);
  await p.getByLabel("Kata sandi").fill(seed.password);
  await p.getByRole("button", { name: "Masuk" }).click();
  await p.waitForURL(new RegExp(`^${BASE}/(?!masuk)[^?#]`));
  return p;
}
const main = (p: Page) => p.locator("main:visible").first().innerText();
async function layouts(page: Page, path: string, name: string) {
  for (const w of [390, 820, 1440]) {
    for (const zoom of [1, 2]) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.goto(`${BASE}${path}`);
      await page.getByRole("heading", { level: 1 }).first().waitFor(); await loaded(page as never);
      if (zoom === 2) await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
      await page.waitForTimeout(150);
      const key = `${name}-${w}${zoom === 2 ? "-200" : ""}`;
      (report.layout as Record<string, unknown>)[key] = { overflowX: await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth)), ...(await targets(page as never)) };
      await page.screenshot({ path: `${OUT}/${key}.png`, fullPage: true });
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${BASE}${path}`);
  await page.getByRole("heading", { level: 1 }).first().waitFor(); await loaded(page as never);
}
try {
  const b = await open("bc");
  await layouts(b, `/pendampingan/${seed.visits.ayu}`, "diskusi");
  await hydrated(b, 'form[aria-label="Pilihan Paket Glow 5x"] button'); // a press before that does nothing (slow runner)
  await b.getByRole("button", { name: "Pasien Ambil Paket Ini Paket Glow 5x" }).click();
  await b.getByText("Dipilih, menunggu Kasir").first().waitFor();
  check("the BC marks the package; it waits for the cashier", (await b.getByRole("button", { name: "Batalkan Pilihan Paket Glow 5x" }).count()) === 1);
  check("Minta Dokter Ubah Rencana leads to the request of this visit", (await b.getByRole("link", { name: "Minta Dokter Ubah Rencana" }).count()) === 1);
  await b.goto(`${BASE}/pendampingan/${seed.visits.budi}`);
  const no = b.getByRole("form", { name: "Pasien tidak membeli" });
  await pickOption(no.getByLabel("Alasan pasien tidak membeli"), "price");
  await no.getByRole("button", { name: "Pasien Tidak Membeli" }).click();
  await no.getByRole("button", { name: "Ya, Pasien Tidak Membeli" }).click();
  await b.getByText(/Pasien tidak membeli hari ini/).first().waitFor();
  check("the reason is recorded and can be taken back", (await b.getByRole("button", { name: "Pasien Jadi Membeli" }).count()) === 1);

  const f = await open("fo");
  await layouts(f, "/kasir", "kasir");
  const fees = f.getByRole("list", { name: "Biaya konsultasi" });
  const row = (name: string) => fees.getByRole("listitem").filter({ hasText: name }).first();
  check("the fee of a patient still with the doctor says what it waits for", /Pemeriksaan belum ditandatangani dokter/.test(await row("Citra Periksa").innerText()));
  check("beside a chosen package the fee says that the package comes first", /Paket yang dipilih belum terjual/.test(await row("Ayu Paket").innerText()));
  check("Citra's fee stays reachable for a patient who goes home now", (await row("Citra Periksa").getByText("Pasien pulang sekarang").count()) === 1);
  await f.getByRole("link", { name: "Jual Paket Ayu Paket" }).click();
  await f.waitForURL(/paket-saldo\/[^?]+\?paket=/);
  await f.getByText("Paket Glow 5x").first().waitFor();
  check("Jual Paket opens with the package and the BC filled in", /Bela Pendamping/.test(await main(f)));

  await f.goto(`${BASE}/kasir`);
  await row("Budi Pulang").getByRole("button", { name: "Tagih Konsultasi" }).click();
  await f.waitForURL(/\/kasir\/[0-9a-f-]{36}$/);
  const bill = f.url().replace(BASE, "");
  await layouts(f, `${bill}/cetak`, "cetak");
  const paper = await main(f);
  check("the printed bill says Belum dibayar and that it is no receipt", /Belum dibayar/.test(paper) && /bukan bukti pembayaran/.test(paper) && /Rp150\.000/.test(paper));
  await f.goto(`${BASE}${bill}`);
  await f.getByRole("button", { name: "Terima Rp150.000" }).click();
  const step = f.getByRole("region", { name: "Kunjungan" }).getByRole("button", { name: "Tutup Kunjungan" });
  await step.waitFor(); await f.waitForTimeout(500);
  // It comes to the place of the pressed "Terima" and rests there (components/ui/layer-press.ts rule 2): a double press on the money must not
  // reach it. Pressed when the rest is over, as a cashier sees it.
  await f.locator('button[data-rest]').first().waitFor({ state: "detached" });
  await step.click();
  await f.getByRole("form", { name: "Tutup kunjungan Budi Pulang" }).getByRole("button", { name: /Tutup/ }).first().click();
  await f.getByText("Kunjungan ini sudah ditutup.").first().waitFor();
  check("the visit is closed from its paid bill", true);
} catch (e) {
  report.error = String((e as Error).stack ?? e).slice(0, 1500);
  await (current as Page | null)?.screenshot({ path: `${OUT}/error.png`, fullPage: true }).catch(() => undefined);
} finally {
  await browser.close();
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 1));
}
}
