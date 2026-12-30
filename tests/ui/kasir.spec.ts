// T-072 browser evidence (Kasir UX-12, 19:111–117, PR-19) at 390/820/1180/1440 and 200 % text. The cashier sees the
// visit with a confirmed selection in Siap Ditagih, issues its tagihan (frozen price, tax badge), takes part in cash with
// change and the rest by EDC (split tender, "Terima Rp…", the remaining amount), opens the struk; sells a product in
// Jual Cepat (paid, then listed for the pharmacist as "Penjualan langsung"); a second cashier requests a void with a
// reason, the manager approves it in Persetujuan (requester ≠ approver); QRIS, link and Saldo are shown unavailable with
// their reason; the owner reads a chosen branch; the auditor sees the tagihan masked. No console error.
// HYG-AUDIT-17 (E1-17, at 390/1440): the cashier sells a package (a non-visit sale) with a closing BC, pays it, corrects the BC with a
// reason, the manager approves the correction in Persetujuan, and the Atribusi BC card names the corrected BC; Paket & Saldo shows one
// prominent button in every state reached (Jual Paket, and Jual Paket beside a package that can take Pesan Sesi).
// Wave 40 (0675): a discount request rings the manager and stands first in Persetujuan; the bill names who decides, follows by itself, and what the cashier
// typed in the payment sheet stays, with the line about the new balance; an untouched sheet takes the new amount; Tarik Permintaan is for who asked.
// The seed adds a second BC and the package (tests/ui/seeds/kasir.seed.ts).
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/kasir.spec.ts out-dir
// Seed: tests/ui/seeds/kasir.seed.ts — run: pnpm ui:run tests/ui/kasir.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pickOption } from "./_select.ts";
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
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; people: Record<string, { email: string; staffId: string }>; branches: Record<string, string>; visit: string; dewi: string; ayu: string };
// The paket-saldo states need the package and the second BC of the HYG-AUDIT-17 seed.
if (!seed.people.bc2) throw new Error("seed has no second BC (bc2): run with the HYG-AUDIT-17 kasir seed");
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
  first(): Locator; filter(o: object): Locator; locator(s: string): Locator; getByRole(r: string, o?: object): Locator; getByLabel(t: string | RegExp, o?: { exact?: boolean }): Locator; uncheck(): Promise<void>;
  waitFor(o?: object): Promise<void>; click(): Promise<void>; press(k: string): Promise<void>; fill(v: string): Promise<void>; innerText(): Promise<string>; textContent(): Promise<string | null>; count(): Promise<number>;
  evaluate<T>(f: (e: Element) => T): Promise<T>; check(): Promise<void>; getAttribute(n: string): Promise<string | null>; selectOption(v: string | object): Promise<unknown>; getByText(t: string | RegExp, o?: { exact?: boolean }): Locator;
};
type Page = {
  goto(u: string): Promise<unknown>; waitForURL(u: string | RegExp): Promise<void>; waitForTimeout(ms: number): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void>;
  getByLabel(t: string, o?: { exact?: boolean }): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string | RegExp): Locator; locator(s: string): Locator;
  evaluate<T>(f: () => T): Promise<T>; screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>; addStyleTag(o: { content: string }): Promise<unknown>; reload(): Promise<unknown>;
  on(e: "console", f: (m: { type(): string; text(): string }) => void): void;
};
async function signIn(page: Page, email: string, totpRole: boolean) {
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
      // Text squeezed to a sliver: a block narrower than four characters of its own font that breaks onto more than
      // three lines (one letter per line at 200 %); visually hidden text (sr-only) is not laid out for reading.
      squeezed: [...document.querySelectorAll("main dd, main p, main span")].filter((e) => {
        const r = e.getBoundingClientRect();
        const cs = getComputedStyle(e);
        const em = parseFloat(cs.fontSize);
        const lh = parseFloat(cs.lineHeight) || em * 1.2;
        return !e.classList.contains("sr-only") && cs.display !== "inline" && r.width > 0 && r.width < 4 * em && r.height > 3 * lh && (e.textContent ?? "").trim().length > 4;
      }).map((e) => `${e.tagName}.${(e.className || "").toString().slice(0, 30)}:${(e.textContent || "").trim().slice(0, 30)}`),
      // when the page scrolls sideways, name what sticks out anywhere in the document (no tolerance)
      overflowBy: document.documentElement.scrollWidth > document.documentElement.offsetWidth
        ? [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > innerWidth).slice(0, 4).map((e) => `${e.tagName}.${(e.className || "").toString().slice(0, 50)}@${e.getBoundingClientRect().right.toFixed(1)}`)
        : [],
      wide: [...document.querySelectorAll("main *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 3).map((e) => `${e.tagName}.${(e.className || "").toString().slice(0, 40)}:${(e.textContent || "").slice(0, 30)}@${Math.round(e.getBoundingClientRect().left)}-${Math.round(e.getBoundingClientRect().right)}/${innerWidth}`),
    };
  });
  Object.assign((report.layout as Record<string, object>)[key], await targets(page));
  if (shot) await page.screenshot({ path: `${OUT}/${shot}.png`, fullPage: true });
}
async function layouts(page: Page, path: string, name: string, prep?: () => Promise<void>, widths = [390, 820, 1180, 1440]) {
  for (const w of widths) {
    for (const zoom of [1, 2]) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.goto(`${BASE}${path}`);
      await page.getByRole("heading", { level: 1 }).waitFor(); await loaded(page);
      if (prep) await prep();
      if (zoom === 2) await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
      await page.waitForTimeout(150);
      const shoot = (zoom === 1 && (w === 390 || w === 1440)) || (zoom === 2 && w === 390);
      await measure(page, `${name}-${w}${zoom === 2 ? "@200%" : ""}`, shoot ? `${name}-${w}${zoom === 2 ? "-200" : ""}` : undefined);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${BASE}${path}`);
  await page.getByRole("heading", { level: 1 }).waitFor(); await loaded(page);
}
// DESIGN.md one prominent action per view: visible controls in main of the default Button variant (also while aria-disabled, when
// its fill turns grey until the form is complete) or filled with the tint (a Link styled with it; a probe carries bg-primary).
async function prominent(page: Page) {
  return page.evaluate(() => {
    const probe = document.createElement("span");
    probe.className = "bg-primary";
    document.body.append(probe);
    const tint = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return [...document.querySelectorAll("main button, main a")].filter((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && (e.getAttribute("data-variant") === "default" || getComputedStyle(e).backgroundColor === tint);
    }).map((e) => (e.textContent ?? "").trim());
  });
}
const onConsole = (m: { type(): string; text(): string }) =>
  m.type() === "error" && !m.text().includes("caret-color") && !m.text().includes("status of 404") && (report.console as string[]).push(m.text().slice(0, 200));

const browser = await chromium.launch();
let current: Page | null = null;
try {
  const ctxOf = (ip: string) => browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": ip } });
  const main = (p: Page) => p.locator("main:visible").innerText();
  const open = async (who: string, ip: string, totpRole = false) => {
    const c = await ctxOf(ip);
    const p = await c.newPage();
    current = p;
    p.on("console", onConsole);
    await signIn(p, seed.people[who].email, totpRole);
    return { c, p };
  };
  const ok = async (p: Page, text: string | RegExp) => p.getByRole("status").filter({ hasText: text }).first().waitFor();

  // FO/cashier: Siap Ditagih → Buat Tagihan → Terbitkan → Terima (split: cash with change + EDC) → Struk.
  const fo = await open("fo", "203.0.113.201");
  await fo.p.goto(`${BASE}/kasir`);
  await fo.p.getByRole("heading", { name: "Kasir", exact: true, level: 1 }).waitFor();
  flow.push(["Siap Ditagih lists the visit with a confirmed selection", /Dewi Lestari\s+RM-0000000072001/.test(await main(fo.p))]);
  await layouts(fo.p, "/kasir", "kasir");
  await fo.p.getByRole("link", { name: /Dewi Lestari/ }).first().click();
  await fo.p.getByRole("heading", { name: "Buat Tagihan", level: 1 }).waitFor();
  flow.push(["Buat Tagihan prefills the selection at the branch price", /Serum Vitamin C[\s\S]*Rp333\.000 × 1/.test(await main(fo.p))]);
  await layouts(fo.p, `/kasir/kunjungan/${seed.visit}`, "buat-tagihan");
  // E1-02 (HYG-AUDIT-2 R3): each row offers a manual discount and a promo code; the "not available" copy is gone.
  await fo.p.getByRole("button", { name: "Tambah diskon atau promo untuk Serum Vitamin C" }).click();
  flow.push(["Buat Tagihan offers Diskon and Kode promo per row", (await fo.p.getByLabel("Diskon Serum Vitamin C").count()) === 1
    && (await fo.p.getByLabel("Kode promo Serum Vitamin C").count()) === 1 && !/belum bisa diisi/.test(await main(fo.p))]);
  await fo.p.getByRole("button", { name: "Terbitkan Tagihan" }).click();
  // N01: issuing opens the bill itself. The visit's page keeps saying that it is billed (HYG-AUDIT-1), with the way to that bill.
  await fo.p.getByRole("heading", { name: /^INV-KMG-/, level: 1 }).waitFor();
  await fo.p.goto(`${BASE}/kasir/kunjungan/${seed.visit}`);
  const billed = fo.p.getByRole("region", { name: "Tagihan kunjungan" });
  await billed.getByText("Kunjungan ini sudah ditagih.").waitFor();
  const invLink = billed.getByRole("link", { name: "Terima Pembayaran" });
  flow.push(["the visit shows Kunjungan ini sudah ditagih with the invoice number", (await invLink.count()) === 1 && /INV-KMG-\d{6}-0001/.test(await billed.innerText())]);
  await invLink.click();
  await fo.p.getByRole("heading", { name: /^INV-KMG-/, level: 1 }).waitFor();
  const inv = fo.p.url().replace(BASE, "");
  const t0 = await main(fo.p);
  flow.push(["the tagihan: frozen price, no PPN claimed (this clinic is no PKP), remaining amount, no word on online payment while it is not active (AU-money-16)",
    /Serum Vitamin C[\s\S]*Rp333\.000/.test(t0) && !/PPN/.test(t0) && /Sisa\s+Rp333\.000/.test(t0) && !/QRIS Online|pembayaran online klinik belum aktif/.test(t0) && /Saldo: Pasien ini belum punya saldo/.test(t0)]);
  flow.push(["one QRIS that works, no Link, Saldo disabled",
    (await fo.p.getByRole("button", { name: "QRIS", exact: true }).getAttribute("disabled")) === null && (await fo.p.getByRole("button", { name: "Link", exact: true }).count()) === 0 && (await fo.p.getByRole("button", { name: "Saldo" }).getAttribute("disabled")) !== null]);
  await layouts(fo.p, inv, "tagihan");
  const tf = fo.p.getByRole("form", { name: "Terima pembayaran" });
  // Over the remaining amount the button is held (aria-disabled): Enter in the amount must not post the payment.
  await tf.getByLabel("Dibayar tunai").fill("999000");
  await tf.getByLabel("Dibayar tunai").press("Enter");
  await fo.p.waitForTimeout(800);
  flow.push(["over the remaining amount: Enter in Jumlah posts nothing, the form says why", (await tf.getByText("Jumlahnya melebihi sisa tagihan.").count()) === 1
    && (await tf.getByRole("button", { name: "Terima Rp999.000" }).getAttribute("aria-disabled")) === "true" && (await tf.locator("[data-slot=form-error]").count()) === 0]);
  // A10-02: an amount is never read as another one, typed or pasted; a true thousands point works.
  const amount = async (text: string, by: "keys" | "paste") => {
    const at = tf.getByLabel("Dibayar tunai");
    await at.fill(by === "keys" ? "" : text);
    if (by === "keys") for (const k of text) await at.press(k);
    await at.press("Tab");
    await tf.getByText("Tulis rupiah bulat tanpa sen, misalnya 250.000.").waitFor({ timeout: 1500 }).catch(() => {});
    return `${(await tf.getByText("Tulis rupiah bulat tanpa sen, misalnya 250.000.").count()) === 1} ${(await tf.locator("button[type=submit]").innerText()).trim()}`;
  };
  const read = [await amount("100.5", "keys"), await amount("100,5", "paste"), await amount("1.000", "keys"), await amount("250.000", "paste")];
  flow.push(["A10-02: 100.5 is refused at its field and never becomes Rp1.005; 1.000 and 250.000 are read right", read.join("|") === "true Terima Rp0|true Terima Rp0|false Terima Rp1.000|false Terima Rp250.000"]);
  const under = await fo.p.evaluate(() => { // A10-09
    const f = document.querySelector('form[aria-label="Terima pembayaran"]')!, top = f.querySelector("button[type=submit]")!.getBoundingClientRect().top;
    return [...f.querySelectorAll("input[name^='a:'], input[name^='t:']")].filter((e) => e.getBoundingClientRect().bottom > top).length;
  });
  flow.push(["A10-09: no amount lies behind the foot of Terima Pembayaran", under === 0]);
  await tf.getByLabel("Dibayar tunai").fill("200000");
  await tf.getByLabel("Uang diterima").fill("250000");
  await tf.getByRole("button", { name: "Bagi Pembayaran" }).click();
  await tf.getByRole("group", { name: "Metode bayar 2" }).getByRole("button", { name: "EDC" }).click();
  await tf.getByLabel("Jumlah EDC").fill("133000");
  await tf.getByLabel("Bank").first().fill("BCA");
  flow.push(["the prominent button names the amount", (await tf.getByRole("button", { name: "Terima Rp333.000" }).count()) === 1]);
  await tf.getByRole("button", { name: "Terima Rp333.000" }).click();
  await ok(fo.p, /Pembayaran diterima\. Struk KW-KMG-\d{6}-0001/);
  flow.push(["cash change shown after the Terima", /Kembalian Rp50\.000/.test(await main(fo.p))]);
  await fo.p.getByRole("link", { name: "Lihat Struk" }).click();
  await fo.p.getByRole("heading", { name: /^Struk KW-KMG-/, level: 1 }).waitFor();
  const struk = await main(fo.p);
  flow.push(["the struk: commercial facts only (items, total, methods)", /Serum Vitamin C × 1/.test(struk) && /Total dibayar Rp333\.000/.test(struk) && /Tunai Rp200\.000. EDC Rp133\.000/.test(struk)]);
  // DEC-138 (10), HYG-AUDIT-2 R3: patient and RM, the cashier, the subtotal; PPN only for a PKP (T6).
  flow.push(["the struk names patient + RM, cashier, subtotal and PPN", /Pasien Dewi Lestari · RM-0000000072001/.test(struk) && /Kasir \S/.test(struk)
    && /Subtotal\s*Rp333\.000/.test(struk) && !/Tanpa PPN/.test(struk)]);
  await layouts(fo.p, fo.p.url().replace(BASE, ""), "struk");
  await fo.p.goto(`${BASE}${inv}`);
  await fo.p.getByRole("heading", { name: /^INV-KMG-/, level: 1 }).waitFor();
  flow.push(["paid in full: Lunas, no tender sheet, no void", /Lunas/.test(await main(fo.p)) && (await fo.p.getByRole("form", { name: "Terima pembayaran" }).count()) === 0
    && (await fo.p.getByRole("button", { name: "Ajukan Pembatalan" }).count()) === 0]);

  // Jual Cepat: a tabir surya; pay; the pharmacist sees it in Siapkan.
  await fo.p.goto(`${BASE}/kasir/jual-cepat`);
  await fo.p.getByRole("heading", { name: "Jual Cepat", exact: true, level: 1 }).waitFor();
  await layouts(fo.p, "/kasir/jual-cepat", "jual-cepat");
  const jf = fo.p.getByRole("form", { name: "Jual cepat" });
  // the products are tiles: one press adds one to the tagihan
  await fo.p.getByRole("button", { name: "Tambah Tabir Surya SPF 50 Rp222.000" }).click();
  await jf.getByLabel("Jumlah Tabir Surya SPF 50", { exact: true }).waitFor();
  const pieces = jf.getByLabel("Jumlah Tabir Surya SPF 50", { exact: true });
  // The page ends a press in a timer (ui/field-check.tsx), and a wrong number is said after the press. Four keys in 20 ms came before that timer; no hand does.
  await fo.p.evaluate(() => new Promise<void>((done) => { setTimeout(done); }));
  await pieces.fill("");
  for (const k of "2.5") await pieces.press(k);
  await pieces.press("Tab");
  await jf.getByText("Tulis angka bulat, misalnya 2 atau 1.000.").waitFor({ timeout: 5000 }).catch(() => {});
  flow.push(["A10-02: 2.5 pieces stay 2.5 and are refused, never 25", (await pieces.evaluate((e: Element) => (e as HTMLInputElement).value)) === "2.5" && (await jf.getByText("Tulis angka bulat, misalnya 2 atau 1.000.").count()) === 1]);
  await pieces.fill("1");
  await jf.getByRole("button", { name: "Terbitkan Tagihan" }).click();
  await fo.p.getByRole("heading", { name: /^INV-KMG-\d{6}-0002/, level: 1 }).waitFor(); // the bill opens at once
  flow.push(["the counter tagihan is handed over after payment", /Diserahkan setelah lunas/.test(await main(fo.p))]);
  // HYG-AUDIT-35: the counter sale is paid by manual QRIS (static sticker) with its reference; the struk names it.
  const qf = fo.p.getByRole("form", { name: "Terima pembayaran" });
  // The chip works once the form has hydrated: click until the reference field shows.
  const pickQris = async () => {
    for (let i = 0; i < 20 && (await qf.getByLabel("Nomor referensi QRIS").count()) === 0; i++) {
      await qf.getByRole("group", { name: "Metode bayar 1" }).getByRole("button", { name: "QRIS", exact: true }).click();
      await fo.p.waitForTimeout(250);
    }
  };
  await pickQris();
  flow.push(["QRIS is offered without a payment port and asks for the reference", (await qf.getByLabel("Nomor referensi QRIS").count()) === 1]);
  const qinv = fo.p.url().replace(BASE, "");
  await layouts(fo.p, qinv, "tagihan-qris-manual", pickQris);
  await fo.p.goto(`${BASE}${qinv}`);
  await fo.p.getByRole("heading", { name: /^INV-KMG-/, level: 1 }).waitFor();
  await pickQris();
  await qf.getByLabel("Nomor referensi QRIS").fill("412345678901");
  await qf.getByRole("button", { name: "Terima Rp222.000" }).click();
  await ok(fo.p, /Pembayaran diterima\. Struk KW-KMG-\d{6}-0002/);
  await fo.p.getByRole("link", { name: "Lihat Struk" }).click();
  await fo.p.getByRole("heading", { name: /^Struk KW-KMG-/, level: 1 }).waitFor();
  flow.push(["the struk names the manual QRIS reference and amount", /QRIS \(Ref 412345678901\)\s*Rp222\.000/.test(await main(fo.p))]);
  report.qrisStruk = fo.p.url().replace(BASE, "");

  // Minta Produk Lagi (0654): what a patient asked for from her own page is answered here and opens as a tagihan with her name on it.
  await fo.p.goto(`${BASE}/jadwal/permintaan-pasien`);
  await fo.p.getByRole("link", { name: "Jual di Kasir Ayu Pratiwi" }).waitFor();
  flow.push(["the request names the products and the words of the patient", /2 Tabir Surya SPF 50, 1 Masker Lama/.test(await main(fo.p)) && /Diambil sepulang kerja/.test(await main(fo.p))]);
  await layouts(fo.p, "/jadwal/permintaan-pasien", "permintaan-produk");
  await fo.p.getByRole("link", { name: "Jual di Kasir Ayu Pratiwi" }).click();
  const askedForm = fo.p.getByRole("form", { name: "Jual cepat" });
  await askedForm.getByLabel("Jumlah Tabir Surya SPF 50", { exact: true }).waitFor();
  const askedFor = await main(fo.p);
  flow.push(["Jual Cepat opens with her name and two tubes, and says what cannot be sold", (await askedForm.getByLabel("Jumlah Tabir Surya SPF 50", { exact: true }).evaluate((e: Element) => (e as HTMLInputElement).value)) === "2"
    && /Permintaan Ayu Pratiwi dari Halaman Pasien/.test(askedFor) && /Tidak bisa dijual di sini sekarang: Masker Lama/.test(askedFor) && /RM-0000000072002/.test(askedFor)]);
  await layouts(fo.p, fo.p.url().replace(BASE, ""), "jual-dari-permintaan");
  // a search on the server keeps the sale of the request
  await fo.p.goto(`${fo.p.url()}&cari=Serum`);
  await fo.p.getByRole("search").getByLabel("Cari produk").fill("Tabir");
  await fo.p.getByRole("search").getByRole("button", { name: "Cari" }).click();
  await fo.p.waitForURL(/cari=Tabir/);
  await askedForm.getByLabel("Jumlah Tabir Surya SPF 50", { exact: true }).waitFor();
  flow.push(["searching keeps the request's products and her name", /permintaan=/.test(fo.p.url()) && /Permintaan Ayu Pratiwi dari Halaman Pasien/.test(await main(fo.p))]);

  // E1-17 / HYG-AUDIT-17: Jual Paket for Dewi (no visit on the tagihan) with Maya BC as the closing BC, at 390 and 1440.
  const paket = `/kasir/paket-saldo/${seed.dewi}`;
  const one: [string, string[]][] = [];
  await fo.p.goto(`${BASE}${paket}`);
  await fo.p.getByRole("heading", { name: /^Dewi Lestari/, level: 1 }).waitFor();
  one.push(["jual paket", await prominent(fo.p)]);
  await layouts(fo.p, paket, "paket-saldo-jual", undefined, [390, 1440]);
  const pf = fo.p.getByRole("form", { name: "Jual paket" });
  await pickOption(pf.getByLabel("Paket"), { label: "Paket 3x Facial · Rp1.800.000" });
  await pickOption(pf.getByLabel("BC Closing (opsional)"), { label: "Maya BC" });
  await pf.getByRole("button", { name: "Terbitkan Tagihan Paket" }).click();
  await fo.p.getByRole("heading", { name: /^INV-KMG-/, level: 1 }).waitFor();
  const pinv = fo.p.url().replace(BASE, "");
  const card = fo.p.getByRole("region", { name: "BC Penjualan Ini" });
  const closingBc = async () => (await card.innerText()).match(/BC Closing\s+(.+)/)?.[1]?.trim();
  flow.push(["E1-17: the package tagihan (no visit) is attributed to the closing BC chosen at sale", await closingBc() === "Maya BC"]);
  await fo.p.getByRole("form", { name: "Terima pembayaran" }).getByRole("button", { name: "Terima Rp1.800.000" }).click();
  await ok(fo.p, /Pembayaran diterima/);
  // Correct the closing BC: replacing a set BC asks for a reason and waits for approval.
  const af = card.getByRole("form", { name: "BC penjualan ini" });
  await pickOption(af.getByLabel("BC Closing"), { label: "Nina BC" });
  await af.getByLabel("Alasan koreksi").fill("Koreksi BC Closing paket");
  await af.getByRole("button", { name: "Simpan BC" }).click();
  // revalidation replaces the form (and its status) with the pending badge: wait for the persisted view
  await card.getByText("Menunggu persetujuan koreksi").waitFor();
  await fo.p.goto(`${BASE}${pinv}`);
  await card.getByText("Menunggu persetujuan koreksi").waitFor();
  flow.push(["E1-17: the correction waits for approval; the card keeps Maya BC until then", await closingBc() === "Maya BC"]);
  await layouts(fo.p, pinv, "atribusi-pending", undefined, [390, 1440]);
  // The package is paid in full and Dewi is here today (open visit): Pesan Sesi shows beside Jual Paket, as an outline button.
  await fo.p.goto(`${BASE}${paket}`);
  await fo.p.getByRole("heading", { name: /^Dewi Lestari/, level: 1 }).waitFor();
  const pesan = fo.p.locator("article").filter({ hasText: "Paket 3x Facial" }).getByRole("button", { name: "Pesan Sesi" });
  await pesan.waitFor();
  one.push(["jual paket + pesan sesi", await prominent(fo.p)]);
  flow.push(["Pesan Sesi beside Jual Paket is outline", (await pesan.getAttribute("data-variant")) === "outline"]);
  await layouts(fo.p, paket, "paket-saldo-pesan", undefined, [390, 1440]);
  for (const w of [390, 1440]) {
    await fo.p.setViewportSize({ width: w, height: 900 });
    await fo.p.goto(`${BASE}${paket}`);
    await pesan.waitFor();
    one.push([`jual paket + pesan sesi @${w}`, await prominent(fo.p)]);
  }
  report.prominent = one;
  flow.push(["Paket & Saldo: exactly one prominent button in every state", one.every(([, b]) => b.length === 1)
    && one[0][1][0] === "Terbitkan Tagihan Paket" && one.slice(1).every(([, b]) => b[0] === "Terbitkan Tagihan Paket")]);
  await fo.c.close();

  const ph = await open("ph", "203.0.113.202");
  await ph.p.goto(`${BASE}/apotek/siapkan`);
  await ph.p.getByRole("heading", { level: 1 }).waitFor(); await loaded(ph.p);
  const prep = await main(ph.p);
  flow.push(["Siapkan lists the counter sale as Penjualan langsung", /Penjualan langsung/.test(prep) && /Tabir Surya SPF 50/.test(prep)]);
  await layouts(ph.p, "/apotek/siapkan", "apotek-siapkan");
  await ph.c.close();

  // Void: a second cashier requests on an unpaid tagihan; the manager approves in Persetujuan.
  const fo2 = await open("fo2", "203.0.113.203");
  await fo2.p.goto(`${BASE}/kasir/jual-cepat`);
  await fo2.p.getByRole("heading", { name: /^Jual Cepat/, level: 1 }).waitFor();
  const jf2 = fo2.p.getByRole("form", { name: "Jual cepat" });
  await fo2.p.getByRole("button", { name: "Tambah Serum Vitamin C Rp333.000" }).click();
  await jf2.getByLabel("Jumlah Serum Vitamin C", { exact: true }).waitFor();
  await jf2.getByRole("button", { name: "Terbitkan Tagihan" }).click();
  await fo2.p.getByRole("heading", { name: /^INV-KMG-/, level: 1 }).waitFor();
  const vinv = fo2.p.url().replace(BASE, "");
  await layouts(fo2.p, vinv, "void-form", async () => { await fo2.p.getByRole("button", { name: "Ajukan Pembatalan" }).click(); await fo2.p.getByLabel("Alasan pembatalan").waitFor(); });
  await fo2.p.getByRole("button", { name: "Ajukan Pembatalan" }).click();
  await fo2.p.getByLabel("Alasan pembatalan").fill("Pasien batal membeli");
  await fo2.p.getByRole("button", { name: "Kirim Pengajuan" }).click();
  // the page revalidates into the pending view (the form is replaced): wait for the new view
  await fo2.p.getByText("Pembatalan tagihan sedang diajukan").first().waitFor();
  await fo2.p.goto(`${BASE}${vinv}`);
  await fo2.p.getByRole("heading", { name: /^INV-KMG-/, level: 1 }).waitFor();
  flow.push(["while the void is pending, no payment", /Pembatalan tagihan sedang diajukan/.test(await main(fo2.p)) && (await fo2.p.getByRole("form", { name: "Terima pembayaran" }).count()) === 0]);
  await fo2.p.goto(`${BASE}/kasir/terbuka`);
  await fo2.p.getByRole("heading", { name: /^Tagihan Terbuka/, level: 1 }).waitFor();
  flow.push(["Tagihan Terbuka shows the pending void", /pembatalan diajukan/i.test(await main(fo2.p))]);
  await layouts(fo2.p, "/kasir/terbuka", "terbuka");
  await fo2.c.close();

  const mgr = await open("mgr", "203.0.113.204", true);
  await mgr.p.goto(`${BASE}/persetujuan`);
  await mgr.p.getByRole("heading", { level: 1 }).waitFor(); await loaded(mgr.p);
  // the row of the table (the filter chip of the same name is a link too)
  const waiting = (text: string) => mgr.p.getByRole("table", { name: "Permintaan menunggu" }).getByRole("row").filter({ hasText: text }).first().getByRole("link").first();
  await waiting("Pasien batal membeli").click();
  await mgr.p.getByRole("button", { name: "Setujui" }).first().waitFor();
  await mgr.p.getByRole("button", { name: "Setujui" }).first().click();
  await mgr.p.waitForTimeout(1500);
  await mgr.p.goto(`${BASE}${vinv}`);
  await mgr.p.getByRole("heading", { name: /^INV-KMG-/, level: 1 }).waitFor();
  const vt = await main(mgr.p);
  flow.push(["the manager approves on the issue day: the tagihan is Dibatalkan", /Dibatalkan/.test(vt) && /Tagihan dibatalkan/.test(vt)]);
  // E1-17: the manager approves the attribution correction (requester fo ≠ approver).
  await mgr.p.goto(`${BASE}/persetujuan`);
  await mgr.p.getByRole("heading", { level: 1 }).waitFor();
  await waiting("Koreksi BC Closing paket").click();
  await mgr.p.getByRole("button", { name: "Setujui" }).first().waitFor();
  await mgr.p.getByRole("button", { name: "Setujui" }).first().click();
  await mgr.p.waitForTimeout(1500);
  // PIM-01 (0675): a discount over the cashier's limit. The manager stays signed in from above.
  const ask = await open("fo2", "203.0.113.208");
  const discounted = async (alone = false) => {
    await ask.p.goto(`${BASE}/kasir/jual-cepat`);
    await ask.p.getByRole("heading", { name: "Jual Cepat", exact: true, level: 1 }).waitFor(); await loaded(ask.p);
    const sale = ask.p.getByRole("form", { name: "Jual cepat" });
    await ask.p.getByRole("button", { name: "Tambah Serum Vitamin C Rp333.000" }).click();
    await sale.getByLabel("Jumlah Serum Vitamin C", { exact: true }).waitFor();
    if (!alone) {
      await ask.p.getByRole("button", { name: "Tambah Tabir Surya SPF 50 Rp222.000" }).click();
      await sale.getByLabel("Jumlah Tabir Surya SPF 50", { exact: true }).waitFor();
    }
    await sale.getByRole("button", { name: "Tambah diskon atau promo untuk Serum Vitamin C" }).click();
    await sale.getByLabel("Diskon Serum Vitamin C").fill("33000");
    await pickOption(sale.getByLabel("Alasan diskon Serum Vitamin C"), { label: "Pasien langganan" });
    await sale.getByLabel("Catatan diskon Serum Vitamin C").fill("Dijanjikan manajer");
    await sale.getByRole("button", { name: "Terbitkan Tagihan" }).click();
    await ask.p.getByRole("heading", { name: /^INV-KMG-/, level: 1 }).waitFor(); await loaded(ask.p);
    return ask.p.url().replace(BASE, "");
  };
  const dinv = await discounted();
  const waitsNow = await main(ask.p);
  flow.push(["PIM-01: the bill says that the discount waits, who decides and since when", { waits: /Diskon menunggu persetujuan/.test(waitsNow) && /Diminta Rp33\.000/.test(waitsNow), who: /Manajer cabang atau Owner memutuskan/.test(waitsNow),
    since: /Ditunggu di kasir, (baru saja|\d+ menit)/.test(waitsNow) }]);
  await layouts(ask.p, dinv, "diskon-menunggu");
  // a colleague at the same desk reads it, but cannot take it back
  const mate = await open("fo", "203.0.113.209");
  await mate.p.goto(`${BASE}${dinv}`);
  await mate.p.getByRole("heading", { name: /^INV-KMG-/, level: 1 }).waitFor(); await loaded(mate.p);
  flow.push(["PIM-01: a colleague sees that it waits, without Tarik Permintaan", /Manajer cabang atau Owner memutuskan/.test(await main(mate.p)) && (await mate.p.getByRole("button", { name: "Tarik Permintaan" }).count()) === 0]);
  // The cashier has begun with the payment.
  await loaded(ask.p);
  const half = ask.p.getByRole("form", { name: "Terima pembayaran" });
  // The line that waits cannot be paid yet: the sheet proposes the rest and says why.
  await half.getByRole("button", { name: "Terima Rp222.000" }).waitFor();
  const offer = await half.innerText();
  flow.push(["PIM-01: the sheet proposes what can be paid now and says why it is less than the balance", offer.includes("Baru Rp222.000 yang bisa dibayar: diskon di tagihan ini masih menunggu persetujuan.") && /Sisa setelah pembayaran ini\s*Rp333\.000/.test(offer) ? true : { ok: false, offer }]);
  await half.getByRole("group", { name: "Metode bayar 1" }).getByRole("button", { name: "EDC" }).click();
  await half.getByLabel("Jumlah EDC").fill("100000");
  await half.getByLabel("Bank").first().fill("BCA");
  await half.getByLabel("Nomor trace").fill("000123");
  // The rest in a second row: again only what can be paid now. The answer arrives while both rows stand here.
  await half.getByRole("button", { name: "Bagi Pembayaran" }).click();
  await half.getByLabel("Dibayar tunai").waitFor();
  // The manager: the notice, the request on top, the yes.
  await mgr.p.goto(`${BASE}/saya/notifikasi`);
  await mgr.p.getByRole("heading", { level: 1 }).waitFor(); await loaded(mgr.p);
  const rang = await main(mgr.p);
  flow.push(["PIM-01: the manager is told at once", /[Dd]itunggu|menunggu/.test(rang) ? true : { ok: false, rang: rang.slice(0, 600) }]);
  await mgr.p.screenshot({ path: `${OUT}/notifikasi-manajer-1440.png`, fullPage: true });
  await layouts(mgr.p, "/persetujuan", "persetujuan-ditunggu");
  const top = await mgr.p.getByRole("table", { name: "Permintaan menunggu" }).getByRole("row").filter({ hasText: "Serum" }).first().innerText();
  flow.push(["PIM-01: Persetujuan says that somebody waits at the desk", /Ditunggu di kasir/.test(top) ? true : { ok: false, top }]);
  await mgr.p.getByRole("table", { name: "Permintaan menunggu" }).getByRole("row").filter({ hasText: "Ditunggu di kasir" }).first().getByRole("link").first().click();
  await mgr.p.getByRole("button", { name: "Setujui" }).first().waitFor();
  await mgr.p.getByRole("button", { name: "Setujui" }).first().click();
  // Nobody touches the cashier's page: it reads the bill again within half a minute.
  current = ask.p;
  await ask.p.getByText("Sekarang bisa dibayar Rp522.000. Isian Anda tetap. Sesuaikan jumlahnya sebelum menerima uang.").waitFor({ timeout: 60_000 });
  const value = (label: string) => half.getByLabel(label).first().evaluate((e: Element) => (e as HTMLInputElement).value);
  const kept = [await value("Jumlah EDC"), await value("Bank"), await value("Nomor trace"), await value("Dibayar tunai")];
  flow.push(["PIM-01: the bill follows by itself; both rows of Bagi Pembayaran stay as typed, with the line about the new amount", kept.join("|").replaceAll(".", "") === "100000|BCA|000123|122000" && !/[Dd]iskon (di tagihan ini masih )?menunggu persetujuan/.test(await main(ask.p)) ? true : { ok: false, kept }]);
  for (const w of [390, 820, 1180, 1440]) {
    await ask.p.setViewportSize({ width: w, height: 900 });
    await ask.p.waitForTimeout(250);
    await measure(ask.p, `diskon-dijawab-${w}`, `diskon-dijawab-${w}`);
  }
  // A second request, taken back by who asked; nobody has touched this sheet, so it takes the new amount.
  await discounted();
  await ask.p.getByRole("button", { name: "Tarik Permintaan" }).click();
  const take = ask.p.getByRole("alertdialog");
  await take.getByText("Baris ini kembali ke harga normal dan bisa dibayar.").waitFor();
  for (const w of [390, 1440]) {
    await ask.p.setViewportSize({ width: w, height: 900 });
    await ask.p.waitForTimeout(400);
    await measure(ask.p, `tarik-permintaan-${w}`);
    await ask.p.screenshot({ path: `${OUT}/tarik-permintaan-${w}.png` });
  }
  await take.getByRole("button", { name: "Biarkan Menunggu" }).click();
  await take.waitFor({ state: "detached" });
  flow.push(["PIM-01: Biarkan Menunggu leaves the request", /Diskon menunggu persetujuan/.test(await main(ask.p))]);
  await ask.p.waitForTimeout(600); // one place pressed twice within 450 ms is one press (components/ui/layer-press.ts)
  await ask.p.getByRole("button", { name: "Tarik Permintaan" }).click();
  await take.getByRole("button", { name: "Tarik Permintaan" }).click();
  await ok(ask.p, "Permintaan diskon ditarik. Baris ini kembali ke harga normal.");
  await ask.p.getByRole("form", { name: "Terima pembayaran" }).getByRole("button", { name: "Terima Rp555.000" }).waitFor();
  flow.push(["PIM-01: Tarik Permintaan: the normal price is back and the untouched sheet takes the whole amount", !/Diskon menunggu persetujuan|Isian Anda tetap/.test(await main(ask.p))]);
  // Only the line that waits: nothing can be paid yet, so there is no button that must fail.
  await discounted(true);
  await ask.p.getByText("Belum ada yang bisa dibayar: diskon di tagihan ini masih menunggu persetujuan.").waitFor();
  flow.push(["PIM-01: nothing can be paid yet: a sentence and no Terima", (await ask.p.getByRole("button", { name: /^Terima / }).count()) === 0]);
  for (const w of [390, 1440]) {
    await ask.p.setViewportSize({ width: w, height: 900 });
    await ask.p.waitForTimeout(250);
    await measure(ask.p, `diskon-belum-bisa-${w}`, `diskon-belum-bisa-${w}`);
  }
  await ask.p.getByRole("button", { name: "Tarik Permintaan" }).click();
  await take.getByRole("button", { name: "Tarik Permintaan" }).click();
  await ask.p.getByRole("form", { name: "Terima pembayaran" }).getByRole("button", { name: "Terima Rp333.000" }).waitFor();
  flow.push(["PIM-01: the withdrawn request opens the payment of the whole line", true]);
  // A colleague takes a part on another screen; this page has not read it yet, so its press is refused. The refusal leaves when the page has the new balance.
  const third = await discounted();
  await mate.p.goto(`${BASE}${third}`);
  const other = mate.p.getByRole("form", { name: "Terima pembayaran" });
  await other.waitFor(); await loaded(mate.p);
  const swipe = async (at: typeof other, amount: string, trace: string) => {
    await at.getByRole("group", { name: "Metode bayar 1" }).getByRole("button", { name: "EDC" }).click();
    await at.getByLabel("Jumlah EDC").fill(amount);
    await at.getByLabel("Bank").first().fill("BCA");
    await at.getByLabel("Nomor trace").fill(trace);
  };
  await swipe(other, "100000", "000201");
  await ask.p.reload();
  await half.waitFor(); await loaded(ask.p);
  await swipe(half, "222000", "000202");
  await other.getByRole("button", { name: "Terima Rp100.000" }).click();
  await mate.p.getByRole("region", { name: "Pembayaran diterima" }).waitFor();
  await half.getByRole("button", { name: "Terima Rp222.000" }).click();
  const no = ask.p.getByText("Jumlah melebihi yang bisa dibayar sekarang. Baris yang diskonnya masih menunggu persetujuan belum bisa dibayar.");
  await no.waitFor();
  await ask.p.getByText("Baru Rp122.000 yang bisa dibayar: diskon di tagihan ini masih menunggu persetujuan.").waitFor({ timeout: 60_000 });
  const after = [(await no.count()) === 0, (await value("Jumlah EDC")).replace(".", ""), await value("Nomor trace"), await half.getByText("Jumlahnya melebihi yang bisa dibayar sekarang.").count()];
  flow.push(["PIM-01: the refusal leaves with the balance it spoke of; what was typed stays", after.join("|") === "true|222000|000202|1" ? true : { ok: false, after }]);
  // The manager says no: the line is at its normal price and can be paid.
  await mgr.p.goto(`${BASE}/persetujuan`);
  await mgr.p.getByRole("heading", { level: 1 }).waitFor(); await loaded(mgr.p);
  await mgr.p.getByRole("table", { name: "Permintaan menunggu" }).getByRole("row").filter({ hasText: "Ditunggu di kasir" }).first().getByRole("link").first().click();
  await mgr.p.getByRole("button", { name: "Tolak" }).first().waitFor(); await loaded(mgr.p);
  await mgr.p.getByRole("button", { name: "Tolak" }).first().click();
  await mgr.p.getByLabel("Alasan penolakan").first().fill("Diskon tidak sesuai aturan");
  await mgr.p.waitForTimeout(600);
  await mgr.p.getByRole("button", { name: "Tolak" }).last().click();
  current = ask.p;
  await ask.p.getByText("Sekarang bisa dibayar Rp455.000. Isian Anda tetap. Sesuaikan jumlahnya sebelum menerima uang.").waitFor({ timeout: 60_000 });
  const refused = await main(ask.p);
  flow.push(["PIM-01: the manager rejects: the normal price stays, the typed fields too, and no refusal is left", !/[Dd]iskon (di tagihan ini masih )?menunggu persetujuan|melebihi/.test(refused) && (await value("Nomor trace")) === "000202" && (await value("Jumlah EDC")).replace(".", "") === "222000" ? true : { ok: false, refused }]);
  for (const w of [390, 1440]) {
    await ask.p.setViewportSize({ width: w, height: 900 });
    await ask.p.waitForTimeout(250);
    await measure(ask.p, `diskon-ditolak-${w}`, `diskon-ditolak-${w}`);
  }
  await half.getByLabel("Jumlah EDC").click(); // as a person does: until the next press, layer-press.ts lets a sent button rest when its words change
  await half.getByLabel("Jumlah EDC").fill("455000");
  await half.getByRole("button", { name: "Terima Rp455.000" }).click();
  await ask.p.getByRole("region", { name: "Pembayaran diterima" }).waitFor();
  flow.push(["PIM-01: after the no the whole rest is taken", /Lunas/.test(await main(ask.p))]);
  await mate.c.close();
  await ask.c.close();
  await mgr.c.close();

  // The cashier sees the corrected BC on the Atribusi BC card, at 390 and 1440.
  const fo3 = await open("fo", "203.0.113.207");
  await fo3.p.goto(`${BASE}${pinv}`);
  await fo3.p.getByRole("heading", { name: /^INV-KMG-/, level: 1 }).waitFor();
  const card3 = fo3.p.getByRole("region", { name: "BC Penjualan Ini" });
  const t3 = await card3.innerText();
  flow.push(["E1-17: after approval the Atribusi BC card names the corrected BC (Nina BC), nothing pending",
    t3.match(/BC Closing\s+(.+)/)?.[1]?.trim() === "Nina BC" && !/Menunggu persetujuan koreksi/.test(t3)]);
  await layouts(fo3.p, pinv, "atribusi", undefined, [390, 1440]);
  await fo3.c.close();

  // Owner reads a chosen branch; the auditor sees the patient masked.
  const own = await open("own", "203.0.113.205", true);
  await own.p.goto(`${BASE}/kasir?cabang=${seed.branches.b1}`);
  await own.p.getByRole("heading", { name: "Kasir", exact: true, level: 1 }).waitFor();
  flow.push(["owner: the branch picker names Kemang, and the Kemang queue", (await own.p.getByRole("button", { name: "Cabang: Cabang Kemang" }).count()) === 1 && /INV-KMG-/.test(await main(own.p))]);
  await own.c.close();
  const au = await open("au", "203.0.113.206", true);
  await au.p.goto(`${BASE}${inv}`);
  await au.p.getByRole("heading", { name: /^INV-KMG-/, level: 1 }).waitFor();
  const masked = await main(au.p);
  flow.push(["auditor: the patient masked, no tender sheet", !/Dewi Lestari/.test(masked) && /\*\*\*001/.test(masked) && (await au.p.getByRole("form", { name: "Terima pembayaran" }).count()) === 0]);
  await au.c.close();
  flow.push(["no console error in any session", (report.console as string[]).length === 0]);
} catch (e) {
  report.error = String(e).slice(0, 2500);
  if (current) await (current as Page).screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => undefined);
} finally {
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  await browser.close();
}
}
