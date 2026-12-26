// T-107 browser evidence (Ringkasan per peran, UX-60, 19 §2.1, PR-33) at 390/820/1180/1440 and 200 % text. One route, /ringkasan/peran,
// dispatched by acting role: the facility head (Ringkasan Klinis), marketing, the pharmacist (Apotek), purchasing (Pembelian), the auditor
// (Audit), the nurse and the therapist (sent on to Ruang). Each home shows its seeded widgets with the drill-down links to pages that exist; the
// manager (no UX-60 home) gets the permission state. Ruang: the patients grouped by room, the next patient (checked in, PLAN rank 7) and the next booking apart, the own
// commission this month (the therapist has none: Rp0 with its basis, never "belum tersedia"). Keyboard: Tab reaches a home link and Enter
// opens it. Every page: no horizontal overflow, targets ≥ 44 px, named controls, no console error, and the clinical sentinel never appears.
// HYG-AUDIT-30 (wave 18, seed ringkasan-peran-w18 adds Finance "fin"): Laporan Operasional, Stok and Marketing open for the Owner with
// Unduh (the CSV answers 200 text/csv); Finance opens Laporan Stok with Unduh and gets the permission state on Operasional and Marketing;
// Marketing (Laporan Marketing) and the pharmacist (Laporan Stok) open their report without Unduh. Layout of the three at every width.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/ringkasan-peran.spec.ts out-dir
// Seed: tests/ui/seeds/ringkasan-peran.seed.ts — run: pnpm ui:run tests/ui/ringkasan-peran.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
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
  password: string; sentinel: string; people: Record<string, { email: string; staffId: string }>; patients: { treated: string; waiting: string; next: string };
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
  first(): Locator; filter(o: object): Locator; locator(s: string): Locator; getByRole(r: string, o?: object): Locator;
  waitFor(o?: object): Promise<void>; click(): Promise<void>; fill(v: string): Promise<void>; innerText(): Promise<string>; textContent(): Promise<string | null>; count(): Promise<number>;
  getAttribute(n: string): Promise<string | null>;
};
type Page = {
  goto(u: string): Promise<unknown>; waitForURL(u: string | RegExp): Promise<void>; waitForTimeout(ms: number): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void>;
  getByLabel(t: string, o?: { exact?: boolean }): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string | RegExp, o?: { exact?: boolean }): Locator; locator(s: string): Locator;
  evaluate<T>(f: () => T): Promise<T>; url(): string; screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>; content(): Promise<string>;
  addStyleTag(o: { content: string }): Promise<unknown>; keyboard: { press(k: string): Promise<void> }; on(e: "console", f: (m: { type(): string; text(): string }) => void): void;
  on(e: "response", f: (r: { status(): number; url(): string }) => void): void;
};
const TOTP = new Set(["own", "fh", "au", "mgr", "fin"]); // policy TOTP_ROLES among the seeded people (owner, facility head, auditor, manager)
async function signIn(page: Page, who: string) {
  await page.goto(`${BASE}/masuk`);
  await page.getByLabel("Email").fill(seed.people[who].email);
  await page.getByLabel("Kata sandi").fill(seed.password);
  await page.getByRole("button", { name: "Masuk" }).click();
  await page.waitForURL(new RegExp(`^${BASE}/(?!masuk)[^?#]`)); // the landing page, past "/" (its streamed redirect must not overtake the next goto; HYG-AUDIT-70)
  if (!TOTP.has(who)) return;
  await page.goto(`${BASE}/ringkasan/peran`);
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
  await page.goto(`${BASE}${path}`);
  await page.getByRole("heading", { level: 1 }).waitFor(); await loaded(page);
}
// A 404 is the shell navigation prefetching a page not built yet (as the other specs); each one's URL is recorded and none may be a link
// a home renders (checked in the flows below).
const notFound = new Set<string>();
report.notFound = notFound;
const onConsole = (m: { type(): string; text(): string }) =>
  m.type() === "error" && !m.text().includes("caret-color") && !m.text().includes("status of 404") && (report.console as string[]).push(m.text().slice(0, 200));
const onResponse = (r: { status(): number; url(): string }) => { if (r.status() === 404) notFound.add(new URL(r.url()).pathname); };
const leaked = (html: string) => html.includes(seed.sentinel);

