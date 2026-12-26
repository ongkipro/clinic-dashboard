// GAP-07 (HYG-AUDIT-63) browser evidence at 390/820/1180/1440 and 200 % text: Katalog › Impor Katalog and Stok › Impor Stok Awal.
// The Owner opens Impor Katalog from Tambah Item, downloads nothing (the template link is checked), runs a dry run on a file with a
// bad row (the row is named), fixes it, runs a clean dry run (one new version, two new items, one branch price), declares the file
// synthetic and applies through the two-step confirm; Katalog lists the items. The pharmacist opens Impor Stok Awal from Tambah
// Item, runs a clean dry run (one item added to Master Item), applies; Kartu Stok shows the "Stok awal" receipts; a second run of
// the same file is refused row by row (batch_exists). No console error.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/impor-katalog-stok.spec.ts out-dir
// Seed: tests/ui/seeds/impor-katalog-stok.seed.ts — run: pnpm ui:run tests/ui/impor-katalog-stok.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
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
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; people: Record<string, { email: string }>; kmg: string };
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
  first(): Locator; filter(o: object): Locator; locator(s: string): Locator; getByRole(r: string, o?: object): Locator; getByLabel(t: string | RegExp, o?: { exact?: boolean }): Locator; getAttribute(n: string): Promise<string | null>; evaluate<T>(f: (e: Element) => T): Promise<T>;
  waitFor(o?: object): Promise<void>; click(): Promise<void>; fill(v: string): Promise<void>; innerText(): Promise<string>; textContent(): Promise<string | null>; count(): Promise<number>;
  check(): Promise<void>; uncheck(): Promise<void>; isChecked(): Promise<boolean>; isDisabled(): Promise<boolean>; nth(i: number): Locator; inputValue(): Promise<string>; selectOption(v: string | object): Promise<unknown>; evaluateAll<T>(f: (e: Element[]) => T): Promise<T>; allInnerTexts(): Promise<string[]>; getByText(t: string | RegExp, o?: { exact?: boolean }): Locator;
  evaluate<T>(f: (e: Element) => T): Promise<T>;
  focus(): Promise<void>;
  boundingBox(): Promise<{ x: number; y: number; width: number; height: number } | null>;
  scrollIntoViewIfNeeded(): Promise<void>;
};
type Page = {
  goto(u: string): Promise<unknown>; waitForURL(u: string | RegExp, o?: { waitUntil?: "load" | "commit" }): Promise<void>; waitForTimeout(ms: number): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void>;
  getByLabel(t: string, o?: { exact?: boolean }): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string | RegExp): Locator; locator(s: string): Locator; url(): string;
  evaluate<T>(f: () => T): Promise<T>; screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>; addStyleTag(o: { content: string }): Promise<unknown>;
  on(e: "console", f: (m: { type(): string; text(): string }) => void): void;
  keyboard: { press(k: string): Promise<void> };
  mouse: { move(x: number, y: number, o?: { steps?: number }): Promise<void>; down(): Promise<void>; up(): Promise<void> };
};
async function signIn(page: Page, email: string, totpRole = true) {
  await page.goto(`${BASE}/masuk`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Kata sandi").fill(seed.password);
  await page.getByRole("button", { name: "Masuk" }).click();
  await page.waitForURL(new RegExp(`^${BASE}/(?!masuk)[^?#]`)); // the landing page, past "/" (its streamed redirect must not overtake the next goto; HYG-AUDIT-70)
  if (!totpRole) return;
  await page.goto(`${BASE}/staf`);
  await page.waitForURL(`${BASE}/aktifkan-2fa`);
  await page.getByLabel("Kata sandi").fill(seed.password);
  await page.getByRole("button", { name: "Lanjut" }).click();
  const secret = (await page.getByLabel("Kunci autentikator").textContent())!.trim();
  await page.getByLabel("Masukkan kode 6 digit").fill(totp(secret));
  await page.getByRole("button", { name: "Aktifkan" }).click();
  await page.getByRole("checkbox", { name: "Kode sudah saya simpan" }).click(); // step 3 of the enrolment
  await page.getByRole("button", { name: "Selesai" }).click();
  await page.waitForURL(new RegExp(`^${BASE}/(?!masuk|aktifkan-2fa)[^?#]`)); // the landing page, past "/" (its streamed redirect must not overtake the next goto; HYG-AUDIT-70)
}
async function measure(page: Page, key: string, shot?: string) {
  (report.layout as Record<string, unknown>)[key] = await page.evaluate(() => {
    return {
      overflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth),
      // A checkbox's target is its label (clicking the label toggles it; the label is 44 px high).
      // Text squeezed to a sliver (one letter per line at 200 %): a value cell narrower than four
      // characters of its own font while holding more text than that.
      // Text squeezed to a sliver: a block narrower than four characters of its own font holding more text
      // than that (inline spans are measured by their line box, so only block-level spans count).
      squeezed: [...document.querySelectorAll("main dd, main p, main span")].filter((e) => {
        const r = e.getBoundingClientRect();
        const cs = getComputedStyle(e);
        const em = parseFloat(cs.fontSize);
        // HYG-AUDIT-70: squeezed means wrapped to a sliver (more than three lines in under four characters of width), as in the
        // other specs; a short word in a badge ("Merah", "Aktif") is narrower than 4 em on one line and is not squeezed.
        const lh = parseFloat(cs.lineHeight) || em * 1.2;
        return cs.display !== "inline" && r.width > 0 && r.width < 4 * em && r.height > 3 * lh && (e.textContent ?? "").trim().length > 4;
      }).map((e) => `${e.tagName}.${(e.className || "").toString().slice(0, 30)}:${(e.textContent || "").trim().slice(0, 30)}`),
      wide: [...document.querySelectorAll("main *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 3).map((e) => `${e.tagName}.${(e.className || "").toString().slice(0, 40)}:${(e.textContent || "").slice(0, 30)}@${Math.round(e.getBoundingClientRect().left)}-${Math.round(e.getBoundingClientRect().right)}/${innerWidth}`),
    };
  });
  Object.assign((report.layout as Record<string, object>)[key], await targets(page));
  if (shot) await page.screenshot({ path: `${OUT}/${shot}.png`, fullPage: true });
}
async function layouts(page: Page, path: string, name: string) {
  for (const w of [390, 820, 1180, 1440]) {
    for (const zoom of [1, 2]) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.goto(`${BASE}${path}`);
      await page.getByRole("heading", { level: 1 }).waitFor(); await loaded(page);
      if (zoom === 2) await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
      await page.waitForTimeout(150);
      const shoot = (zoom === 1 && (w === 390 || w === 1440)) || (zoom === 2 && w === 390);
      await measure(page, `${name}-${w}${zoom === 2 ? "@200%" : ""}`, shoot ? `${name}-${w}${zoom === 2 ? "-200" : ""}` : undefined);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${BASE}${path}`); // drop the injected 200 % style before the next step (review r1 P2-3)
  await page.getByRole("heading", { level: 1 }).waitFor(); await loaded(page);
}
const onConsole = (m: { type(): string; text(): string }) =>
  m.type() === "error" && !m.text().includes("caret-color") && !m.text().includes("status of 404") && (report.console as string[]).push(m.text().slice(0, 200));

const browser = await chromium.launch();
let current: Page | null = null;
try {
  const ctxOf = (ip: string) => browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": ip } });
  const main = (p: Page) => p.locator("main:visible").innerText();
  const open = async (who: string, totpRole: boolean, ip: string) => {
    const c = await ctxOf(ip);
    const p = await c.newPage();
    current = p;
    p.on("console", onConsole);
    await signIn(p, seed.people[who].email, totpRole);
    return { c, p };
  };
  const day = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
  const HEAD = "jenis,kode,nama,kategori_pajak,dasar_pajak,harga_normal,kode_cabang,harga_cabang";
  const bad = [HEAD, "layanan,FCL-01,Facial Brightening,jasa medis,Jasa pelayanan kesehatan medis,350.000,,", "produk,SRM 01,Serum,barang kena pajak,Barang,1,,"].join("\n");
  const good = [HEAD, "layanan,FCL-01,Facial Brightening,jasa medis,Jasa pelayanan kesehatan medis,350.000,,", "layanan,FCL-01,Facial Brightening,jasa medis,Jasa pelayanan kesehatan medis,350.000,KMG,325000",
    "produk,SRM-01,Serum Vitamin C,,,275000,,", "bahan,BHP-GEL,Gel Ultrasound,barang kena pajak,Bahan habis pakai,0,,"].join("\n");

  // Owner: Tambah Item → Impor dari Spreadsheet.
  const own = await open("own", true, "203.0.113.71");
  await own.p.goto(`${BASE}/katalog/baru`);
  await own.p.getByRole("link", { name: "Impor dari Spreadsheet" }).click();
  await own.p.waitForURL(`${BASE}/katalog/impor`);
  await own.p.getByRole("heading", { name: "Impor Katalog", level: 1 }).waitFor(); await loaded(own.p);
  flow.push(["catalog: template link is a CSV download", ((await own.p.getByRole("link", { name: "Unduh Templat CSV" }).getAttribute("download")) ?? "").endsWith(".csv")]);
  await layouts(own.p, "/katalog/impor", "katalog-impor");
  const box = own.p.getByLabel("Isi berkas");
  await box.fill(bad);
  await own.p.getByRole("button", { name: "Jalankan Uji Coba" }).click();
  await own.p.getByRole("alert").filter({ hasText: "kesalahan pada berkas" }).first().waitFor();
  flow.push(["catalog: a bad row is named by its spreadsheet row", /\b3\s+Kode 2–32 karakter/.test(await main(own.p))]);
  await box.fill(good);
  await own.p.getByRole("button", { name: "Jalankan Uji Coba" }).click();
  await own.p.getByText(/^Uji coba bersih: 2 item baru, 1 item diperbarui, 0 item tetap, 1 harga cabang diubah\.$/).waitFor();
  flow.push(["catalog: the plan names the price change", /SRM-01[\s\S]*Rp250\.000 → Rp275\.000/.test(await main(own.p))]);
  await measure(own.p, "katalog-impor-plan-1440", "katalog-impor-plan-1440");
  await own.p.setViewportSize({ width: 390, height: 900 });
  await measure(own.p, "katalog-impor-plan-390", "katalog-impor-plan-390");
  await own.p.setViewportSize({ width: 1440, height: 900 });
  await own.p.getByLabel(/Berkas ini data contoh/).check();
  await own.p.getByRole("button", { name: "Terapkan Impor" }).click();
  await own.p.getByRole("button", { name: "Ya, Terapkan Impor" }).click();
  await own.p.getByRole("status").filter({ hasText: "Impor diterapkan: 2 item baru, 1 item diperbarui, 1 harga cabang diubah; 0 item tetap." }).waitFor();
  flow.push(["catalog: after apply the apply step is gone (a further import starts from a new dry run)", (await own.p.getByRole("button", { name: "Terapkan Impor" }).count()) === 0]);
  await own.p.goto(`${BASE}/katalog`);
  await own.p.getByRole("heading", { name: "Produk & Bahan", level: 1 }).waitFor(); await loaded(own.p);
  const goods = await main(own.p);
  await own.p.goto(`${BASE}/layanan`); // services have their own list
  await own.p.getByRole("heading", { level: 1 }).waitFor(); await loaded(own.p);
  const cat = `${await main(own.p)}\n${goods}`;
  flow.push(["catalog: Katalog lists the imported items and the new price", cat.includes("Facial Brightening") && cat.includes("Gel Ultrasound") && /Serum Vitamin C[\s\S]*Rp275\.000/.test(cat)]);
  await own.c.close();

  // Pharmacist: Tambah Item → Impor Stok Awal.
  const ph = await open("ph", false, "203.0.113.72");
  await ph.p.goto(`${BASE}/stok/item/baru`);
  await ph.p.getByRole("link", { name: "Impor Stok Awal" }).click();
  await ph.p.waitForURL(`${BASE}/stok/impor`);
  await ph.p.getByRole("heading", { name: "Impor Stok Awal", level: 1 }).waitFor(); await loaded(ph.p);
  await layouts(ph.p, "/stok/impor", "stok-impor");
  const stockFile = ["kode_item;no_batch;kedaluwarsa;jumlah;harga_pokok_satuan;satuan", `SRM-01;B2026-001;${day(400).split("-").reverse().join("/")};24;92.000;pcs`, `BHP-GEL;G-7781;${day(300)};5000;40;ml`].join("\n");
  await ph.p.getByLabel("Isi berkas").fill(stockFile);
  await ph.p.getByRole("button", { name: "Jalankan Uji Coba" }).click();
  await ph.p.getByText(/^Uji coba bersih: 2 baris stok awal senilai Rp2\.408\.000; 2 item baru ditambahkan ke Master Item\.$/).waitFor();
  await measure(ph.p, "stok-impor-plan-390", undefined);
  await ph.p.getByLabel(/Berkas ini data contoh/).check();
  await ph.p.getByRole("button", { name: "Terima Stok Awal" }).click();
  await ph.p.getByRole("button", { name: "Ya, Terima Stok Awal" }).click();
  await ph.p.getByRole("status").filter({ hasText: "Impor diterapkan: 2 baris stok awal diterima ke 2 batch, 2 item baru di Master Item." }).waitFor();
  await ph.p.goto(`${BASE}/stok/kartu`);
  await ph.p.getByRole("heading", { name: /^Kartu Stok/, level: 1 }).waitFor();
  flow.push(["stock: Kartu Stok shows the opening receipt", /Terima[\s\S]*Stok awal/.test(await main(ph.p))]);
  await ph.p.goto(`${BASE}/stok/impor`);
  await ph.p.getByLabel("Isi berkas").fill(stockFile);
  await ph.p.getByRole("button", { name: "Jalankan Uji Coba" }).click();
  await ph.p.getByRole("alert").filter({ hasText: "kesalahan pada berkas" }).first().waitFor();
  flow.push(["stock: the same file again is refused row by row (batch_exists)", ((await main(ph.p)).match(/Batch ini sudah ada di cabang ini/g) ?? []).length === 2]);
  await ph.c.close();
} catch (e) {
  report.error = String(e).slice(0, 2500);
  if (current) await (current as Page).screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => undefined);
} finally {
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  await browser.close();
}
}
