// T-085 browser evidence (Tutup Kasir, UX-15, PR-19) at 390/820/1180/1440 and 200 % text: the FO counts the drawer of its
// open shift blind (no cash amount on the page, nor in its data) with the unbilled visit named and linked (billed: gone); a difference keeps
// the first count and shows the expectation; the next count needs a reason and waits for a manager, also when exact; Buka Kasir with a float from the empty state; a short count waits for a manager, who approves it in
// Persetujuan; an escalated count shows "Di atas batas Anda" to the manager and the owner approves it; a rejected count goes to Hitung
// Ulang; the FO cannot open another cashier's shift; the auditor reads masked without forms; admin pusat has no access. No console error.
// Finance (UX4C-06, -07): the period bar on Rekonsiliasi, Ringkasan Keuangan and Ekspor; the payout form linked from Mutasi and Ringkasan.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/tutup-kasir.spec.ts out-dir
// Seed: tests/ui/seeds/tutup-kasir.seed.ts — run: pnpm ui:run tests/ui/tutup-kasir.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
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
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as {
  password: string; people: Record<string, { email: string; staffId: string }>; branches: Record<string, string>; visit: string;
  shifts: { old: string; open: string; waiting: string; esc: string }; approvals: { waiting: string; esc: string };
};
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
  first(): Locator; filter(o: object): Locator; locator(s: string): Locator; getByRole(r: string, o?: object): Locator; getByLabel(t: string | RegExp, o?: { exact?: boolean }): Locator; uncheck(): Promise<void>; inputValue(): Promise<string>; setInputFiles(f: { name: string; mimeType: string; buffer: Buffer }): Promise<void>;
  waitFor(o?: object): Promise<void>; click(): Promise<void>; fill(v: string): Promise<void>; innerText(): Promise<string>; textContent(): Promise<string | null>; count(): Promise<number>; evaluateAll<R>(f: (e: Element[]) => R): Promise<R>;
  check(): Promise<void>; getAttribute(n: string): Promise<string | null>; selectOption(v: string | object): Promise<unknown>; getByText(t: string | RegExp, o?: { exact?: boolean }): Locator;
};
type Page = {
  goto(u: string): Promise<unknown>; waitForURL(u: string | RegExp): Promise<void>; waitForTimeout(ms: number): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void>;
  getByLabel(t: string, o?: { exact?: boolean }): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string | RegExp, o?: { exact?: boolean }): Locator; locator(s: string): Locator;
  evaluate<T>(f: () => T): Promise<T>; url(): string; screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>; addStyleTag(o: { content: string }): Promise<unknown>; reload(): Promise<unknown>;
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
    const vis = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const ctl = [...document.querySelectorAll("main a, main button, main input:not([type=hidden]), main textarea, main select, main summary")].filter(vis);
    return {
      overflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth),
      smallest: ctl.map((e) => { const t = (["checkbox", "radio"].includes((e as HTMLInputElement).type) && (e.closest("label") ?? e.closest("li")) ? (e.closest("label") ?? e.closest("li"))! : e); return [Math.round(t.getBoundingClientRect().height), `${t.tagName}.${(t.getAttribute("type") ?? "")}:${(t.textContent ?? "").trim().slice(0, 30)}`] as const; })
        .filter(([hgt]) => hgt < 44).slice(0, 4).map(([hgt, d]) => `${hgt}:${d}`),
      // Text squeezed to a sliver: a block narrower than four characters of its own font that breaks onto more than
      // three lines (one letter per line at 200 %); visually hidden text (sr-only) is not laid out for reading.
      squeezed: [...document.querySelectorAll("main dd, main p, main span")].filter((e) => {
        const r = e.getBoundingClientRect();
        const cs = getComputedStyle(e);
        const em = parseFloat(cs.fontSize);
        const lh = parseFloat(cs.lineHeight) || em * 1.2;
        return e.checkVisibility() && !e.classList.contains("sr-only") && // the fields of a closed Filter have a box but are not shown
          cs.display !== "inline" && r.width > 0 && r.width < 4 * em && r.height > 3 * lh && (e.textContent ?? "").trim().length > 4;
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
      const shoot = (zoom === 1 && (w === 390 || w === 820 || w === 1440)) || (zoom === 2 && w === 390);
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
  const L = "/kasir/tutup";
  // Once counted, the counted cash is divided (bank, petty cash, drawer; 0273), also while the count waits: that is the page's only form, no count again.
  // What is left to do at a counted shift: divide the money, and a note for the next shift. No form counts, corrects or decides.
  const onlyDivide = async (p: Page) => (await p.locator("main:visible form[aria-label]:visible").evaluateAll((e: Element[]) => e.map((x) => x.getAttribute("aria-label")).sort().join("|"))) === "Bagi uang shift|Tulis catatan untuk shift berikutnya";
  const S = (id: string) => `${L}/${id}`;
  const approve = async (p: Page, id: string, yes: boolean, reason?: string) => {
    await p.goto(`${BASE}/persetujuan/${id}`);
    await p.getByRole("heading", { level: 1 }).waitFor();
    if (yes) {
      await p.getByRole("button", { name: "Setujui" }).first().click();
    } else {
      await p.getByRole("button", { name: "Tolak", exact: true }).click();
      await p.getByLabel("Alasan penolakan").fill(reason ?? "Hitung ulang");
      await p.getByRole("button", { name: "Tolak", exact: true }).click(); // the submit (the first Tolak turned into the reason field)
    }
    await p.waitForTimeout(1500);
  };

  // FO Rina: her open shift on the page; the expectation per tender; a short count asks for the reason.
  const fo = await open("fo", "203.0.113.251");
  await fo.p.goto(`${BASE}${L}`);
  await fo.p.getByRole("region", { name: "Shift saya" }).waitFor(); await loaded(fo.p);
  // Her shifts are read in their own table: "Untuk siapa" above it names her colleagues, and until the page answers it is a plain select whose
  // names count as text of the page.
  const hers = fo.p.locator("main:visible").getByRole("table", { name: "Shift kasir" });
  await hers.getByText("Selesai", { exact: true }).waitFor();
  const l0 = await main(fo.p), rows0 = await hers.innerText();
  flow.push(["FO sees her open shift (float Rp200.000) and only her own shifts", /Modal awal Rp200\.000/.test(l0) && /Rina Kasir/.test(rows0) && !/Doni Kasir|Sari Kasir/.test(rows0)]);
  await layouts(fo.p, L, "tutup");
  await fo.p.goto(`${BASE}${S(seed.shifts.open)}`);
  await fo.p.getByRole("form", { name: "Tutup kasir" }).waitFor();
  const d0 = await main(fo.p);
  // the served document (markup and the data in it) of the open shift, not only what the page shows
  const wire = await fo.p.evaluate(async () => (await fetch(location.href)).text());
  flow.push(["blind: no cash amount, sum or expectation on the page or in its data; the EDC row to match with the slip stays",
    !/Rp(300|500|400|600)\.000/.test(d0) && !/\b(300000|500000|400000|600000)\b/.test(wire) && !/(300|500|400|600)\.000/.test(wire)
    && /EDC\s+Cocokkan dengan slip EDC\s+\d+\s+Rp100\.000/.test(d0) && /tampil setelah uang di laci dihitung/i.test(d0)]);
  // PLAN rank 2: the visit without a tagihan, by name with its link; billed: the line is gone
  const unb = fo.p.getByRole("region", { name: "Kunjungan belum ditagih" });
  flow.push(["the unbilled visit is named with its link, as a warning", /Dewi Lestari/.test(d0) && /Kasir tetap bisa ditutup/.test(d0)
    && (await fo.p.getByRole("link", { name: "Tagih Dewi Lestari" }).getAttribute("href")) === `/kasir/kunjungan/${seed.visit}`]);
  await layouts(fo.p, S(seed.shifts.open), "shift-open", async () => { await fo.p.getByRole("form", { name: "Tutup kasir" }).waitFor(); });
  const f = fo.p.getByRole("form", { name: "Tutup kasir" });
  await f.getByRole("button", { name: "Tutup Kasir" }).click(); // empty
  await fo.p.getByRole("alert").filter({ hasText: "Isi jumlah uang tunai" }).first().waitFor();
  await measure(fo.p, "shift-count-error-1440", "shift-count-error-1440");
  await f.getByLabel("Uang tunai di laci (Rp)").fill("480000");
  const typed = await f.innerText();
  // the field repeats what was typed (tests/ui/money-fields.test.ts); no other amount stands in the form
  flow.push(["typing the count says nothing about a difference: the only amount is the typed one", !/Selisih/.test(typed) && (typed.match(/Rp\s*[\d.]+/g) ?? []).join() === "Rp480.000"]);
  // billing the named visit, then back
  await fo.p.getByRole("link", { name: "Tagih Dewi Lestari" }).click();
  await fo.p.waitForURL(`${BASE}/kasir/kunjungan/${seed.visit}`);
  await fo.p.getByRole("button", { name: "Terbitkan Tagihan" }).click();
  // 0485: this clinic holds none of the serum, so the desk is asked before the bill is made: pay now, take it later.
  const ask = fo.p.getByRole("alert").filter({ hasText: "Stok tidak cukup" });
  await ask.waitFor();
  flow.push(["goods that are not there: the desk is asked by name of the item, nothing is issued yet", /Serum Vitamin C: habis, diminta 1/.test(await ask.innerText()) && fo.p.url() === `${BASE}/kasir/kunjungan/${seed.visit}`]);
  await fo.p.waitForTimeout(600); // one place pressed twice within 450 ms is one press (components/ui/layer-press.ts)
  await ask.getByRole("button", { name: "Bayar Sekarang, Ambil Nanti" }).click();
  await fo.p.getByRole("heading", { name: /^INV-KMG-/, level: 1 }).waitFor(); // N01: issuing opens the bill
  await fo.p.goto(`${BASE}${S(seed.shifts.open)}`);
  await fo.p.getByRole("form", { name: "Tutup kasir" }).waitFor();
  flow.push(["after billing the line is gone", !/Dewi Lestari/.test(await main(fo.p)) && (await unb.count()) === 0]);
  // a wrong blind count is stored, never refused; only then the expectation shows
  await f.getByLabel("Uang tunai di laci (Rp)").fill("480000");
  await f.getByRole("button", { name: "Tutup Kasir" }).click();
  await fo.p.getByRole("form", { name: "Hitung ulang" }).waitFor();
  const r0 = await main(fo.p);
  flow.push(["the first count is kept and the expectation shows after it", /Hitungan pertama Rp480\.000, menurut sistem Rp500\.000/.test(r0) && /Selisih −Rp20\.000/.test(r0) && /Hitungan 1 · Rp480\.000/.test(r0)]);
  await layouts(fo.p, S(seed.shifts.open), "shift-first-count", async () => { await fo.p.getByRole("form", { name: "Hitung ulang" }).waitFor(); });
  const g = fo.p.getByRole("form", { name: "Hitung ulang" });
  // BILL-18: the amount now shown, typed back, does not close the shift: a reason and a reviewer, also without a difference
  await g.getByLabel("Uang tunai di laci (Rp)").fill("500.000");
  await g.getByRole("button", { name: "Hitung Ulang" }).click();
  await fo.p.getByRole("alert").filter({ hasText: "alasan selisih" }).first().waitFor();
  await measure(fo.p, "shift-recount-error-1440", "shift-recount-error-1440");
  await g.getByLabel("Uang tunai di laci (Rp)").fill("500.000");
  await g.getByLabel("Alasan selisih").fill("Satu lembar belum terhitung");
  await g.getByRole("button", { name: "Hitung Ulang" }).click();
  await fo.p.getByRole("status").filter({ hasText: "Hitungan dikirim" }).first().waitFor();
  // (a server redirect to ?dikirim=1)
  await fo.p.reload();
  await fo.p.getByRole("heading", { level: 1 }).waitFor(); await loaded(fo.p);
  const d1 = await main(fo.p);
  flow.push(["the exact amount after a wrong first count waits for the manager, both counts kept", /Menunggu persetujuan manajer/.test(d1)
    && /Hitungan 1 · Rp480\.000/.test(d1) && /Hitungan 2 · Rp500\.000/.test(d1) && await onlyDivide(fo.p)]);
  await layouts(fo.p, S(seed.shifts.open), "shift-waiting");
  const m3 = await open("mgr2", "203.0.113.248", true);
  await m3.p.goto(`${BASE}${S(seed.shifts.open)}`);
  await m3.p.getByRole("link", { name: "Buka di Persetujuan" }).click();
  await m3.p.waitForURL(/\/persetujuan\/[0-9a-f-]{36}$/);
  await m3.p.locator("main:visible").getByText("Satu lembar belum terhitung").filter({ visible: true }).first().waitFor();
  flow.push(["Persetujuan shows the first difference (Rp20.000) and the reason", /Rp20\.000/.test(await main(m3.p))]);
  await approve(m3.p, new URL(m3.p.url()).pathname.split("/").pop()!, true);
  await m3.c.close();
  current = fo.p;
  await fo.p.goto(`${BASE}${S(seed.shifts.open)}`);
  await fo.p.getByRole("heading", { level: 1 }).waitFor(); await loaded(fo.p);
  const d2 = await main(fo.p);
  flow.push(["approved: the shift is closed (Selesai, no form, payments locked copy)", /Selesai/.test(d2) && /Pembayaran baru masuk ke shift berikutnya/.test(d2)
    && /Disetujui oleh/.test(d2) && await onlyDivide(fo.p)]);
  await layouts(fo.p, S(seed.shifts.open), "shift-closed");
  // the empty "shift saya": Buka Kasir with a float
  await fo.p.goto(`${BASE}${L}`);
  await fo.p.getByRole("form", { name: "Buka kasir" }).waitFor();
  await layouts(fo.p, L, "tutup-buka", async () => { await fo.p.getByRole("form", { name: "Buka kasir" }).waitFor(); });
  await fo.p.getByRole("form", { name: "Buka kasir" }).getByLabel("Modal awal (Rp)").fill("150.000");
  await fo.p.getByRole("button", { name: "Buka Kasir" }).click();
  await fo.p.waitForURL(/\/kasir\/tutup\/[0-9a-f-]{36}$/);
  await fo.p.getByRole("form", { name: "Tutup kasir" }).waitFor();
  flow.push(["Buka Kasir opens a shift with Modal awal Rp150.000", /Modal awal\s+Rp150\.000/.test(await main(fo.p))]);
  // another cashier's shift: not found
  await fo.p.goto(`${BASE}${S(seed.shifts.waiting)}`);
  await fo.p.getByText("Shift tidak ditemukan.").waitFor();
  flow.push(["the FO cannot open another cashier's shift (not found)", !/Doni Kasir/.test(await main(fo.p))]);
  // the segment filter: filtered-empty
  await fo.p.goto(`${BASE}${L}?status=recount`);
  await fo.p.getByText("Tidak ada shift untuk filter ini.").waitFor();
  await layouts(fo.p, `${L}?status=recount`, "tutup-filtered-empty");
  await fo.c.close();

  // Manager Budi: the branch's shifts; approves Doni's short count; the escalated one is the owner's.
  const mgr = await open("mgr", "203.0.113.252", true);
  await mgr.p.goto(`${BASE}${L}?status=pending_approval`);
  await mgr.p.getByText(/Doni Kasir/).first().waitFor();
  const m0 = await main(mgr.p);
  flow.push(["the manager lists the branch's waiting shifts (Doni, Sari with Ke Owner)", /Doni Kasir/.test(m0) && /Sari Kasir/.test(m0) && /Ke Owner/.test(m0)]);
  await layouts(mgr.p, `${L}?status=pending_approval`, "tutup-manager");
  await mgr.p.goto(`${BASE}${S(seed.shifts.esc)}`);
  await mgr.p.getByRole("heading", { name: "Persetujuan" }).waitFor(); await loaded(mgr.p);
  const m1 = await main(mgr.p);
  flow.push(["an escalated count: Menunggu persetujuan Owner and Di atas batas Anda for the manager, no link to decide",
    /Menunggu persetujuan Owner/.test(m1) && /Di atas batas Anda, diteruskan ke Owner/.test(m1) && (await mgr.p.getByRole("link", { name: "Buka di Persetujuan" }).count()) === 0]);
  await layouts(mgr.p, S(seed.shifts.esc), "shift-escalated");
  // review r1 P2-2: the Persetujuan detail of the escalated count blocks the manager (the role rule of the type)
  await mgr.p.goto(`${BASE}/persetujuan/${seed.approvals.esc}`);
  await mgr.p.getByRole("heading", { level: 1 }).waitFor();
  flow.push(["the manager's Persetujuan detail of the escalated count: Jenis ini diputuskan peran lain, no Setujui",
    /Jenis ini diputuskan peran lain/.test(await main(mgr.p)) && (await mgr.p.getByRole("button", { name: "Setujui" }).count()) === 0]);
  await approve(mgr.p, seed.approvals.waiting, true);
  await mgr.p.goto(`${BASE}${S(seed.shifts.waiting)}`);
  await mgr.p.getByRole("heading", { level: 1 }).waitFor(); await loaded(mgr.p);
  const m2 = await main(mgr.p);
  flow.push(["the manager approves Doni's short count: Selesai, Disetujui oleh Budi Manajer sebagai Manajer", /Selesai/.test(m2) && /Disetujui oleh Budi Manajer sebagai Manajer/.test(m2)]);
  await mgr.c.close();

  // Owner: rejects Sari's escalated count → Hitung Ulang; Sari re-counts.
  const own = await open("own", "203.0.113.253", true);
  await approve(own.p, seed.approvals.esc, false, "Hitung ulang laci, uang lebih belum jelas");
  await own.p.goto(`${BASE}${S(seed.shifts.esc)}`);
  await own.p.getByRole("heading", { level: 1 }).waitFor(); await loaded(own.p);
  const o1 = await main(own.p);
  flow.push(["the owner rejects the escalated count: Hitung ulang with the reason shown in the history", /Hitung ulang/.test(o1) && /Ditolak oleh Ibu Pemilik sebagai Owner/.test(o1)]);
  await own.c.close();
  const fo3 = await open("fo3", "203.0.113.254");
  await fo3.p.goto(`${BASE}${S(seed.shifts.esc)}`);
  await fo3.p.getByRole("form", { name: "Hitung ulang" }).waitFor();
  await layouts(fo3.p, S(seed.shifts.esc), "shift-recount", async () => { await fo3.p.getByRole("form", { name: "Hitung ulang" }).waitFor(); });
  const h = fo3.p.getByRole("form", { name: "Hitung ulang" });
  await h.getByLabel("Uang tunai di laci (Rp)").fill("100000");
  await h.getByRole("button", { name: "Hitung Ulang" }).click();
  await fo3.p.getByRole("status").filter({ hasText: "Hitungan dikirim" }).first().waitFor();
  // (a server redirect to ?dikirim=1)
  await fo3.p.reload();
  await fo3.p.getByRole("heading", { level: 1 }).waitFor(); await loaded(fo3.p);
  flow.push(["Sari re-counts exactly: closed with two counts in the history", /Selesai/.test(await main(fo3.p)) && /Hitungan 2/.test(await main(fo3.p))]);
  await fo3.c.close();

  // Auditor: reads masked, no forms; admin pusat: no access.
  const au = await open("au", "203.0.113.255", true);
  await au.p.goto(`${BASE}${S(seed.shifts.waiting)}`);
  await au.p.getByRole("heading", { level: 1 }).waitFor(); await loaded(au.p);
  const a1 = await main(au.p);
  flow.push(["the auditor reads the shift without the reason and without forms", !/Kembalian salah hitung/.test(a1) && (await au.p.getByRole("form").count()) === 0]);
  await au.c.close();
  // Finance: last month in one press, kept by the branch chips and every export; the payout form behind both links.
  const fin = await open("fin", "203.0.113.249", true);
  const now = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
  const [y, m] = now.split("-").map(Number);
  const from = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10);
  const to = new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
  const branch = seed.branches.b1;
  // Bulan ini and Bulan lalu stand in one menu, whose button names the shown one (UX-4: no second track under the tabs of these pages)
  const months = async () => { await fin.p.getByRole("button", { name: /^Periode/ }).first().click(); return fin.p.getByRole("menuitem", { name: "Bulan lalu", exact: true }); };
  // Rekonsiliasi writes the period in full ("1 Nov 2026 – 30 Nov 2026"), Ringkasan under its title as one month: "1–30 Nov 2026"
  const short = (iso: string) => new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
  for (const [path, name, shown] of [["/keuangan/rekon", "rekon", `${short(from)} – ${short(to)}`], ["/keuangan/ringkasan", "ringkasan-keuangan", `1–${short(to)}`]]) {
    await fin.p.goto(`${BASE}${path}?cabang=${branch}`);
    await (await months()).click();
    await fin.p.waitForURL(`${BASE}${path}?dari=${from}&sampai=${to}&cabang=${branch}`);
    await fin.p.locator("main:visible").getByText(shown).filter({ visible: true }).first().waitFor();
    const marked = await (await months()).getAttribute("aria-current");
    await fin.p.keyboard.press("Escape");
    await fin.p.getByRole("menu").waitFor({ state: "hidden" });
    flow.push([`${path}: Bulan lalu shows the whole month and keeps the branch`, marked === "true" && (await fin.p.getByRole("button", { name: "Periode: Bulan lalu" }).count()) === 1
      && (await fin.p.getByRole("button", { name: "Cabang: Cabang Kemang" }).count()) === 1]);
    // the branch menu: the shown branch is marked and Semua Cabang keeps the period
    await fin.p.getByRole("button", { name: "Cabang: Cabang Kemang" }).click();
    flow.push([`${path}: the branch menu marks the shown branch and keeps the month`, (await fin.p.getByRole("menuitem", { name: "Cabang Kemang", exact: true }).getAttribute("aria-current")) === "true"
      && (await fin.p.getByRole("menuitem", { name: "Semua Cabang", exact: true }).getAttribute("href")) === `${path}?dari=${from}&sampai=${to}`]);
    await fin.p.keyboard.press("Escape");
    await layouts(fin.p, `${path}?dari=${from}&sampai=${to}&cabang=${branch}`, name, async () => { await fin.p.locator("main:visible").getByText(shown).filter({ visible: true }).first().waitFor(); });
  }
  await fin.p.goto(`${BASE}/keuangan/ekspor`);
  await (await months()).click();
  await fin.p.waitForURL(`${BASE}/keuangan/ekspor?dari=${from}&sampai=${to}`);
  await fin.p.locator(`a[href*="/ekspor?jenis="][href*="dari=${from}"]`).first().waitFor();
  const hrefs = await fin.p.evaluate(() => [...document.querySelectorAll("a[href*='/ekspor?jenis='], a[href*='/buku-besar/ekspor?']")].map((a) => a.getAttribute("href")!));
  flow.push(["every export link holds the shown period", hrefs.length > 5 && hrefs.every((x: string) => x.includes(`dari=${from}`) && x.includes(`sampai=${to}`))]);
  await layouts(fin.p, `/keuangan/ekspor?dari=${from}&sampai=${to}`, "ekspor");
  for (const path of ["/keuangan/mutasi", "/keuangan/ringkasan"]) {
    await fin.p.goto(`${BASE}${path}`);
    await fin.p.getByRole("heading", { level: 1 }).waitFor(); await loaded(fin.p);
    const said = await main(fin.p);
    // on Mutasi the form stands on the page itself, behind the main button; Ringkasan links to it
    await fin.p.locator("main:visible").getByRole(path === "/keuangan/mutasi" ? "button" : "link", { name: "Catat Setoran QRIS/EDC" }).first().click();
    if (path !== "/keuangan/mutasi") await fin.p.waitForURL(`${BASE}/keuangan/mutasi#setoran`);
    // the address #setoran opens the form by itself: no second press
    await fin.p.getByRole("form", { name: "Catat Setoran QRIS/EDC" }).waitFor();
    flow.push([`${path}: no "belum dicatat"; the button or link reaches the payout form`, !/belum dicatat/i.test(said)]);
  }
  await layouts(fin.p, "/keuangan/mutasi", "mutasi", async () => { await fin.p.locator("main:visible").getByRole("button", { name: "Catat Setoran QRIS/EDC" }).waitFor(); });
  await fin.c.close();
  const ap = await open("ap", "203.0.113.250", true);
  await ap.p.goto(`${BASE}${L}`);
  await ap.p.getByText("Anda tidak memiliki akses ke tutup kasir.").waitFor();
  await layouts(ap.p, L, "tutup-blocked-role");
  flow.push(["admin pusat has no access to Tutup Kasir", !/Rina Kasir/.test(await main(ap.p))]);
  await ap.c.close();
} catch (e) {
  report.error = String(e).slice(0, 400);
  if (current) await (current as Page).screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => undefined);
} finally {
  await browser.close();
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
}
}
