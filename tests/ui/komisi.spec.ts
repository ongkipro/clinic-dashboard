// T-087 browser evidence (Komisi, UX-16, PR-23) at 390/820/1180/1440 and 200 % text: finance sees the month batches by state (a paid
// batch of four recipients, Rp210.000; a batch waiting for the owner) and the per-recipient lines with contribution types; the CSV export
// carries staff and amounts only; the owner approves the batch in Persetujuan (finance cannot) and finance marks it paid; the owner puts a
// draft rule version in force; finance prepares a rule (validation first) and runs the simulator (read-only); the manager reads the rules
// without forms and has no Rekap; a BC sees only their own commission in Komisi Saya (no patient names); the auditor reads without forms;
// admin pusat has no access. No console error. HYG-AUDIT-96: the rule form refused with an identical answer twice more stays mounted with
// its key and inserts its alert again for each answer (a MutationObserver count and the node), never for typing or another re-render;
// its layout with the refusal showing at 390/820/1180/1440 and 200 % text. The form reset after such a refusal keeps a non-default
// type: the performer's amount (P01: the type decides the form of the value) with a zero amount refused, then saved as a fixed amount (Rp75.000), not a percent.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/komisi.spec.ts out-dir
// Seed: tests/ui/seeds/komisi.seed.ts — run: pnpm ui:run tests/ui/komisi.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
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
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as {
  password: string; people: Record<string, { email: string; staffId: string }>; batches: { paid: string; waiting: string; taxed: string };
  approvals: { waiting: string }; debt: string; periods: { paid: string; waiting: string };
};
mkdirSync(OUT, { recursive: true });
const report: Record<string, unknown> = { layout: {}, flow: [], console: [] };
const flow = report.flow as [string, unknown][];
const monthName = (k: string) => new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${k}-01T00:00:00Z`));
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
  waitFor(o?: object): Promise<void>; click(): Promise<void>; fill(v: string): Promise<void>; innerText(): Promise<string>; textContent(): Promise<string | null>; count(): Promise<number>;
  selectOption(v: string | object): Promise<unknown>; getByText(t: string | RegExp, o?: { exact?: boolean }): Locator;
  isChecked(): Promise<boolean>; inputValue(): Promise<string>; setInputFiles(f: { name: string; mimeType: string; buffer: Buffer }): Promise<void>;
};
type Page = {
  goto(u: string): Promise<unknown>; waitForURL(u: string | RegExp): Promise<void>; waitForTimeout(ms: number): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void>;
  getByLabel(t: string, o?: { exact?: boolean }): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string | RegExp, o?: { exact?: boolean }): Locator; locator(s: string): Locator;
  evaluate<T>(f: () => T): Promise<T>; evaluate<T, A>(f: (a: A) => T, a: A): Promise<T>; url(): string; screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>;
  addStyleTag(o: { content: string }): Promise<unknown>; reload(): Promise<unknown>; on(e: "console", f: (m: { type(): string; text(): string }) => void): void;
  waitForFunction<A>(f: (a: A) => unknown, a: A, o?: { timeout?: number }): Promise<unknown>;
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
    const box = (e: Element) => (["checkbox", "radio"].includes((e as HTMLInputElement).type) && (e.closest("label") ?? e.closest("li")) ? (e.closest("label") ?? e.closest("li"))! : e);
    return {
      overflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth),
      smallest: ctl.map((e) => [Math.round(box(e).getBoundingClientRect().height), `${box(e).tagName}.${(box(e).getAttribute("type") ?? "")}:${(box(e).textContent ?? "").trim().slice(0, 30)}`] as const)
        .filter(([hgt]) => hgt < 44).slice(0, 4).map(([hgt, d]) => `${hgt}:${d}`),
      squeezed: [...document.querySelectorAll("main dd, main p, main span")].filter((e) => {
        const r = e.getBoundingClientRect();
        const cs = getComputedStyle(e);
        const em = parseFloat(cs.fontSize);
        const lh = parseFloat(cs.lineHeight) || em * 1.2;
        return !e.classList.contains("sr-only") && cs.display !== "inline" && r.width > 0 && r.width < 4 * em && r.height > 3 * lh && (e.textContent ?? "").trim().length > 4;
      }).map((e) => `${e.tagName}.${(e.className || "").toString().slice(0, 30)}:${(e.textContent || "").trim().slice(0, 30)}`),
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
  const ctxOf = (ip: string) => browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": ip }, acceptDownloads: true });
  const main = (p: Page) => p.locator("main:visible").innerText();
  const open = async (who: string, ip: string, totpRole = false) => {
    const c = await ctxOf(ip);
    const p = await c.newPage();
    current = p;
    p.on("console", onConsole);
    await signIn(p, seed.people[who].email, totpRole);
    return { c, p };
  };
  const B = (id: string) => `/komisi/batch/${id}`;
  const paidName = monthName(seed.periods.paid);
  const waitName = monthName(seed.periods.waiting);

  // Finance: Rekap by state; the paid batch's recipients; the export; the waiting batch.
  const fin = await open("fin", "203.0.113.241", true);
  await fin.p.goto(`${BASE}/komisi`);
  // 1440 px: the table; below 672 px of its own width the same rows are a list (the layouts pass).
  const batchRow = (month: string) => fin.p.getByRole("table", { name: "Batch komisi" }).getByRole("row").filter({ hasText: month }).innerText();
  await fin.p.getByRole("table", { name: "Batch komisi" }).waitFor();
  const [r0paid, r0wait] = [await batchRow(paidName), await batchRow(waitName)];
  flow.push(["finance sees the month batches by state: the paid one (Rp210.000) and the one waiting for the owner",
    /Dibayar/.test(r0paid) && /\s4\s+Rp210\.000/.test(r0paid) && /Menunggu persetujuan/.test(r0wait) && /\s4\s+Rp210\.000/.test(r0wait)]);
  await layouts(fin.p, "/komisi", "rekap");
  await fin.p.goto(`${BASE}/komisi?status=draft`);
  await fin.p.getByText("Tidak ada batch dengan status ini.").waitFor();
  flow.push(["the state filter: no draft batch → filtered-empty with Hapus Filter", (await fin.p.getByRole("link", { name: "Hapus Filter" }).count()) === 1]);
  await fin.p.goto(`${BASE}${B(seed.batches.paid)}`);
  await fin.p.getByRole("heading", { name: "Penerima" }).waitFor();
  const d0 = await main(fin.p);
  flow.push(["the paid batch: per-recipient lines with the contribution type (Ayu 100.000 closing, Rani 40.000 pendamping, Rina 20.000, dr. Sekar 50.000)",
    /Ayu BC\s+Lihat rincian\s+BC Closing\s+Rp100\.000/.test(d0) && /Rani BC\s+Lihat rincian\s+BC Pembimbing\s+Rp40\.000/.test(d0) && /Rina Kasir\s+Lihat rincian\s+Pasien baru\s+Rp20\.000/.test(d0)
      && /dr\. Sekar\s+Lihat rincian\s+Pelaksana\s+Rp50\.000/.test(d0) && /Total\s+Rp210\.000/.test(d0) && /Dibayar .* Transfer/.test(d0) && !/Pasien Sintetis/.test(d0)]);
  await layouts(fin.p, B(seed.batches.paid), "batch-paid");
  const csv = await fin.p.evaluate(async (u: string) => { const r = await fetch(u); return `${r.status}|${r.headers.get("content-type")}|${await r.text()}`; }, `${B(seed.batches.paid)}/ekspor`);
  flow.push(["Ekspor per penerima: a CSV of staff and amounts only (no patient data)",
    csv.startsWith("200|text/csv") && csv.includes("Periode,Penerima,Status Kerja,Kotor,Penurunan,Utang Masuk,Potongan Utang,Potongan Pertama Dibayar,Sebelum Pajak,Utang Dibawa") && /\d{4}-\d{2},Ayu BC,Belum dicatat,100000,0,0,0,,100000,0/.test(csv) && !/Pasien/.test(csv)]);
  await fin.p.goto(`${BASE}${B(seed.batches.waiting)}`);
  await fin.p.getByRole("heading", { name: /^Penerima/ }).waitFor(); await loaded(fin.p);
  flow.push(["the waiting batch for finance: Menunggu persetujuan Owner, no Tandai Dibayar", /Menunggu persetujuan Owner/.test(await main(fin.p))
    && (await fin.p.getByRole("form", { name: "Tandai dibayar" }).count()) === 0]);
  await layouts(fin.p, B(seed.batches.waiting), "batch-waiting");
  // finance cannot approve its own submission in Persetujuan
  await fin.p.goto(`${BASE}/persetujuan/${seed.approvals.waiting}`);
  await fin.p.locator("main:visible").getByText("Anda tidak memiliki akses ke persetujuan.").filter({ visible: true }).first().waitFor();
  flow.push(["finance (the requester) cannot approve the batch in Persetujuan", (await fin.p.getByRole("button", { name: "Setujui" }).count()) === 0]);

  // Owner: approves the batch; puts the draft version in force.
  const own = await open("own", "203.0.113.242", true);
  await own.p.goto(`${BASE}/persetujuan/${seed.approvals.waiting}`);
  await own.p.getByRole("heading", { level: 1 }).waitFor(); await loaded(own.p);
  flow.push(["the request shows the owner the pay date that is approved with the batch (0285)", /Tanggal bayar/.test(await main(own.p))]);
  await own.p.getByRole("button", { name: "Setujui" }).first().click();
  await own.p.waitForTimeout(1500);
  await own.p.goto(`${BASE}${B(seed.batches.waiting)}`);
  await own.p.getByRole("heading", { level: 1 }).waitFor(); await loaded(own.p);
  flow.push(["the owner approves in Persetujuan: the batch is Disetujui", /Disetujui/.test(await main(own.p))]);
  await own.p.goto(`${BASE}/komisi/aturan`);
  await own.p.getByRole("list", { name: "Aturan komisi" }).waitFor();
  const a0 = await main(own.p);
  await layouts(own.p, "/komisi/aturan", "aturan");
  await own.p.getByRole("form", { name: "Putuskan draf Closing BC standar 6%" }).getByRole("button", { name: "Berlakukan" }).click();
  await own.p.getByText("Nilai diberlakukan.", { exact: false }).first().waitFor();
  const a1 = await main(own.p);
  // version 2 starts next month: today version 1 (5 %) is still in force; version 2 is scheduled
  flow.push(["the owner sees 1 draft waiting and puts it in force from next month: 5 % in force until then, 6 % Terjadwal", /1 draf menunggu Anda berlakukan/.test(a0)
    && /Closing BC standar[\s\S]*BC Closing[\s\S]*5%/.test(a1) && /6% · mulai [\s\S]*Terjadwal/.test(a1) && /Mulai [^\n]+\s+Disiapkan [^\n]+ · berlaku sampai [^\n]+\s+Berlaku\n/.test(a1)]);

  // Finance: marks the batch paid; prepares a rule (validation first); the simulator.
  await fin.p.goto(`${BASE}${B(seed.batches.waiting)}`);
  await fin.p.getByRole("form", { name: "Tandai dibayar" }).getByRole("button", { name: "Tandai Dibayar Rp210.000" }).click();
  await fin.p.getByRole("form", { name: "Tandai dibayar" }).getByRole("button", { name: "Ya, Tandai Dibayar Rp210.000" }).click(); // HYG-AUDIT-39
  await fin.p.getByText("Batch ditandai dibayar.").first().waitFor();
  flow.push(["finance marks the approved batch paid (Rp210.000): Dibayar", /Dibayar .* Transfer/.test(await main(fin.p))]);
  // 0278 & 0669: the breakdown of a person of the paid batch, then their slip via "Lihat Slip"; the sheet of paper at every width
  await fin.p.getByRole("link", { name: /Lihat rincian/ }).first().click();
  await fin.p.getByRole("heading", { level: 1, name: /^Rincian Komisi/ }).waitFor(); await loaded(fin.p);
  await fin.p.getByRole("link", { name: "Lihat Slip" }).click();
  await fin.p.getByRole("heading", { level: 1, name: /^Slip Komisi/ }).waitFor(); await loaded(fin.p);
  flow.push(["the slip names the recipient, what was paid and that it is before tax", /Dibayarkan/.test(await main(fin.p)) && /sebelum pajak penghasilan/.test(await main(fin.p))]);
  await layouts(fin.p, new URL(fin.p.url()).pathname, "slip");
  // 0269: Piutang Staf. Finance reads it; the owner waives the whole rest, after a first press that names what is missing.
  const debtPath = `/komisi/piutang/${seed.debt}`;
  await fin.p.goto(`${BASE}${debtPath}`);
  await fin.p.getByRole("heading", { level: 1 }).waitFor(); await loaded(fin.p);
  flow.push(["Piutang Staf for finance: Rp600.000, no form", /Rp600\.000/.test(await main(fin.p)) && (await fin.p.getByRole("button", { name: "Catat Keputusan" }).count()) === 0]);
  await layouts(own.p, debtPath, "piutang-staf");
  const df = own.p.getByRole("form", { name: "Keputusan piutang Rani BC" });
  await df.getByLabel("Dihapuskan (Rp)").fill("600.000");
  await df.getByRole("button", { name: "Catat Keputusan" }).click();
  await df.getByRole("button", { name: "Ya, Catat Keputusan" }).click();
  await df.getByRole("alert").filter({ hasText: "Tulis alasan" }).first().waitFor();
  await df.getByLabel("Alasan").fill("Kesepakatan saat keluar");
  await df.getByRole("button", { name: "Catat Keputusan" }).click();
  await df.getByRole("button", { name: "Ya, Catat Keputusan" }).click();
  await own.p.getByText("Kesepakatan saat keluar").first().waitFor();
  flow.push(["the owner waives the rest: the decision is listed and the form is gone", (await df.count()) === 0 && /Dihapuskan/.test(await main(own.p))]);
  // 0278: Status Kerja on the staff record: a first press without a choice is refused, the record is listed afterwards.
  await own.p.goto(`${BASE}/staf/${seed.people.bc.staffId}`);
  const kf = own.p.getByRole("form", { name: "Status kerja" });
  await kf.getByRole("button", { name: "Simpan Status" }).click();
  await kf.getByRole("alert").filter({ hasText: "Pilih status kerja." }).first().waitFor();
  await pickOption(kf.getByLabel("Status kerja"), { label: "Pegawai tetap" });
  await kf.getByRole("button", { name: "Simpan Status" }).click();
  await own.p.getByText(/^Pegawai tetap sejak /).first().waitFor();
  flow.push(["the owner records a working status from a date and sees it listed", /Pegawai tetap sejak/.test(await main(own.p))]);
  await layouts(own.p, `/staf/${seed.people.bc.staffId}`, "status-kerja");
  // Rule 99: finance files the accountant's answer, the owner approves it; from then on the payment asks the tax of each person.
  await fin.p.goto(`${BASE}${B(seed.batches.taxed)}`);
  await fin.p.getByRole("form", { name: "Tandai dibayar" }).waitFor();
  await fin.p.goto(`${BASE}/kepatuhan/commission_tax_advice`);
  await fin.p.getByRole("button", { name: "Unggah Bukti" }).click();
  await fin.p.getByLabel("Bukti (PDF").setInputFiles({ name: "jawaban-akuntan.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\nsintetis\n%%EOF\n") });
  await fin.p.getByLabel("Disusun oleh").fill("Akuntan Sintetis");
  await fin.p.getByLabel("Tanggal dokumen").fill("2026-10-01");
  await fin.p.getByRole("button", { name: "Unggah", exact: true }).click();
  await fin.p.getByText(/Berkas 1: jawaban-akuntan/).first().waitFor();
  await own.p.goto(`${BASE}/kepatuhan/commission_tax_advice`);
  await own.p.getByRole("button", { name: "Tandai Disetujui" }).click();
  await own.p.getByText(/Disetujui · berkas 1/).first().waitFor();
  await fin.p.goto(`${BASE}${B(seed.batches.taxed)}`);
  await fin.p.getByRole("link", { name: "Catat Pembayaran dan Pajak" }).click();
  await fin.p.waitForURL(/\/bayar$/);
  await layouts(fin.p, `${B(seed.batches.taxed)}/bayar`, "bayar-pajak");
  const tf = fin.p.getByRole("form", { name: "Catat pembayaran dan pajak" });
  const sekar = tf.getByLabel("Pajak dr. Sekar (Rp)");
  await sekar.fill("1.300.000");
  await tf.getByRole("button", { name: "Tandai Dibayar" }).click();
  await tf.getByRole("button", { name: "Ya, Tandai Dibayar" }).click();
  await tf.getByRole("alert").filter({ hasText: "Pajak melebihi uang yang dibayarkan ke orang itu" }).first().waitFor();
  const kept = await sekar.inputValue();
  await sekar.fill("30.000");
  await fin.p.waitForTimeout(600); // one place pressed twice within 450 ms is one press (components/ui/layer-press.ts)
  await fin.p.locator("[data-rest]").first().waitFor({ state: "detached" });
  await tf.getByRole("button", { name: "Tandai Dibayar" }).click();
  await tf.getByRole("button", { name: "Ya, Tandai Dibayar" }).click();
  await fin.p.getByText("Batch ditandai dibayar.").first().waitFor();
  const t0 = await main(fin.p);
  flow.push(["tax above the commission is refused and stays typed; with Rp30.000 the batch shows before tax, tax and received", kept === "1.300.000" && /Rp1\.200\.000/.test(t0) && /Rp30\.000/.test(t0) && /Rp1\.170\.000/.test(t0)]);
  await own.c.close();
  await layouts(fin.p, "/komisi/aturan/baru", "aturan-baru");
  await layouts(fin.p, "/komisi/aturan/simulasi", "aturan-simulasi");
  await fin.p.goto(`${BASE}/komisi/aturan`);
  await fin.p.getByRole("link", { name: "Siapkan Aturan" }).click();
  const cf = fin.p.getByRole("form", { name: "Siapkan aturan komisi" });
  await cf.getByLabel("Nama aturan").fill("Closing khusus Ayu");
  await pickOption(cf.getByLabel("Khusus staf (opsional)"), { label: "Ayu BC" });
  await cf.getByLabel("Persen", { exact: true }).fill("0,001");
  await cf.getByRole("button", { name: "Simpan Draf" }).click();
  await fin.p.getByRole("alert").filter({ hasText: "Isi persen 0,01–100" }).first().waitFor();
  // HYG-AUDIT-96: a refusal before the database call keeps n, so the refused form is not remounted (same form, same key). A screen
  // reader announces an inserted role="alert", not an unchanged one: an identical refusal pressed again must insert its alert again,
  // and typing, a re-render or a viewport change with the same answer must not. A MutationObserver on the form counts the insertions.
  const ruleForm = 'form[aria-label="Siapkan aturan komisi"]';
  await fin.p.evaluate((sel: string) => {
    const f = document.querySelector(sel)!;
    const probe = { form: f, key: (f.querySelector('input[name="key"]') as HTMLInputElement).value, alert: f.querySelector('[role="alert"]'), inserted: 0 };
    (window as unknown as { hyg96: typeof probe }).hyg96 = probe;
    new MutationObserver((ms) => {
      for (const m of ms) for (const n of m.addedNodes) if (n instanceof Element && (n.matches('[role="alert"]') || n.querySelector('[role="alert"]'))) probe.inserted++;
    }).observe(f, { childList: true, subtree: true });
  }, ruleForm);
  // the insertions so far, and whether the alert, the form and its key are the ones seen at the last look (the alert seen is updated)
  const look = () => fin.p.evaluate((sel: string) => {
    const probe = (window as unknown as { hyg96: { form: Element; key: string; alert: Element | null; inserted: number } }).hyg96;
    const f = document.querySelector(sel);
    const a = f?.querySelector('[role="alert"]') ?? null;
    const sameNode = a !== null && a === probe.alert;
    probe.alert = a;
    return { inserted: probe.inserted, sameNode, sameForm: f === probe.form, sameKey: (f?.querySelector('input[name="key"]') as HTMLInputElement | null)?.value === probe.key,
      text: a?.textContent ?? "" };
  }, ruleForm);
  const pressSame = async () => {
    const before = (await look()).inserted;
    await fin.p.locator(ruleForm).getByRole("button", { name: "Simpan Draf" }).click();
    const grew = await fin.p.waitForFunction((b: number) => (window as unknown as { hyg96: { inserted: number } }).hyg96.inserted > b, before, { timeout: 15_000 })
      .then(() => true, () => false);
    await fin.p.waitForTimeout(400); // a second insertion for the same answer (none expected) would land here
    const after = await look();
    return { insertedOnce: grew && after.inserted === before + 1, newNode: !after.sameNode, sameForm: after.sameForm, sameKey: after.sameKey,
      sameRefusal: /^Isi persen 0,01–100/.test(after.text) };
  };
  flow.push(["HYG-AUDIT-96: the identical refusal pressed a second time inserts its alert again (a new node) in the same form with the same key",
    await pressSame()]);
  flow.push(["HYG-AUDIT-96: and a third time", await pressSame()]);
  const quiet = async (act: () => Promise<void>) => {
    const before = (await look()).inserted;
    await act();
    await fin.p.waitForTimeout(400);
    const after = await look();
    return after.inserted === before && after.sameNode;
  };
  const typing = await quiet(async () => {
    await fin.p.locator(ruleForm).getByLabel("Nama aturan").fill("Closing khusus Ayu (uji)");
    await fin.p.locator(ruleForm).getByLabel("Nama aturan").fill("Closing khusus Ayu");
  });
  // the item picker is state of the form's own component: picking re-renders it (and the alert's parent) with the same answer
  const rerender = await quiet(async () => {
    await pickOption(fin.p.locator(ruleForm).getByLabel("Khusus item (opsional)"), { index: 1 });
    await pickOption(fin.p.locator(ruleForm).getByLabel("Khusus item (opsional)"), { label: "Semua item" });
  });
  // The refused form at every width and at 200 % text, in place (navigating would drop the answer). The switch is an attribute, not a
  // class: Tailwind reads class-like words in this file as utilities (a zoom utility would ship).
  const viewports = await quiet(async () => {
    await fin.p.addStyleTag({ content: "html[data-text200] { font-size: 200% !important; }" });
    for (const w of [390, 820, 1180, 1440]) {
      for (const zoom of [1, 2]) {
        await fin.p.setViewportSize({ width: w, height: 900 });
        await fin.p.evaluate(zoom === 2 ? () => document.documentElement.setAttribute("data-text200", "") : () => document.documentElement.removeAttribute("data-text200"));
        await fin.p.waitForTimeout(150);
        const shoot = (zoom === 1 && (w === 390 || w === 1440)) || (zoom === 2 && w === 390);
        await measure(fin.p, `rule-refused-${w}${zoom === 2 ? "@200%" : ""}`, shoot ? `rule-refused-${w}${zoom === 2 ? "-200" : ""}` : undefined);
      }
    }
    await fin.p.evaluate(() => document.documentElement.removeAttribute("data-text200"));
    await fin.p.setViewportSize({ width: 1440, height: 900 });
  });
  flow.push(["HYG-AUDIT-96: typing, a re-render of the form and the layout pass keep the alert node (nothing announced again)", { typing, rerender, viewports }]);
  const cf2 = fin.p.getByRole("form", { name: "Siapkan aturan komisi" });
  await cf2.getByLabel("Persen", { exact: true }).fill("7,5");
  await cf2.getByRole("button", { name: "Simpan Draf" }).click();
  await fin.p.getByRole("status").filter({ hasText: "Draf aturan disimpan" }).first().waitFor();
  await fin.p.reload();
  await fin.p.getByRole("list", { name: "Aturan komisi" }).waitFor();
  const a2 = await main(fin.p);
  flow.push(["finance prepares a rule (a bad percent refused first): Closing khusus Ayu 7,5 % as a draft waiting for the owner",
    /Closing khusus Ayu[\s\S]*BC Closing/.test(a2) && /Khusus Ayu BC/.test(a2) && /7,5% · mulai [\s\S]*Draf/.test(a2) && /Menunggu Owner memberlakukan/.test(a2)]);
  // HYG-AUDIT-96 (form reset): the performer's amount with a zero amount, refused before the database, so the form keeps n (not
  // remounted) and React resets it in place: the chosen type must survive, or the resend saves a percent rule (the mount-time one).
  await fin.p.getByRole("link", { name: "Siapkan Aturan" }).click();
  const nf = fin.p.getByRole("form", { name: "Siapkan aturan komisi" });
  await nf.getByLabel("Nama aturan").fill("Pelaksana nominal uji");
  await pickOption(nf.getByLabel("Jenis kontribusi"), { label: "Pelaksana" }); // P01: the type decides percent or amount
  await nf.getByLabel("Prioritas (opsional)").fill("10"); // one rule per scope and priority: "Pelaksana tindakan" has this scope at 0
  await nf.getByLabel("Nominal (Rp)").fill("0");
  await nf.getByRole("button", { name: "Simpan Draf" }).click();
  await nf.getByRole("alert").filter({ hasText: "Isi nominal rupiah." }).waitFor();
  const fixedKept = await nf.getByLabel("Nominal (Rp)").isVisible() && (await nf.getByLabel("Persen", { exact: true }).count()) === 0;
  await nf.getByLabel("Nominal (Rp)").fill("75.000");
  await nf.getByRole("button", { name: "Simpan Draf" }).click();
  await fin.p.getByRole("status").filter({ hasText: "Draf aturan disimpan" }).first().waitFor();
  await fin.p.reload();
  await fin.p.getByRole("list", { name: "Aturan komisi" }).waitFor();
  const nominal = await fin.p.getByRole("list", { name: "Aturan komisi" }).getByRole("listitem").filter({ hasText: "Pelaksana nominal uji" }).first().innerText();
  flow.push(["HYG-AUDIT-96: the performer's amount survives the refused zero amount; the rule is saved as a fixed Rp75.000 draft (not a percent)", {
    fixedKept, savedFixed: /Rp75\.000 · mulai/.test(nominal) && !/[0-9,]+%/.test(nominal) && /Draf/.test(nominal),
  }]);
  await fin.p.getByRole("link", { name: "Simulasi" }).click();
  const sf = fin.p.getByRole("form", { name: "Simulasi komisi" });
  await sf.getByLabel("Harga per unit (Rp)").fill("2.000.000");
  await pickOption(sf.getByLabel("BC Closing", { exact: true }), { label: "Ayu BC" });
  await pickOption(sf.getByLabel("Pelaksana", { exact: true }), { label: "dr. Sekar" });
  await sf.getByRole("button", { name: "Hitung" }).click();
  await fin.p.getByText("Dasar tanpa PPN Rp2.000.000").waitFor();
  const s0 = await main(fin.p);
  flow.push(["the simulator (nothing saved): Rp2.000.000 → BC Closing Rp100.000 (5 % today), Pelaksana Rp50.000", /BC Closing: Rp100\.000/.test(s0) && /Pelaksana: Rp50\.000/.test(s0)]);
  await fin.c.close();

  // Manager: the rules read-only; no Rekap.
  const mgr = await open("mgr", "203.0.113.243", true);
  await mgr.p.goto(`${BASE}/komisi/aturan`);
  await mgr.p.getByRole("list", { name: "Aturan komisi" }).waitFor();
  flow.push(["the manager reads the rules without forms (Mode baca)", /Mode baca/.test(await main(mgr.p)) && (await mgr.p.getByRole("link", { name: "Siapkan Aturan" }).count()) === 0
    && (await mgr.p.getByRole("button", { name: "Berlakukan" }).count()) === 0]);
  await mgr.p.goto(`${BASE}/komisi`);
  await mgr.p.getByText("Anda tidak memiliki akses ke rekap komisi.").waitFor();
  flow.push(["the manager has no Rekap Komisi", true]);
  await mgr.c.close();

  // BC Ayu: Komisi Saya — her own rows only, no patient names.
  const bc = await open("bc", "203.0.113.244");
  await bc.p.goto(`${BASE}/saya/komisi`);
  await bc.p.getByText(/Belum ada komisi di/).waitFor();
  await layouts(bc.p, "/saya/komisi", "saya-empty");
  await bc.p.goto(`${BASE}/saya/komisi?bulan=${seed.periods.waiting}`);
  await bc.p.getByRole("list", { name: "Rincian komisi" }).waitFor();
  const m0 = await main(bc.p);
  flow.push(["Komisi Saya: Ayu's own closing commission Rp100.000 of the month and her paid batches; nobody else's rows; no patient names",
    // Komisi Saya leads with the item; the type shows only when a month mixes types (Ayu's month is closing only).
    /Facial Brightening/.test(m0) && /Rp100\.000/.test(m0) && !/BC Pembimbing|Pelaksana|Pasien baru ·/.test(m0) && !/Pasien Sintetis|Rani BC|dr\. Sekar/.test(m0)
      && m0.includes(`${paidName} · Rp100.000`)]);
  await layouts(bc.p, `/saya/komisi?bulan=${seed.periods.waiting}`, "saya");
  await bc.p.goto(`${BASE}/komisi`);
  await bc.p.getByRole("heading", { level: 1 }).waitFor();
  flow.push(["a BC has no Rekap Komisi", /Anda tidak memiliki akses ke rekap komisi/.test(await main(bc.p))]);
  await bc.c.close();

  // Auditor: reads without forms; admin pusat: no access.
  const au = await open("au", "203.0.113.245", true);
  await au.p.goto(`${BASE}${B(seed.batches.paid)}`);
  await au.p.getByRole("heading", { name: "Penerima" }).waitFor();
  flow.push(["the auditor reads the batch without forms (Mode baca)", /Mode baca/.test(await main(au.p)) && (await au.p.getByRole("form").count()) === 0]);
  await au.p.goto(`${BASE}/komisi`);
  await au.p.getByRole("table", { name: "Batch komisi" }).waitFor();
  flow.push(["the auditor's Rekap has no Buat Batch", (await au.p.getByRole("button", { name: "Buat Batch" }).count()) === 0]);
  await au.c.close();
  const ap = await open("ap", "203.0.113.246", true);
  await ap.p.goto(`${BASE}/komisi`);
  await ap.p.getByText("Anda tidak memiliki akses ke rekap komisi.").waitFor();
  await layouts(ap.p, "/komisi", "rekap-blocked-role");
  await ap.p.goto(`${BASE}/saya/komisi`);
  await ap.p.getByText("Anda tidak memiliki akses ke komisi.").waitFor();
  flow.push(["admin pusat has no access to Rekap or Komisi Saya", true]);
  await ap.c.close();
} catch (e) {
  report.error = String(e).slice(0, 400);
  if (current) await (current as Page).screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => undefined);
} finally {
  await browser.close();
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
}
}