const browser = await chromium.launch();
let current: Page | null = null;
try {
  let ip = 40;
  const open = async (who: string) => {
    const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": `203.0.113.${++ip}` } });
    const p = await c.newPage();
    current = p;
    p.on("console", onConsole);
    p.on("response", onResponse);
    await signIn(p, who);
    await p.goto(`${BASE}/ringkasan/peran`);
    await p.getByRole("heading", { level: 1 }).waitFor(); await loaded(p);
    return { c, p };
  };
  const main = (p: Page) => p.locator("main:visible").innerText();
  // HYG-AUDIT-30: a report page as one role — its title, whether Unduh is offered, and the permission state.
  const report30 = async (p: Page, slug: string) => {
    await p.goto(`${BASE}/laporan/${slug}`);
    await p.getByRole("heading", { level: 1 }).waitFor(); await loaded(p);
    const unduh = p.locator('main:visible a[href^="/laporan/unduh/"]').filter({ hasText: "Unduh" });
    const n = await unduh.count();
    return { h1: (await p.getByRole("heading", { level: 1 }).innerText()).trim(), unduh: n, href: n ? await unduh.first().getAttribute("href") : null,
      denied: /Anda tidak memiliki akses/.test(await main(p)) };
  };
  const csv = async (p: Page, href: string | null) => {
    if (!href) return false;
    const r = await (p as unknown as { request: { get(u: string): Promise<{ status(): number; headers(): Record<string, string> }> } }).request.get(`${BASE}${href}`);
    return r.status() === 200 && /text\/csv/.test(r.headers()["content-type"] ?? "");
  };
  const h1 = (p: Page) => p.getByRole("heading", { level: 1 }).innerText();
  // a card's label, one line of what is counted where it has one, then its value
  const fig = (t: string, label: string, value: string) => new RegExp(`${label}\\s*\\n(?:[^\\n\\d]{4,}\\n\\s*)?${value}\\s*(?:\\n|$)`).test(t);
  // UX-7: a figure of waiting work that is zero is a word in the quiet line under the cards, never a card
  const none = (t: string, word: string) => new RegExp(`Tidak ada (?:yang menunggu|bulan ini): [^\\n]*\\b${word}\\b`).test(t);
  const linkTo = (p: Page, href: string) => p.locator(`main:visible a[href="${href}"]`).count();

  // HYG-AUDIT-1 (29b4d2bc) moved the drill-downs to their filtered pages (/persetujuan?jenis=…, /staf?segmen=kredensial,
  // /stok/item?tampil=rendah), dropped the K13/K14 codes from the section titles and labels the void tile "Tagihan dibatalkan".
  // Klinis (facility head)
  const fh = await open("fh");
  const k0 = await main(fh.p);
  flow.push(["facility head: Ringkasan Klinis with complaint 1, incident 1, SATUSEHAT rejected 1, the pending correction by dr. Maya, the nurse's SIPP expiring",
    (await h1(fh.p)) === "Ringkasan Klinis" && fig(k0, "Keluhan klinis terbuka", "1") && fig(k0, "Insiden terbuka", "1") && fig(k0, "SATUSEHAT ditolak", "1") && fig(k0, "Persetujuan menunggu", "1")
      && /dr\. Maya/.test(k0) && /Ners Dita[\s\S]*SIPP · habis/.test(k0)]);
  flow.push(["facility head: each count card is one named link (SATUSEHAT ditolak, Keluhan klinis terbuka)",
    (await fh.p.getByRole("link", { name: "SATUSEHAT ditolak, lihat rincian" }).count()) === 1 && (await fh.p.getByRole("link", { name: "Keluhan klinis terbuka, lihat rincian" }).count()) === 1]);
  flow.push(["facility head: drill-down links to /keluhan, /keluhan/insiden, /satusehat, /persetujuan, /staf; no clinical sentinel",
    (await linkTo(fh.p, "/keluhan")) >= 1 && (await linkTo(fh.p, "/keluhan/insiden")) >= 1 && (await linkTo(fh.p, "/satusehat")) >= 1
      && (await linkTo(fh.p, "/persetujuan?jenis=record_late_correction")) >= 1 && (await linkTo(fh.p, "/staf?segmen=kredensial")) >= 1 && !leaked(await fh.p.content())]);
  // keyboard: Tab from the top of the page reaches a home link; Enter opens its page
  await fh.p.locator("main:visible a[href='/keluhan']").first().waitFor();
  let reached = "";
  for (let i = 0; i < 60 && !reached; i++) {
    await fh.p.keyboard.press("Tab");
    const href = await fh.p.evaluate(() => (document.activeElement as HTMLAnchorElement | null)?.closest("main") ? (document.activeElement as HTMLAnchorElement).getAttribute("href") ?? "" : "");
    if (href === "/keluhan") reached = href;
  }
  await fh.p.keyboard.press("Enter");
  await fh.p.waitForURL(`${BASE}/keluhan`);
  flow.push(["keyboard: Tab reaches the Keluhan link on the home and Enter opens /keluhan", reached === "/keluhan"]);
  await layouts(fh.p, "/ringkasan/peran", "klinis");
  await fh.c.close();

  // Marketing
  const mk = await open("mk");
  const m0 = await main(mk.p);
  flow.push(["marketing: Ringkasan Marketing with lead stages (Baru 1, Dihubungi 4), the survey (1, average 3, low 0), Lihat lead → /lead; no sentinel",
    (await h1(mk.p)) === "Ringkasan Marketing" && /Baru\s*1/.test(m0) && /Dihubungi\s*4/.test(m0) && fig(m0, "Survei bulan ini", "1") && /Rata-rata 3/.test(m0) && /skor ≤ 2: 0/.test(m0)
      && (await linkTo(mk.p, "/lead")) === 1 && !leaked(await mk.p.content())]);
  flow.push(["marketing: empty promo state is written (no fabricated rows)", /Belum ada kode promo terpakai bulan ini/.test(m0)]);
  // r3 (review 3ba1bf52 F5; 19 :40): source (K13) with the stated window, and response (K14). r4 (re-review 3dcdb005 #3): populated with
  // mixed effective SLAs (seed: SET-20 15 → 30 two hours ago) — the SLA count is labelled by the thresholds in effect at entry, never
  // today's 30; the fixed 15-minute count stays. K14's empty state is asserted by the render test in tests/reporting/dashboards.test.ts.
  const src = await mk.p.locator("main:visible #rm-sumber table").innerText();
  flow.push(["marketing: Sumber lead (K13) for the stated window — Instagram 3 lead, Iklan 2 lead",
    /Sumber lead/.test(m0) && /Sumber\s+Lead\s+Booking\s+Datang\s+Bayar/.test(src) && /Semua sumber\s+5\s+0\s+0\s+0/.test(src) && /Instagram\s+3\s+0\s+0\s+0/.test(src) && /Iklan\s+2\s+0\s+0\s+0/.test(src)
      && /lead dibuat pada periode ini/.test(m0)]);
  flow.push(["marketing: Respons lead (K14) — SLA count labelled by the SLA in effect at entry (SLA 15: 0 of 1 · SLA 30: 3 of 4), no '≤ 30 menit' label; ≤ 15 menit 2 of 5",
    /Respons lead/.test(m0) && /Dijawab dalam batas waktu yang berlaku saat lead masuk\s*3\s*Batas 15 menit: 0 dari 1 · Batas 30 menit: 3 dari 4/.test(m0)
      && !/≤ 30 menit/.test(m0) && /Dijawab ≤ 15 menit\s*2\s*dari 5 lead/.test(m0)]);
  await layouts(mk.p, "/ringkasan/peran", "marketing");
  const mkr = await report30(mk.p, "marketing");
  flow.push(["HYG-AUDIT-30: marketing opens Laporan Marketing without Unduh", mkr.h1 === "Laporan Marketing" && !mkr.denied && mkr.unduh === 0]);
  await mk.c.close();

  // Apotek (pharmacist)
  const ph = await open("ph");
  const a0 = await main(ph.p);
  flow.push(["pharmacist: Ringkasan Apotek with Siapkan 1, Hampir kedaluwarsa 1, Karantina 1, Penerimaan hari ini 1; links to /apotek/siapkan and /pembelian/penerimaan",
    (await h1(ph.p)) === "Ringkasan Apotek" && fig(a0, "Siapkan", "1") && fig(a0, "Hampir kedaluwarsa", "1") && fig(a0, "Karantina", "1") && fig(a0, "Penerimaan hari ini", "1")
      && none(a0, "pengembalian bahan") && (await linkTo(ph.p, "/apotek/siapkan")) === 1 && (await linkTo(ph.p, "/apotek/pengembalian")) === 1 && (await linkTo(ph.p, "/pembelian/penerimaan")) === 1 && !leaked(await ph.p.content())]);
  await layouts(ph.p, "/ringkasan/peran", "apotek");
  const phr = await report30(ph.p, "stok");
  flow.push(["HYG-AUDIT-30: pharmacist opens Laporan Stok without Unduh", phr.h1 === "Laporan Stok" && !phr.denied && phr.unduh === 0]);
  await ph.c.close();

  // Pembelian (purchasing)
  const pu = await open("pu");
  const p0 = await main(pu.p);
  flow.push(["purchasing: Ringkasan Pembelian with Di bawah minimum 1, PO terbuka 1, Utang jatuh tempo Rp1.250.000 (1 faktur); links to /stok, /pembelian/po, /pembelian/utang",
    (await h1(pu.p)) === "Ringkasan Pembelian" && fig(p0, "Di bawah minimum", "1 item") && fig(p0, "PO terbuka", "1") && /Rp1\.250\.000/.test(p0) && /1 faktur/.test(p0)
      && (await linkTo(pu.p, "/stok/item?tampil=rendah")) >= 1 && (await linkTo(pu.p, "/pembelian/utang")) >= 1 && !leaked(await pu.p.content())]);
  await layouts(pu.p, "/ringkasan/peran", "pembelian");
  await pu.c.close();

  // Audit (auditor)
  const au = await open("au");
  const d0 = await main(au.p);
  flow.push(["auditor: Ringkasan Audit with Diskon manual Rp15.000 (1 baris), Void 1, Hapus buku Rp0; no sentinel",
    (await h1(au.p)) === "Ringkasan Audit" && fig(d0, "Diskon manual", "Rp15\\.000") && /1 baris tagihan/.test(d0) && fig(d0, "Tagihan dibatalkan", "1\\s*Bulan ini") && none(d0, "hapus buku")
      && !leaked(await au.p.content())]);
  await layouts(au.p, "/ringkasan/peran", "audit");
  await au.c.close();

  // Nurse: the old address opens Ruang, with the own figures on top (AU-clinical-17)
  const nur = await open("nur");
  await nur.p.waitForURL(/\/ruang$/);
  const r0 = await main(nur.p);
  flow.push(["nurse: /ringkasan/peran opens Ruang Tindakan; Ruang Tindakan 1 groups both visits (Siti Rahma, Dewi Lestari), each linking to /ruang/<visit>",
    (await h1(nur.p)) === "Ruang Tindakan" && r0.includes(seed.patients.treated) && r0.includes(seed.patients.waiting)
      && (await nur.p.getByRole("list", { name: "Pasien di Ruang Tindakan 1" }).locator(":scope > li").count()) === 2]);
  const nextUp = await nur.p.getByRole("region", { name: "Pasien berikutnya" }).innerText();
  flow.push(["nurse: the next patient is the one who checked in and waits (Dewi Lestari), never the booking; the booking (Ani Wijaya) is a separate figure that opens the Jadwal day",
    nextUp.includes(seed.patients.waiting) && !nextUp.includes(seed.patients.next) && (await nur.p.getByRole("region", { name: "Janji berikutnya" }).innerText()).includes(seed.patients.next)
      && (await nur.p.getByRole("region", { name: "Janji berikutnya" }).locator("a[href^='/jadwal?cabang=']").count()) === 1]);
  flow.push(["nurse: own commission this month Rp75.000 (the performer rule on the counted treatment) with its basis, never 'belum tersedia'",
    /Komisi saya bulan ini[\s\S]*Rp75\.000/.test(r0) && !/[Bb]elum tersedia/.test(r0) && !leaked(await nur.p.content())]);
  await layouts(nur.p, "/ruang", "ruang-perawat");
  await nur.c.close();

  // Therapist: zero is a real answer, not unavailable
  const thr = await open("thr");
  await thr.p.waitForURL(/\/ruang$/);
  const t0 = await main(thr.p);
  flow.push(["therapist: Ruang Tindakan with own commission Rp0 (an answer of zero, not 'belum tersedia')",
    (await h1(thr.p)) === "Ruang Tindakan" && /Komisi saya bulan ini[\s\S]*Rp0/.test(t0) && !/[Bb]elum tersedia/.test(t0) && !leaked(await thr.p.content())]);
  await thr.c.close();

  // Manager: no UX-60 home → the permission state (NAV-1)
  const mgr = await open("mgr");
  const g0 = await main(mgr.p);
  flow.push(["manager: no UX-60 home → title, 'Anda tidak memiliki akses ke ringkasan ini.' and only the way to their own Ringkasan Cabang", /Anda tidak memiliki akses ke ringkasan ini/.test(g0) && (await mgr.p.locator("main:visible a").count()) === 1 && (await linkTo(mgr.p, "/ringkasan/cabang")) === 1]);
  await layouts(mgr.p, "/ringkasan/peran", "tanpa-akses");
  await mgr.c.close();
  // HYG-AUDIT-30: the Owner's three reports (Unduh + CSV), Finance on Laporan Stok (Unduh + CSV) and refused the other two.
  const own = await open("own");
  for (const [slug, title] of [["operasional", "Laporan Operasional"], ["stok", "Laporan Stok"], ["marketing", "Laporan Marketing"]] as const) {
    const r = await report30(own.p, slug);
    flow.push([`HYG-AUDIT-30: owner opens ${title} with Unduh (CSV 200)`, r.h1 === title && !r.denied && r.unduh === 1 && (await csv(own.p, r.href))]);
    await layouts(own.p, `/laporan/${slug}`, `laporan-${slug}`);
  }
  // UX4D-09: Laporan Penjualan at 820 px with the rail — tables that fit, one sorted column, the KPI's own total, a head that stays.
  await layouts(own.p, "/laporan/penjualan", "laporan-penjualan");
  await own.p.setViewportSize({ width: 820, height: 300 });
  await own.p.waitForTimeout(400); // the menu is the icon rail by itself below 1024 px
  const tables = await own.p.evaluate(() => {
    const all = [...document.querySelectorAll("main table")].filter((t) => t.getBoundingClientRect().width > 0);
    const kpi = document.querySelector('main [data-kpi="K1"]')!.textContent!;
    const branch = all.find((t) => t.querySelector("caption")!.textContent === "Per cabang")!;
    const method = all.find((t) => t.querySelector("caption")!.textContent === "Uang masuk per metode")!;
    const fits = all.every((t) => t.scrollWidth <= t.parentElement!.clientWidth && t.getBoundingClientRect().right <= innerWidth);
    const total = [branch.querySelectorAll("tfoot td")[1], method.querySelector("tfoot td")!].map((c) => c.textContent!.trim());
    scrollBy({ top: branch.getBoundingClientRect().top - 44, behavior: "instant" });
    const nav = document.querySelector('nav[aria-label="Menu utama"]')!.getBoundingClientRect().width;
    return { nav, count: all.length, fits, total, kpi, sorted: all.map((t) => t.querySelectorAll("[aria-sort]").length), tableTop: Math.round(branch.getBoundingClientRect().top) };
  });
  await own.p.waitForTimeout(150);
  const headTop = await own.p.evaluate(() => Math.round(document.querySelector("main table th")!.getBoundingClientRect().top));
  report.penjualan = { ...tables, headTop };
  flow.push(["UX4D-09: Laporan Penjualan at 820 px with the rail shows two tables without sideways scroll", tables.nav > 0 && tables.nav < 100 && tables.count === 2 && tables.fits]);
  flow.push(["UX4D-09: Total equals the K1 tile in both tables", tables.total.every((v: string) => /^Rp500\.000$/.test(v) && tables.kpi.includes(v))]);
  flow.push(["UX4D-09: the head stays under the top bar (y 56) after scrolling", tables.tableTop <= 50 && headTop === 56]);
  await own.p.screenshot({ path: `${OUT}/laporan-penjualan-rail-sticky-820.png` });
  const methodRows = () => own.p.evaluate(() => {
    const t = [...document.querySelectorAll("main table")].find((x) => x.querySelector("caption")!.textContent === "Uang masuk per metode")!;
    return { rows: [...t.querySelectorAll("tbody th")].map((x) => x.textContent!.trim()).join(), sort: [...t.querySelectorAll("[aria-sort]")].map((x) => x.getAttribute("aria-sort")).join(),
      all: document.querySelectorAll("main [aria-sort]").length };
  });
  const nilai = own.p.locator("main:visible table", { hasText: "Metode" }).getByRole("link", { name: "Nilai" });
  await nilai.click();
  await own.p.waitForURL(/urut=rincian2\.nilai\.turun/);
  await own.p.locator('main:visible [aria-sort="descending"]').waitFor();
  const down = await methodRows();
  await nilai.click();
  await own.p.locator('main:visible [aria-sort="ascending"]').waitFor();
  const up = await methodRows();
  flow.push(["UX4D-09: Nilai sorts highest first, then lowest; exactly one aria-sort", down.rows === "Tunai,QRIS,Transfer Bank,EDC" && down.sort === "descending" && down.all === 1
    && up.rows === "EDC,Transfer Bank,QRIS,Tunai" && up.sort === "ascending" && up.all === 1]);
  // On a phone the table is a list: the same sort links stand above it, the current one marked.
  await own.p.setViewportSize({ width: 390, height: 844 });
  await own.p.goto(`${BASE}/laporan/penjualan`);
  const sorts = own.p.getByRole("group", { name: "Urutkan Uang masuk per metode" });
  const listed = () => own.p.evaluate(() => [...document.querySelectorAll('main ul[aria-label="Uang masuk per metode"] > li > p:first-child')].map((x) => x.textContent!.trim()).join());
  await sorts.getByRole("link", { name: "Nilai" }).click();
  await own.p.waitForURL(/urut=rincian2\.nilai\.turun/);
  await sorts.getByRole("link", { name: "Nilai menurun" }).waitFor();
  const phoneDown = await listed();
  await measure(own.p, "laporan-penjualan-urut-390", "laporan-penjualan-urut-390");
  await sorts.getByRole("link", { name: "Nilai menurun" }).click();
  await sorts.getByRole("link", { name: "Nilai menaik" }).waitFor();
  const phoneUp = await listed();
  report.phoneSort = { phoneDown, phoneUp };
  flow.push(["UX4D-09: at 390 px the list sorts both ways from its own links", phoneDown.startsWith("Tunai,QRIS,Transfer Bank,EDC") && phoneUp.startsWith("EDC,Transfer Bank,QRIS,Tunai")]);
  await own.c.close();
  const fin = await open("fin");
  const fs = await report30(fin.p, "stok");
  flow.push(["HYG-AUDIT-30: finance opens Laporan Stok with Unduh (CSV 200)", fs.h1 === "Laporan Stok" && !fs.denied && fs.unduh === 1 && (await csv(fin.p, fs.href))]);
  await fin.p.screenshot({ path: `${OUT}/laporan-stok-finance-1440.png`, fullPage: true });
  for (const slug of ["operasional", "marketing"]) {
    const r = await report30(fin.p, slug);
    flow.push([`HYG-AUDIT-30: finance gets the permission state on Laporan ${slug} (no Unduh)`, r.denied && r.unduh === 0]);
  }
  await fin.c.close();
  // every link a home renders resolves (no 404 among them)
  const homeLinks = ["/keluhan", "/keluhan/insiden", "/satusehat", "/persetujuan", "/staf", "/lead", "/apotek/siapkan", "/apotek/serahkan", "/apotek/pengembalian", "/stok", "/pembelian/po", "/pembelian/utang"];
  flow.push(["no home link is a 404 (the 404s are shell prefetches only)", homeLinks.every((l) => !notFound.has(l)) && ![...notFound].some((u) => u.startsWith("/ruang/") || u.startsWith("/jadwal") || u === "/ringkasan/peran")]);
} catch (e) {
  report.error = String(e).slice(0, 400);
  if (current) await (current as Page).screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => undefined);
} finally {
  await browser.close();
  report.notFound = [...notFound].sort();
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
}
}
