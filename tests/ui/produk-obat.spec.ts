// P03 in the browser (rulebook 26 and 27) at 390/820/1440 and 200 % text. Ayu paid her facial; her cream and tablet wait at the cashier. The tablet is marked
// "tidak diambil", the cream gets the second bill, is paid and leaves the apotek; the pharmacist takes the tablet off. Budi's cream goes out before it is paid, for his
// safety, and the cashier then sees it as handed over and not billed. The pharmacist records a sample. No console error.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/produk-obat.spec.ts out-dir
// Seed: tests/ui/seeds/produk-obat.seed.ts — run: pnpm ui:run tests/ui/produk-obat.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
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
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; people: Record<string, { email: string }>; visits: Record<string, string>; items: Record<string, string> };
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
let ip = 240;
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
  const f = await open("fo");
  await layouts(f, "/kasir", "kasir");
  const list = f.getByRole("list", { name: "Produk dan obat belum ditagih" });
  check("both visits wait with a medicine", /Ayu Resep/.test(await list.innerText()) && /Budi Darurat/.test(await list.innerText()));
  await layouts(f, `/kasir/kunjungan/${seed.visits.ayu}`, "kunjungan");
  await f.getByRole("button", { name: "Tidak Diambil: Tablet Vitamin" }).click();
  await f.getByRole("button", { name: "Jadi Diambil: Tablet Vitamin" }).waitFor();
  check("the tablet is marked and can be taken back", true);
  await f.goto(`${BASE}/kasir/kunjungan/${seed.visits.ayu}`);
  const second = f.getByRole("form", { name: "Buat tagihan produk dan obat" });
  check("the second bill holds the cream only", /Krim Malam/.test(await second.innerText()) && !/Tablet Vitamin/.test(await second.innerText()));
  await second.getByRole("button", { name: "Terbitkan Tagihan" }).click();
  await f.waitForURL(/\/kasir\/[0-9a-f-]{36}$/);

  const p = await open("ph");
  await p.goto(`${BASE}/apotek/serahkan/${seed.items.ayuCream}`);
  await p.getByText("Belum dibayar").first().waitFor();
  check("the cream waits for its own payment", true);
  await f.getByRole("button", { name: "Terima Rp95.000" }).click();
  await f.getByRole("region", { name: "Pembayaran diterima" }).waitFor();
  await p.goto(`${BASE}/apotek/serahkan/${seed.items.ayuCream}`);
  await p.getByRole("button", { name: "Siapkan Obat" }).waitFor();
  check("paid: the cream can be prepared", true);
  await layouts(p, `/apotek/serahkan/${seed.items.ayuTablet}`, "tidak-diambil");
  await p.getByRole("button", { name: "Batalkan, Tidak Diambil" }).click();
  await p.getByText(/Dibatalkan: Tidak diambil pasien/).first().waitFor();
  check("the pharmacist takes the tablet off", true);

  await p.goto(`${BASE}/apotek/serahkan/${seed.items.budiCream}`);
  await p.getByRole("button", { name: "Serahkan sebelum dibayar: Krim Malam" }).click();
  const let_go = p.getByRole("form", { name: "Serahkan sebelum dibayar: Krim Malam" });
  await let_go.getByLabel("Alasan").fill("Reaksi alergi, perlu sekarang");
  await let_go.getByRole("button", { name: "Izinkan" }).click();
  await p.getByRole("button", { name: "Siapkan Obat" }).click();
  await p.getByRole("form", { name: "Serahkan" }).waitFor();
  await p.getByRole("button", { name: /^Cetak Etiket/ }).click(); // nothing goes out without its label (label_not_printed)
  await p.getByRole("button", { name: "Cetak Ulang Etiket" }).waitFor();
  for (const c of ["Identitas pasien dan penulis resep", "Resep asli, lengkap, dan masih berlaku", "Dosis, cara pakai, dan berapa kali sehari", "Alergi dan interaksi dengan obat lain", "Hal yang ditanyakan ke dokter sudah jelas", "Etiket benar dan sudah ditempel", "Cara pakai sudah dijelaskan ke pasien"]) await p.getByLabel(c).click();
  await p.getByRole("form", { name: "Serahkan" }).getByRole("button", { name: "Serahkan" }).click();
  await p.getByText("Penyerahan tercatat").first().waitFor();
  await f.goto(`${BASE}/kasir/kunjungan/${seed.visits.budi}`);
  await f.getByRole("heading", { level: 1 }).waitFor(); await loaded(f);
  check("the cashier sees it as handed over and not billed", /Sudah diserahkan, belum ditagih/.test(await main(f)));
  check("the cashier never reads why", !/alergi/i.test(await main(f)));

  await layouts(p, "/stok/sampel", "sampel");
  await p.getByRole("button", { name: "Catat Sampel" }).click();
  const smp = p.getByRole("form", { name: "Catat sampel" });
  await smp.getByLabel("Produk").click();
  await p.getByRole("option", { name: /Sunscreen Sachet/ }).first().click();
  check("a prescribed medicine is not offered as a sample", (await p.getByRole("option", { name: /Krim Malam/ }).count()) === 0);
  await smp.getByLabel(/^Jumlah/).fill("2");
  await smp.getByLabel("Dipakai oleh").click();
  await p.getByRole("option", { name: "Lina Front Office" }).click();
  await smp.getByRole("button", { name: "Simpan" }).click();
  await p.getByText("Sampel dicatat. Stok berkurang.").first().waitFor();
  check("the sample stands in the month's list", /Sunscreen Sachet[\s\S]*Lina Front Office/.test(await main(p)));
} catch (e) {
  report.error = String((e as Error).stack ?? e).slice(0, 1500);
  await (current as Page | null)?.screenshot({ path: `${OUT}/error.png`, fullPage: true }).catch(() => undefined);
} finally {
  await browser.close();
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 1));
}
}
