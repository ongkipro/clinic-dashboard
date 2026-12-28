// T-078 browser evidence (Piutang & Refund UX-14, PR-21/37/15/63) at 390/820/1180/1440 and 200 % text: the FO reads the
// receivables with aging filters (rows, filtered-empty), the refunds (a cash refund Diajukan) and Siap Dijadikan Piutang;
// refunds a paid facial to the balance (paid at once); converts a visit's delivered unpaid remainder; collects part of a
// receivable in cash with change; asks for a write-off; the owner approves the cash refund and the write-off, and writes off a
// remainder (a short reason refused); the FO pays the approved cash refund; admin pusat has no access; the auditor reads
// masked with no actions. No console error. HYG-AUDIT-96: Tunai and "Barang kembali utuh" chosen on Lina's handed serum survive the
// form reset after an empty reason is refused before the database: the resend is a cash refund waiting for approval with the unit
// recorded as returned (read from the throwaway database), not a refund to the balance.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/piutang.spec.ts out-dir
// Seed: tests/ui/seeds/piutang.seed.ts — run: pnpm ui:run tests/ui/piutang.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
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
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; people: Record<string, { email: string; staffId: string }>; branches: Record<string, string>; dewi: string; ayu: string; sari: string; nina: string; invFacial: string; invSerum: string; cashRefund: string; cashApproval: string; rcv: string; rcv2: string; invReturn: string; invPair: string };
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
  waitFor(o?: object): Promise<void>; click(): Promise<void>; fill(v: string): Promise<void>; press(k: string): Promise<void>; inputValue(): Promise<string>; innerText(): Promise<string>; textContent(): Promise<string | null>; count(): Promise<number>;
  check(): Promise<void>; getAttribute(n: string): Promise<string | null>; selectOption(v: string | object): Promise<unknown>; getByText(t: string | RegExp, o?: { exact?: boolean }): Locator;
  isChecked(): Promise<boolean>;
};
type Page = {
  url(): string; goto(u: string): Promise<unknown>; waitForURL(u: string | RegExp): Promise<void>; waitForTimeout(ms: number): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void>;
  getByLabel(t: string, o?: { exact?: boolean }): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string | RegExp, o?: { exact?: boolean }): Locator; locator(s: string): Locator;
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
  const approve = async (p: Page, id: string) => {
    await p.goto(`${BASE}/persetujuan/${id}`);
    await p.getByRole("button", { name: "Setujui" }).first().waitFor();
    await p.getByRole("button", { name: "Setujui" }).first().click();
    await p.waitForTimeout(1500);
  };

  // FO: the receivables, aging filters, the refunds and Siap.
  const fo = await open("fo", "203.0.113.231");
  await fo.p.goto(`${BASE}/piutang`);
  await fo.p.getByText(/Total belum lunas/).filter({ visible: true }).waitFor();
  const l0 = await main(fo.p);
  flow.push(["Piutang lists Sari's two open receivables, total Rp550.000", /Total belum lunas\s*Rp550\.000/.test(l0) && (l0.match(/Sari Wulandari/g) ?? []).length === 2 && /45 hari/.test(l0)]);
  await layouts(fo.p, "/piutang", "piutang");
  await fo.p.goto(`${BASE}/piutang?umur=31-60`);
  await fo.p.locator("main:visible").getByText(/45 hari/).filter({ visible: true }).first().waitFor(); // the table and the compact rows are both in the page
  const l1 = await main(fo.p);
  await fo.p.goto(`${BASE}/piutang?umur=%3E90`);
  await fo.p.getByText("Tidak ada piutang yang cocok dengan filter.").waitFor();
  flow.push(["aging 31-60 shows the 45-day receivable only; >90 is filtered-empty with Hapus Filter",
    (l1.match(/Sari Wulandari/g) ?? []).length === 1 && /Rp150\.000/.test(l1) && (await fo.p.getByRole("link", { name: "Hapus Filter" }).count()) === 1]);
  // DECIDED-q-ux UX-4: under the page's own tabs these choices are one button that names the chosen one, never a second track
  await fo.p.getByRole("button", { name: /^Umur: / }).click();
  flow.push(["UX4D-08: the filtered-empty list keeps its status and age choices", (await fo.p.getByRole("menuitem").count()) === 6]);
  await fo.p.keyboard.press("Escape");
  await layouts(fo.p, "/piutang?umur=%3E90", "piutang-kosong");
  await fo.p.goto(`${BASE}/piutang?lihat=refund`);
  await fo.p.getByText(/Ayu Pratiwi/).first().waitFor();
  const r0 = await main(fo.p);
  flow.push(["Refund lists Ayu's cash refund Diajukan", /Ayu Pratiwi[\s\S]*Rp333\.000[\s\S]*Uang ke pasien[\s\S]*Diajukan/.test(r0)]);
  await layouts(fo.p, "/piutang?lihat=refund", "refund");

  // Ajukan Refund: the picker, then Dewi's facial to the balance (paid at once).
  await fo.p.getByRole("link", { name: "Ajukan Refund" }).first().click();
  await fo.p.getByRole("heading", { name: "Ajukan Refund", level: 1 }).waitFor();
  await fo.p.getByRole("link", { name: /Dewi Lestari/ }).first().waitFor();
  flow.push(["the picker lists the paid tagihan of the branch", /Dewi Lestari/.test(await main(fo.p)) && /Rp600\.000/.test(await main(fo.p))]);
  await layouts(fo.p, "/piutang/refund/baru", "refund-pilih");
  await fo.p.goto(`${BASE}/piutang/refund/baru?tagihan=${seed.invFacial}`);
  await fo.p.getByRole("form", { name: "Ajukan refund" }).waitFor();
  await layouts(fo.p, `/piutang/refund/baru?tagihan=${seed.invFacial}`, "refund-form", async () => { await fo.p.getByRole("form", { name: "Ajukan refund" }).waitFor(); });
  const rf = fo.p.getByRole("form", { name: "Ajukan refund" });
  flow.push(["Tujuan defaults to Saldo pasien; Uang names who approves", (await rf.getByRole("button", { name: "Refund ke Saldo" }).count()) === 1
    && await (async () => { await rf.getByLabel("Uang", { exact: true }).check(); const t = await rf.innerText(); await rf.getByLabel("Saldo pasien", { exact: true }).check(); return /Pengembalian uang perlu persetujuan Owner\./.test(t); })()]);
  // HYG-AUDIT-39 (REVIEW-W7 B1/M1): Enter in Jumlah only opens the question (no refund posted); an edit closes it again.
  await rf.getByLabel(/^Pasien\s*Pasien berubah/).check(); // 0249: a cause is asked, none is preselected
  await rf.getByLabel("Alasan").fill("Pasien batal perawatan"); // a valid form, so an un-intercepted Enter would post
  const amt = rf.getByLabel("Jumlah", { exact: true });
  const yes = rf.getByRole("button", { name: "Ya, Refund ke Saldo" });
  await amt.press("Enter");
  const asked = await yes.waitFor({ timeout: 5000 }).then(() => true, () => false);
  const v0 = await amt.inputValue();
  await amt.fill(`${v0}0`);
  await amt.fill(v0);
  flow.push(["Refund ke Saldo: Enter in Jumlah only asks; editing closes the question", asked && (await yes.count()) === 0
    && new URL(fo.p.url()).pathname === "/piutang/refund/baru"]);
  await rf.getByLabel("Alasan").fill("Pasien batal perawatan");
  await rf.getByRole("button", { name: "Refund ke Saldo" }).click();
  await rf.getByRole("button", { name: "Ya, Refund ke Saldo" }).click(); // HYG-AUDIT-39 confirm step
  await fo.p.getByRole("heading", { name: "Refund Rp600.000", level: 1 }).waitFor();
  const rd = await main(fo.p);
  flow.push(["the balance refund goes in at once: Masuk saldo (Saldo pasien)", /Masuk saldo/.test(rd) && /Saldo pasien/.test(rd) && /Alasan\s+Pasien batal perawatan/.test(rd)]);

  // HYG-AUDIT-96 (form reset): Tunai and "Barang kembali utuh" on Lina's handed serum, sent without a reason. The empty reason is
  // refused before the database, so the form keeps n (not remounted) and React resets it in place: both choices must survive, or the
  // resend refunds to the balance (irreversible) without the returned unit.
  await fo.p.goto(`${BASE}/piutang/refund/baru?tagihan=${seed.invReturn}`);
  const rr = fo.p.getByRole("form", { name: "Ajukan refund" });
  await rr.waitFor();
  await rr.getByLabel(/^Pasien\s*Pasien berubah/).check();
  await rr.getByLabel("Uang", { exact: true }).check();
  await fo.p.waitForTimeout(500); // scrolling brings the box to the place of the last press: within 450 ms that is one press (layer-press.ts 1)
  await rr.getByLabel(/Pasien mengembalikan barangnya/).check();
  await rr.getByRole("button", { name: "Ajukan Refund Uang" }).click();
  await rr.getByRole("alert").filter({ hasText: "Tulis alasan (3 sampai 500 huruf)." }).waitFor();
  const kept = {
    tunai: await rr.getByLabel("Uang", { exact: true }).isChecked(),
    notSaldo: !(await rr.getByLabel("Saldo pasien", { exact: true }).isChecked()),
    returned: await rr.getByLabel(/Pasien mengembalikan barangnya/).isChecked(),
    cashButton: (await rr.getByRole("button", { name: "Ajukan Refund Uang" }).count()) === 1,
  };
  await rr.getByLabel("Alasan").fill("Kemasan rusak, pasien mengembalikan serum");
  await rr.getByRole("button", { name: "Ajukan Refund Uang" }).click();
  await fo.p.waitForURL(/\/piutang\/refund\/[0-9a-f-]{36}$/);
  await fo.p.getByRole("heading", { name: "Refund Rp333.000", level: 1 }).waitFor();
  const lr = await main(fo.p);
  const linaRefund = new URL(fo.p.url()).pathname.split("/").pop()!;
  // The returned unit has no screen (refund_request records it for the stock return at payment): read the row itself.
  let stored: Record<string, unknown> | null = null;
  if (process.env.BOOKING_OTP_DB_URL) {
    const pg = (await import("pg")).default;
    const db = new pg.Client({ connectionString: process.env.BOOKING_OTP_DB_URL });
    db.on("error", () => {});
    await db.connect();
    try {
      stored = (await db.query(`select destination, state, delivered, returned_quantity from refunds where id = $1`, [linaRefund])).rows[0] ?? null;
    } finally {
      await db.end();
    }
  }
  report.linaRefund = { kept, stored };
  flow.push(["HYG-AUDIT-96: Uang and Pasien mengembalikan barangnya survive the refused empty reason; the resend is a cash refund waiting for approval with 1 unit returned", {
    ...kept,
    cashPath: /Uang ke pasien/.test(lr) && /Diajukan/.test(lr) && !/Saldo pasien/.test(lr) && /Refund ini perlu persetujuan orang lain/.test(lr) && /Alasan\s+Kemasan rusak/.test(lr),
    storedCashReturned: stored?.destination === "cash" && stored?.state === "requested" && stored?.delivered === true && stored?.returned_quantity === 1,
  }]);

  // 0634: a second refund of the same item is refused in words that say what to do; the one who asked takes the request back while nobody decided it
  await fo.p.goto(`${BASE}/piutang/refund/baru?tagihan=${seed.invPair}`);
  const again = fo.p.getByRole("form", { name: "Ajukan refund" });
  const askOne = async () => {
    await again.waitFor();
    await again.getByLabel(/^Pasien\s*Pasien berubah/).check(); await again.getByLabel("Uang", { exact: true }).check();
    await again.getByLabel(/^Jumlah/).first().fill("100000"); await again.getByLabel("Alasan").fill("Pasien minta sebagian uangnya");
    await again.getByRole("button", { name: "Ajukan Refund Uang" }).click();
  };
  await askOne();
  await fo.p.waitForURL(/\/piutang\/refund\/[0-9a-f-]{36}$/);
  const waiting = fo.p.url();
  await fo.p.goto(`${BASE}/piutang/refund/baru?tagihan=${seed.invPair}`);
  await askOne();
  const told = again.getByRole("alert").filter({ hasText: "masih punya refund yang belum selesai" }); await told.waitFor();
  const words = await told.innerText();
  await fo.p.goto(waiting);
  const take = fo.p.getByRole("form", { name: "Tarik refund" }); await take.waitFor();
  await layouts(fo.p, new URL(waiting).pathname, "refund-withdraw", async () => { await fo.p.getByRole("form", { name: "Tarik refund" }).waitFor(); });
  await take.getByRole("button", { name: "Tarik Refund" }).click();
  await fo.p.waitForTimeout(600); // one place pressed twice within 450 ms is one press
  await take.getByRole("button", { name: /^Ya/ }).click();
  await take.waitFor({ state: "detached" });
  flow.push(["0634: one refund at a time, refused in words; Tarik Refund by the one who asked ends the request", /Selesaikan atau tarik refund itu dulu/.test(words) && /Pengajuannya ditarik/.test(await main(fo.p))]);

  // Siap Dijadikan Piutang: Nina's visit converts.
  await fo.p.goto(`${BASE}/piutang?lihat=siap`);
  await fo.p.getByText(/Nina Kartika/).waitFor();
  await layouts(fo.p, "/piutang?lihat=siap", "siap");
  await fo.p.getByRole("button", { name: "Jadikan Piutang Rp333.000" }).click();
  await fo.p.getByRole("heading", { name: /^Piutang Nina Kartika/, level: 1 }).waitFor();
  const cv = await main(fo.p);
  report.convertText = cv.slice(0, 600);
  flow.push(["Jadikan Piutang opens the new receivable (Terbuka, Rp333.000, its tagihan line)", /Terbuka/.test(cv) && /Serum Vitamin C[\s\S]*Rp333\.000/.test(cv)]);
  flow.push(["Asal utang names the bill the debt came from, once", (await fo.p.getByRole("region", { name: "Asal utang" }).getByRole("link", { name: /^Lihat tagihan / }).count()) === 1]);

  // Collect Rp100.000 of Sari's Rp400.000 in cash with change.
  await fo.p.goto(`${BASE}/piutang/${seed.rcv}`);
  await fo.p.getByRole("form", { name: "Terima pembayaran piutang" }).waitFor();
  await layouts(fo.p, `/piutang/${seed.rcv}`, "piutang-detail", async () => { await fo.p.getByRole("form", { name: "Terima pembayaran piutang" }).waitFor(); });
  const cf = fo.p.getByRole("form", { name: "Terima pembayaran piutang" });
  await cf.getByLabel(/Jumlah/).fill("100000");
  await cf.getByLabel("Uang diterima").fill("150000");
  await cf.getByRole("button", { name: "Terima Rp100.000" }).click();
  await ok(fo.p, /Pembayaran piutang diterima\. Struk KW-KMG-.*Kembalian Rp50\.000/);
  await fo.p.goto(`${BASE}/piutang/${seed.rcv}`);
  await fo.p.getByRole("region", { name: "Riwayat pembayaran" }).waitFor();
  flow.push(["the collection: Sisa Rp300.000, a KW receipt in Riwayat pembayaran", /Sisa\s*Rp300\.000/.test(await main(fo.p)) && /KW-KMG-[^\n]*Tunai/.test(await main(fo.p))]);
  // Ajukan Hapus Buku on the 45-day receivable.
  await fo.p.goto(`${BASE}/piutang/${seed.rcv2}`);
  await fo.p.getByRole("button", { name: "Ajukan Hapus Buku" }).click(); // the reason and the send button sit in the confirm dialog
  const wf = fo.p.getByRole("alertdialog").getByRole("form", { name: "Ajukan hapus buku" });
  await wf.getByLabel("Alasan").fill("Pasien pindah ke luar negeri");
  await wf.getByRole("button", { name: "Ajukan Hapus Buku" }).click();
  await fo.p.getByText(/Hapus buku sudah diajukan/).waitFor();
  flow.push(["the FO's write-off request waits for the owner", /Hapus buku sudah diajukan\. Owner memutuskannya di Persetujuan/.test(await main(fo.p))]);
  await fo.c.close();

  // Owner: approves the cash refund and the write-off; writes off Sari's remainder (a short reason refused).
  const own = await open("own", "203.0.113.232", true);
  await approve(own.p, seed.cashApproval);
  await own.p.goto(`${BASE}/persetujuan`);
  await own.p.getByRole("heading", { level: 1 }).waitFor();
  await own.p.getByRole("table", { name: "Permintaan menunggu" }).getByRole("row").filter({ hasText: "Hapus piutang" }).first().getByRole("link").first().click();
  await own.p.getByRole("button", { name: "Setujui" }).first().waitFor();
  await own.p.getByRole("button", { name: "Setujui" }).first().click();
  await own.p.waitForTimeout(1500);
  await own.p.goto(`${BASE}/piutang/${seed.rcv2}`);
  await own.p.getByRole("heading", { name: /^Piutang Sari Wulandari/, level: 1 }).waitFor();
  flow.push(["the approved write-off: Dihapus buku Rp150.000, no action left", /Dihapus buku/.test(await main(own.p)) && (await own.p.getByRole("form").count()) === 0]);
  await own.p.goto(`${BASE}/piutang/${seed.rcv}`);
  await own.p.getByRole("button", { name: "Hapus Buku Rp300.000" }).click(); // opens the confirm dialog, posts nothing
  const of = own.p.getByRole("alertdialog").getByRole("form", { name: "Hapus buku piutang" });
  await of.getByLabel(/Alasan/).fill("Hilang");
  await of.getByRole("button", { name: "Hapus Buku Rp300.000" }).click(); // HYG-AUDIT-39 confirm step
  await own.p.getByRole("alert").filter({ hasText: "Tulis alasan minimal 10 huruf." }).waitFor();
  const refused = true;
  // the refusal keeps the dialog open with the typed reason; closed and opened again it is still there
  const keptReason = (await of.getByLabel(/Alasan/).inputValue()) === "Hilang";
  await of.getByRole("button", { name: "Batal" }).click();
  await own.p.getByRole("button", { name: "Hapus Buku Rp300.000" }).click();
  flow.push(["the write-off dialog keeps the reason after a refusal and after Batal", keptReason && (await of.getByLabel(/Alasan/).inputValue()) === "Hilang"]);
  await of.getByLabel(/Alasan/).fill("Pasien tidak dapat dihubungi tiga bulan");
  await own.p.waitForTimeout(600); // one place pressed twice within 450 ms is one press (components/ui/layer-press.ts)
  await own.p.locator("[data-rest]").first().waitFor({ state: "detached" });
  await of.getByRole("button", { name: "Hapus Buku Rp300.000" }).click();
  await own.p.locator("main:visible").getByText("Dihapus buku", { exact: true }).filter({ visible: true }).first().waitFor();
  await own.p.goto(`${BASE}/piutang/${seed.rcv}`);
  await own.p.getByRole("heading", { name: /^Piutang Sari Wulandari/, level: 1 }).waitFor();
  const w1 = await main(own.p);
  flow.push(["the owner's write-off: a short reason refused, then Dihapus buku with Rp100.000 collected and Rp300.000 written off",
    refused && /Dihapus buku/.test(w1) && /Terbayar\s*Rp100\.000/.test(w1) && /Dihapus buku\s*Rp300\.000/.test(w1)]);
  await own.c.close();

  // FO pays the approved cash refund.
  const fo2 = await open("fo", "203.0.113.233");
  await fo2.p.goto(`${BASE}/piutang/refund/${seed.cashRefund}`);
  await fo2.p.getByRole("form", { name: "Bayar refund" }).waitFor();
  await layouts(fo2.p, `/piutang/refund/${seed.cashRefund}`, "refund-detail", async () => { await fo2.p.getByRole("form", { name: "Bayar refund" }).waitFor(); });
  await fo2.p.getByRole("form", { name: "Bayar refund" }).getByRole("button", { name: "Catat Sudah Dibayar" }).click();
  // Paid: the form's section leaves on revalidation (the Dibayar badge is the answer).
  await fo2.p.getByRole("form", { name: "Bayar refund" }).waitFor({ state: "detached" });
  await fo2.p.goto(`${BASE}/piutang/refund/${seed.cashRefund}`);
  await fo2.p.getByRole("heading", { name: "Refund Rp333.000", level: 1 }).waitFor();
  flow.push(["the approved cash refund is paid: Dibayar", /Dibayar/.test(await main(fo2.p)) && (await fo2.p.getByRole("form", { name: "Bayar refund" }).count()) === 0]);
  await fo2.c.close();

  // Admin pusat: no access (PR-63).
  const ap = await open("ap", "203.0.113.234", true);
  await ap.p.goto(`${BASE}/piutang`);
  await ap.p.getByText("Anda tidak memiliki akses ke piutang dan refund.").filter({ visible: true }).waitFor();
  await ap.p.goto(`${BASE}/piutang/${seed.rcv}`);
  await ap.p.getByText("Anda tidak memiliki akses ke piutang dan refund.").filter({ visible: true }).waitFor();
  flow.push(["admin pusat has no access to Piutang & Refund (list and detail)", !/Sari Wulandari/.test(await main(ap.p))]);
  await ap.c.close();

  // Auditor: masked, no actions.
  const au = await open("au", "203.0.113.235", true);
  await au.p.goto(`${BASE}/piutang`);
  await au.p.getByText(/Total belum lunas/).filter({ visible: true }).waitFor();
  const a1 = await main(au.p);
  flow.push(["the auditor reads the receivables masked with no action", !/Sari Wulandari|Nina Kartika/.test(a1) && /Rp333\.000/.test(a1)
    && (await au.p.getByRole("link", { name: "Ajukan Refund" }).count()) === 0]);
  await layouts(au.p, "/piutang", "piutang-auditor");
  await au.p.goto(`${BASE}/piutang/${seed.rcv}`);
  await au.p.getByRole("heading", { level: 1 }).waitFor();
  flow.push(["the auditor's receivable detail has no form", (await au.p.getByRole("form").count()) === 0]);
  await au.c.close();
} catch (e) {
  report.error = String(e).slice(0, 400);
  if (current) await (current as Page).screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => undefined);
} finally {
  await browser.close();
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
}
}
