// T-067 browser evidence (Pembelian, UX-52, 17:180/186, 19:141–145, PR-90) at 390/820/1180/1440 and 200 % text.
// Purchasing lands on PO (the sent PO with its total) and saves a new draft; the pharmacist reads the PO without money,
// is refused a batch without expiry (UX-52 blocked copy), receives part of the PO, has no access to Utang and opens
// Transfer; finance lands on Utang, records the invoice from the uninvoiced receipt (Rp5,000,000), pays Rp2,000,000 and
// sees Rp3,000,000 outstanding (scenario PR-90); the owner reads Pemasok and Retur. No console error.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/pembelian.spec.ts out-dir
// Seed: tests/ui/seeds/pembelian.seed.ts — run: pnpm ui:run tests/ui/pembelian.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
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
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; people: Record<string, { email: string; staffId: string }>; po: string; transfers: { way: string; short: string }; branches: Record<string, string> };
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
  first(): Locator; filter(o: object): Locator; locator(s: string): Locator; getByRole(r: string, o?: object): Locator; getByLabel(t: string | RegExp, o?: { exact?: boolean }): Locator;
  waitFor(o?: object): Promise<void>; click(): Promise<void>; fill(v: string): Promise<void>; innerText(): Promise<string>; inputValue(): Promise<string>; textContent(): Promise<string | null>; count(): Promise<number>;
  check(): Promise<void>; getAttribute(n: string): Promise<string | null>; selectOption(v: string | object): Promise<unknown>; getByText(t: string | RegExp, o?: { exact?: boolean }): Locator;
};
type Page = {
  goto(u: string): Promise<unknown>; url(): string; waitForURL(u: string | RegExp): Promise<void>; waitForTimeout(ms: number): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void>;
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
async function layouts(page: Page, path: string, name: string, prep?: () => Promise<void>) {
  for (const w of [390, 820, 1180, 1440]) {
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
  const q = `?cabang=${seed.branches.b1}`;

  // Purchasing: /pembelian lands on PO; the sent PO and its detail; a new PO draft.
  const pur = await open("pur", "203.0.113.181");
  await pur.p.goto(`${BASE}/pembelian`);
  await pur.p.waitForURL(`${BASE}/pembelian/po`);
  await pur.p.getByRole("heading", { name: /^Order Pembelian/, level: 1 }).waitFor();
  // a tenant-wide role picks the branch: the seeded PO is at Cabang Kemang
  await pur.p.goto(`${BASE}/pembelian/po${q}`);
  await pur.p.getByRole("heading", { name: "Order Pembelian (PO)", level: 1 }).waitFor(); await loaded(pur.p);
  flow.push(["purchasing lands on PO; the sent PO listed with its total", /PO-\d{6}-\d{4}[\s\S]*PT Farma Nusantara[\s\S]*Terkirim[\s\S]*Rp/.test(await main(pur.p))]);
  await layouts(pur.p, `/pembelian/po${q}`, "po");
  await pur.p.getByRole("link", { name: "Buat PO" }).click();
  await pur.p.waitForURL(/\/pembelian\/po\/baru/);
  const poForm = pur.p.getByRole("form", { name: "Buat PO" });
  await pickOption(poForm.getByLabel("Pemasok"), { label: "CV Medika Jaya" });
  await pickOption(poForm.getByLabel("Item 1"), { label: "Kasa Steril (lembar)" });
  await poForm.getByLabel("Jumlah").fill("50");
  await poForm.getByLabel("Harga satuan (Rp)").fill("1500");
  await poForm.getByRole("button", { name: "Simpan Draf" }).click();
  await pur.p.waitForURL(/\/pembelian\/po\/[0-9a-f-]{36}\?ok=po$/);
  await ok(pur.p, "PO dibuat sebagai draf.");
  flow.push(["a new PO saved as a draft: it opens with Tandai Terkirim in its header", /Draf[\s\S]*CV Medika Jaya/.test(await main(pur.p)) && (await pur.p.getByRole("button", { name: "Tandai Terkirim" }).count()) === 1]);
  // Next keeps the last pages mounted: Buat PO opened again by its link is a blank form, not the saved one leaving again.
  // At this width the list stands beside the open PO, so its Buat PO is there without a way back.
  await pur.p.getByRole("link", { name: "Buat PO" }).click();
  await pur.p.waitForURL(/\/pembelian\/po\/baru/);
  await pur.p.getByRole("form", { name: "Buat PO" }).waitFor();
  await pur.p.waitForTimeout(500);
  flow.push(["Buat PO again: still on the form, and blank", (await pur.p.getByRole("form", { name: "Buat PO" }).getByLabel("Jumlah").inputValue()) === "" && (await pur.p.getByRole("form", { name: "Buat PO" }).count()) === 1]);
  await layouts(pur.p, `/pembelian/po/baru${q}`, "po-baru");
  // 0247: Terima Transfer counts the parcel per batch
  const terima = `/pembelian/transfer/${seed.transfers.way}/terima`;
  await pur.p.goto(`${BASE}${terima}`);
  const tf = pur.p.getByRole("form", { name: "Terima transfer" });
  await tf.waitFor();
  await tf.getByLabel("Datang baik").fill("1");
  await tf.getByText("1 btl tidak datang.").waitFor();
  await tf.getByLabel("Foto paket").waitFor({ state: "attached" });
  await layouts(pur.p, terima, "transfer-terima");
  await pur.p.goto(`${BASE}${terima}`);
  await tf.getByLabel("Datang baik").fill("2"); // the count is typed, never filled in from what was sent
  await tf.getByRole("checkbox").check();
  await tf.getByRole("button", { name: "Simpan Penerimaan" }).click();
  await pur.p.waitForURL(`${BASE}/pembelian/transfer/${seed.transfers.way}?ok=terima-transfer`);
  await pur.p.locator("main:visible").getByText(/Transfer diterima/).filter({ visible: true }).first().waitFor(); // the page streams after its address
  flow.push(["a whole transfer is received", /Transfer diterima/.test(await main(pur.p))]);
  await pur.c.close();

  // Pharmacist: receive the sent PO with batch, expiry, quantity (no price shown), then a missing expiry is refused.
  const ph = await open("ph", "203.0.113.182");
  await ph.p.goto(`${BASE}/pembelian/po/${seed.po}`);
  await ph.p.getByRole("heading", { level: 1 }).waitFor();
  const det = await main(ph.p);
  flow.push(["pharmacist reads the PO without money", /Dipesan[\s\S]*Serum Hialuronat\s+10 /.test(det) && !/Rp/.test(det)]);
  await layouts(ph.p, `/pembelian/po/${seed.po}`, "po-rinci");
  await ph.p.getByRole("link", { name: "Terima Barang" }).click();
  await ph.p.waitForURL(/\/pembelian\/penerimaan\/baru\?po=/);
  const rf = ph.p.getByRole("form", { name: "Terima barang" });
  const serum = rf.getByRole("group", { name: /^Serum Hialuronat/ }); // the lines stand by name, so Kasa Steril is the first one
  await serum.getByLabel("Nomor batch").fill("SRM-25B");
  await serum.getByLabel("Jumlah diterima").fill("4");
  await rf.getByRole("button", { name: "Simpan Penerimaan" }).click();
  await ph.p.getByRole("alert").filter({ hasText: "Batch tanpa tanggal kedaluwarsa tidak dapat diterima" }).first().waitFor();
  flow.push(["UX-52 blocked copy: a batch without expiry is refused", true]);
  flow.push(["a refused receipt keeps what was typed", (await serum.getByLabel("Nomor batch").inputValue()) === "SRM-25B" && (await serum.getByLabel("Jumlah diterima").inputValue()) === "4"]);
  await serum.getByLabel("Kedaluwarsa").fill(new Date(Date.now() + 200 * 86_400_000).toISOString().slice(0, 10));
  await rf.getByRole("button", { name: "Simpan Penerimaan" }).click();
  await ph.p.waitForURL(/\/pembelian\/penerimaan\/[0-9a-f-]{36}\?ok=terima$/); // the receipt itself, which leads back to its PO
  await ph.p.locator(`main:visible a[href='/pembelian/po/${seed.po}']`).first().click();
  await ph.p.waitForURL(`${BASE}/pembelian/po/${seed.po}`);
  await ph.p.locator("main:visible").getByText("Diterima sebagian", { exact: true }).filter({ visible: true }).first().waitFor();
  await loaded(ph.p); // the list beside it says the same words, and may come before the PO itself
  flow.push(["partial receipt against the PO: partially received", /Serum Hialuronat\s+10 \S+\s+4 /.test(await main(ph.p))]);
  await ph.p.goto(`${BASE}/pembelian/utang`);
  await ph.p.getByText("Anda tidak memiliki akses ke halaman Utang Pemasok.").waitFor();
  flow.push(["pharmacist: no access to Utang", true]);
  await ph.p.goto(`${BASE}/pembelian/transfer`);
  await ph.p.getByRole("heading", { name: /^Transfer/, level: 1 }).waitFor();
  await layouts(ph.p, "/pembelian/transfer", "transfer");
  // 0247: the sender's page of a transfer that came short and damaged
  await ph.p.goto(`${BASE}/pembelian/transfer/${seed.transfers.short}`);
  await ph.p.getByRole("heading", { name: /^Transfer ke Cabang BSD/, level: 1 }).waitFor();
  flow.push(["a short transfer: what is missing and damaged, and who decides", /Datang rusak/.test(await main(ph.p)) && /Tidak datang/.test(await main(ph.p)) && /Yang memutuskan Manajer Cabang Kemang atau Owner/.test(await main(ph.p))]);
  await layouts(ph.p, `/pembelian/transfer/${seed.transfers.short}`, "transfer-selisih");
  await ph.c.close();

  // Finance: Utang lands; record the invoice from the uninvoiced receipt (Rp5,000,000), pay Rp2,000,000 → Rp3,000,000.
  const fin = await open("fin", "203.0.113.183", true); // finance enrols a second factor first
  await fin.p.goto(`${BASE}/pembelian`);
  await fin.p.waitForURL(`${BASE}/pembelian/utang`);
  await fin.p.getByRole("heading", { name: /^Utang Pemasok/, level: 1 }).waitFor();
  await fin.p.goto(`${BASE}/pembelian/utang${q}`); // a tenant-wide role picks the branch
  await fin.p.getByRole("heading", { name: "Utang Pemasok", level: 1 }).waitFor(); await loaded(fin.p);
  flow.push(["finance lands on Utang; the uninvoiced receipt and the expected credit shown", /Belum difakturkan[\s\S]*Serum Hialuronat[\s\S]*Rp\s?5\.000\.000/.test(await main(fin.p)) && /Nota kredit ditunggu/.test(await main(fin.p))]);
  await fin.p.getByRole("link", { name: "Catat Faktur" }).click();
  await fin.p.waitForURL(/\/pembelian\/utang\/baru/);
  const inv = fin.p.getByRole("form", { name: "Catat faktur" });
  await pickOption(inv.getByLabel("Pemasok"), { label: "PT Farma Nusantara" });
  await inv.getByLabel("Nomor faktur").fill("INV/FN/0091");
  // the scenario's receipt only (Rp5,000,000): all delivery notes, without the pharmacist's partial receipt of 4 btl
  await pickOption(inv.getByLabel("Surat jalan"), { label: "Semua, 2 surat jalan" });
  await inv.getByRole("checkbox", { name: /Serum Hialuronat · 4 btl/ }).uncheck(); // its amount field names the item too
  await inv.getByRole("button", { name: "Simpan Faktur" }).click();
  // the recorded invoice opens on its own page
  await fin.p.waitForURL(/\/pembelian\/utang\/[0-9a-f-]{36}\?.*ok=faktur$/);
  await fin.p.getByRole("heading", { name: "Faktur INV/FN/0091", level: 1 }).waitFor();
  flow.push(["the invoice recorded from the receipt at its GRNI", /Total\s+Rp\s?5\.000\.000/.test(await main(fin.p))]);
  await layouts(fin.p, fin.p.url().slice(BASE.length), "faktur");
  const pay = fin.p.getByRole("form", { name: "Bayar faktur" });
  // a refused payment keeps what was typed; put back to the whole remainder, a second press would pay it all
  await pay.getByLabel("Jumlah (Rp)").fill("0");
  await pay.getByLabel("Referensi (opsional)").fill("TRF-0091");
  await pay.getByRole("button", { name: "Simpan Pembayaran" }).click();
  await fin.p.getByRole("alert").filter({ hasText: "Tulis jumlah pembayaran." }).first().waitFor();
  flow.push(["a refused payment keeps its amount and reference", (await pay.getByLabel("Jumlah (Rp)").inputValue()) === "0" && (await pay.getByLabel("Referensi (opsional)").inputValue()) === "TRF-0091"]);
  await pay.getByLabel("Jumlah (Rp)").fill("2000000");
  await pay.getByRole("button", { name: "Simpan Pembayaran" }).click();
  await fin.p.getByText(/^Sisa Rp\s?3\.000\.000$/).first().waitFor();
  flow.push(["PR-90: the payable shows Rp3,000,000 outstanding", /Dibayar\s+Rp\s?2\.000\.000[\s\S]*Sisa\s+Rp\s?3\.000\.000/.test(await main(fin.p))]);
  flow.push(["the next payment starts from the new remainder", (await pay.getByLabel("Jumlah (Rp)").inputValue()) === "3000000"]);
  await fin.p.goto(`${BASE}/pembelian/utang${q}`);
  await fin.p.getByRole("heading", { name: "Utang Pemasok", level: 1 }).waitFor(); await loaded(fin.p);
  flow.push(["the list shows the same outstanding amount", /INV\/FN\/0091[\s\S]*?Rp\s?3\.000\.000/.test(await main(fin.p))]);
  // HYG-AUDIT-46: finance asks to give up an expected credit the supplier never issues (0256: the owner decides); the first press only asks (two-step confirm).
  const wo = fin.p.locator("main:visible summary").filter({ hasText: "Minta Hapus Tagihan" }).first();
  await wo.click();
  const woForm = fin.p.getByRole("form", { name: /^Minta Hapus Tagihan/ }).first();
  await woForm.getByLabel("Alasan").fill("Pemasok menolak menerbitkan nota kredit");
  await woForm.getByRole("button", { name: "Minta Hapus Tagihan", exact: true }).click();
  flow.push(["write-off asks before posting (names the amount)", await woForm.getByRole("alert").filter({ hasText: /Minta Hapus Tagihan ke[\s\S]*Rp/ }).isVisible()]);
  await woForm.getByRole("button", { name: "Batal" }).click();
  await layouts(fin.p, `/pembelian/utang${q}`, "utang");
  await fin.c.close();

  // Owner reads Pemasok and Retur.
  const own = await open("own", "203.0.113.184", true);
  await own.p.goto(`${BASE}/pembelian/pemasok${q}`);
  await own.p.getByRole("heading", { name: "Pemasok", level: 1 }).waitFor();
  flow.push(["owner: the supplier master with terms", /Syarat bayar[\s\S]*PT Farma Nusantara\s+30 hari/.test(await main(own.p))]);
  await layouts(own.p, `/pembelian/pemasok${q}`, "pemasok");
  await own.p.goto(`${BASE}/pembelian/retur${q}`);
  await own.p.getByRole("heading", { name: /^Retur/, level: 1 }).waitFor();
  flow.push(["retur listed with its reason and the credit note awaited", /Rusak[\s\S]*Nota kredit ditunggu/.test(await main(own.p))]);
  await own.c.close();
} catch (e) {
  report.error = String(e).slice(0, 2500);
  if (current) await (current as Page).screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => undefined);
} finally {
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  await browser.close();
}
}
