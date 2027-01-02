// T-057 browser evidence (Keluhan, UX-28, 19:93, PR-43, CLIN-016) at 390/820/1180/1440 and 200 % text. The FO
// flags a klinis complaint from today's visit and sees its status only ("Laporan Saya"); the doctor's Klinis
// list (urgent first, an overdue task escalated on read), the detail with Tangani, Ubah Triase, a note, Selesaikan
// with a free control, and Buka Kembali; the manager's Layanan segment and resolution; the facility head's
// segments, Insiden opening the incident register (T-068); the therapist gets the permission state. No console error.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/keluhan.spec.ts out-dir
// Seed: tests/ui/seeds/keluhan.seed.ts — run: pnpm ui:run tests/ui/keluhan.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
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
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; people: Record<string, { email: string; staffId: string }>; branch: string; visits: Record<string, string>; tasks: Record<string, string>; call: string };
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

  // FO: flags a klinis complaint for Sari from today's visits; sees "Laporan Saya" with status only.
  const fo = await open("fo", false, "203.0.113.211");
  await fo.p.goto(`${BASE}/keluhan/baru?visit=${seed.visits.sari}`);
  await fo.p.getByRole("heading", { name: "Laporkan Keluhan", level: 1 }).waitFor(); await loaded(fo.p);
  // The patient field is a FormCombobox (button + hidden input name=target): the submitted value carries the visit.
  flow.push(["flag: the visit preselects the patient", (await fo.p.locator("form input[name=target]").first().inputValue()).endsWith(seed.visits.sari)]);
  flow.push(["flag: the patient field shows the preselected patient", /Sari Bengkak/.test((await fo.p.locator("form [role=combobox]").first().textContent()) ?? "")]);
  await layouts(fo.p, `/keluhan/baru?visit=${seed.visits.sari}`, "lapor");
  // D1 (owner, 2026-12-23): no triage is chosen beforehand, and without one the form is not sent.
  const triage = fo.p.locator("form input[name=triage]:checked");
  const none = (await triage.count()) === 0;
  await fo.p.getByLabel("Ringkasan keluhan").fill("Bengkak rahasia di bibir setelah filler");
  await fo.p.getByRole("button", { name: "Laporkan Keluhan" }).click();
  flow.push(["flag: no triage is preselected and the form asks for one", none && (await fo.p.locator("form input[name=triage]:invalid").count()) === 3 && (await fo.p.getByText("Keluhan dilaporkan.").count()) === 0]);
  await fo.p.getByRole("radio", { name: /Merah/ }).check();
  await fo.p.getByLabel("Ringkasan keluhan").fill("Bengkak rahasia di bibir setelah filler");
  await fo.p.getByRole("button", { name: "Laporkan Keluhan" }).click();
  await fo.p.getByText("Keluhan dilaporkan.").waitFor();
  flow.push(["flag: the form stays with the result and a link to the status", (await fo.p.getByRole("link", { name: "Lihat status keluhan" }).count()) === 1]);
  await fo.p.goto(`${BASE}/keluhan`);
  await fo.p.getByRole("heading", { name: "Keluhan", level: 1 }).waitFor(); await loaded(fo.p);
  const foList = await main(fo.p);
  flow.push(["FO: Laporan Saya lists its reports by status, no clinical content", /Sari Bengkak[\s\S]*Baru/.test(foList) && foList.includes("Rina Gatal") && !/rahasia|Gatal dan kemerahan/i.test(foList)]);
  await layouts(fo.p, "/keluhan", "saya");
  await fo.c.close();

  // Doctor: the Klinis list, urgent first; Tari escalated on read; take, triage, note, resolve, reopen.
  const doc = await open("doc", true, "203.0.113.212");
  await doc.p.goto(`${BASE}/keluhan`);
  await doc.p.getByRole("heading", { name: "Keluhan", level: 1 }).waitFor(); await loaded(doc.p);
  const dl = await main(doc.p);
  flow.push(["doctor: Klinis list with summaries, the overdue task flagged, no layanan", dl.includes("Bengkak rahasia di bibir") && /Tari Lama[\s\S]*Lewat target \d+ (hari|jam|menit)/.test(dl) && !dl.includes("Dewi Tunggu")]);
  flow.push(["doctor: the way to Insiden, no Layanan filter", (await doc.p.getByRole("link", { name: "Insiden", exact: true }).count()) === 1 && (await doc.p.getByRole("link", { name: /^Layanan/ }).count()) === 0 && (await doc.p.getByRole("button", { name: /^Tampilan/ }).count()) === 0]);
  await layouts(doc.p, "/keluhan", "klinis");
  await doc.p.goto(`${BASE}/keluhan/${seed.tasks.rina}`);
  await doc.p.getByRole("heading", { name: "Rina Gatal", level: 1 }).waitFor();
  await layouts(doc.p, `/keluhan/${seed.tasks.rina}`, "detail");
  await doc.p.getByRole("button", { name: "Tangani", exact: true }).click();
  await doc.p.getByText("Keluhan Anda tangani.").waitFor();
  flow.push(["take: Tangani assigns the doctor and shows the result", true]);
  await doc.p.goto(`${BASE}/keluhan/${seed.tasks.rina}`);
  await doc.p.getByRole("heading", { name: "Rina Gatal", level: 1 }).waitFor();
  // 0257: only a doctor lowers the level, with a reason
  await doc.p.locator("main:visible summary", { hasText: "Ubah triase" }).click(); // folded (S-care-14)
  await pickOption(doc.p.getByRole("combobox", { name: "Ubah triase" }), "kuning");
  await doc.p.getByLabel("Alasan menurunkan triase").fill("Sudah diperiksa, bengkak berkurang");
  await doc.p.getByRole("button", { name: "Ubah Triase" }).click();
  await doc.p.getByText("Triase diubah dan target waktu dihitung ulang.").waitFor();
  await doc.p.getByLabel("Catatan penanganan").fill("Kompres dingin dan antihistamin");
  await doc.p.getByRole("button", { name: "Simpan Catatan" }).click();
  await doc.p.getByText("Catatan tersimpan.").waitFor();
  // 0494: closing needs the patient's own answer; "belum" keeps the complaint open.
  const better = doc.p.getByRole("form", { name: "Selesaikan keluhan" });
  await better.getByRole("radio", { name: "Belum" }).check();
  await better.getByLabel("Yang masih dirasakan pasien").fill("Masih merah di pipi kiri");
  await better.getByRole("button", { name: "Simpan, Tetap Terbuka" }).click();
  await doc.p.getByText("Dicatat. Keluhan tetap terbuka sampai pasien membaik.").waitFor();
  await doc.p.goto(`${BASE}/keluhan/${seed.tasks.rina}`);
  await doc.p.getByRole("heading", { name: "Rina Gatal", level: 1 }).waitFor(); await loaded(doc.p);
  flow.push(["resolve: the patient is not better, so the complaint stays open and says what is left", (await better.count()) === 1 && /Masih merah di pipi kiri/.test(await main(doc.p))]);
  await better.getByRole("radio", { name: "Sudah membaik" }).check();
  await pickOption(doc.p.getByLabel("Hasil penanganan"), "kontrol_gratis");
  await doc.p.getByLabel("Catatan penyelesaian").fill("Kontrol gratis besok pagi");
  await doc.p.waitForTimeout(600); // one place pressed twice within 450 ms is one press (components/ui/layer-press.ts)
  await better.getByRole("button", { name: "Selesaikan" }).click();
  await doc.p.getByText("Keluhan diselesaikan.").waitFor();
  flow.push(["resolve: the result shows on the same page", true]);
  await doc.p.goto(`${BASE}/keluhan/${seed.tasks.rina}`);
  await doc.p.getByRole("heading", { name: "Rina Gatal", level: 1 }).waitFor();
  const done = await main(doc.p);
  flow.push(["detail: resolved with the free control, history in order", done.includes("Kontrol gratis: Kontrol gratis besok pagi")
    && /Dilaporkan[\s\S]*Mulai ditangani[\s\S]*Triase diubah[\s\S]*Catatan[\s\S]*Diselesaikan/.test(done)]);
  await doc.p.screenshot({ path: `${OUT}/selesai-1440.png`, fullPage: true });
  await doc.p.getByText("Buka Kembali", { exact: true }).first().click();
  await doc.p.getByLabel("Alasan membuka kembali").fill("Gatal kembali muncul");
  await doc.p.getByRole("form", { name: "Buka kembali keluhan" }).getByRole("button", { name: "Buka Kembali" }).click();
  await doc.p.getByText("Keluhan dibuka kembali.").waitFor();
  flow.push(["reopen: with a reason; the form keeps the result", true]);
  await doc.p.goto(`${BASE}/keluhan/${seed.tasks.tari}`);
  await doc.p.getByRole("heading", { name: "Tari Lama", level: 1 }).waitFor();
  flow.push(["escalation: the overdue task shows the system escalation", /Melewati target, diteruskan[\s\S]*sistem/.test(await main(doc.p))]);
  await doc.c.close();

  // Telepon Pasien (0258, 0268): one call for today; one miss, then a danger sign shows what to do beside its question and after saving.
  const nur = await open("nur", false, "203.0.113.218");
  await nur.p.goto(`${BASE}/keluhan/telepon`);
  await nur.p.getByRole("heading", { name: "Telepon Pasien", level: 1 }).waitFor();
  await nur.p.getByText("Lia Telepon").first().waitFor();
  flow.push(["nurse: Telepon Pasien is a tab of Keluhan and lists today's call", (await nur.p.getByRole("link", { name: "Telepon Pasien", exact: true }).count()) >= 1]);
  await layouts(nur.p, "/keluhan/telepon", "telepon");
  await nur.p.goto(`${BASE}/keluhan/telepon/${seed.call}`);
  await nur.p.getByRole("heading", { name: "Lia Telepon", level: 1 }).waitFor(); await loaded(nur.p);
  flow.push(["call: a patient without a number says where to add it", (await nur.p.getByText("Nomor telepon pasien belum ada").count()) === 1]);
  await layouts(nur.p, `/keluhan/telepon/${seed.call}`, "telepon-detail");
  await nur.p.getByRole("button", { name: "Tidak Terhubung" }).click();
  await nur.p.getByText("Sudah 1 kali tidak terhubung.").waitFor();
  const asked = nur.p.locator("form[aria-label='Catat jawaban pasien'] fieldset");
  for (let i = 0; i < (await asked.count()); i++) await asked.nth(i).getByRole("radio", { name: i === 0 ? "Ya" : "Tidak", exact: true }).check();
  flow.push(["call: a danger sign shows what to do beside its question", (await asked.first().locator("[data-testid=darurat]").count()) === 1 && (await nur.p.locator("[data-testid=darurat]").count()) === 1]);
  await nur.p.getByRole("button", { name: "Simpan Jawaban" }).click();
  await nur.p.getByRole("link", { name: "Lihat Keluhan" }).waitFor();
  flow.push(["call: after saving, the emergency text and the complaint stay in sight", (await nur.p.locator("[data-testid=darurat]").count()) === 1 && /Ada keluhan/.test(await main(nur.p))]);
  await nur.c.close();

  // Owner (question 24, 0257): reads the service complaints, reports and handles nothing.
  const own = await open("own", true, "203.0.113.219");
  await own.p.goto(`${BASE}/keluhan`);
  await own.p.getByRole("heading", { name: "Keluhan", level: 1 }).waitFor(); await loaded(own.p);
  const ol = await main(own.p);
  flow.push(["owner: service complaints only, no report button", ol.includes("Dewi Tunggu") && !ol.includes("Rina Gatal") && !ol.includes("Sari Bengkak") && (await own.p.getByRole("link", { name: "Laporkan Keluhan" }).count()) === 0]);
  await own.c.close();

  // Manager: Layanan only; resolves Dewi's waiting-time complaint at 390.
  const mgr = await open("mgr", true, "203.0.113.213");
  await mgr.p.goto(`${BASE}/keluhan`);
  await mgr.p.getByRole("heading", { name: "Keluhan", level: 1 }).waitFor(); await loaded(mgr.p);
  const ml = await main(mgr.p);
  flow.push(["manager: layanan with content, no klinis", ml.includes("Menunggu 90 menit") && !ml.includes("Rina Gatal") && !ml.includes("Sari Bengkak")]);
  await mgr.p.setViewportSize({ width: 390, height: 900 });
  await mgr.p.goto(`${BASE}/keluhan/${seed.tasks.dewi}`);
  await mgr.p.getByRole("heading", { name: "Dewi Tunggu", level: 1 }).waitFor(); await loaded(mgr.p);
  await pickOption(mgr.p.getByLabel("Hasil penanganan"), "penjelasan");
  await mgr.p.getByRole("radio", { name: "Sudah selesai" }).check(); // the patient's own answer (0494)
  await mgr.p.getByLabel("Catatan penyelesaian").fill("Penjelasan antrean dan permintaan maaf");
  // the choice was pressed where this button scrolls to; within 450 ms that is the same press (components/ui/layer-press.ts), and nobody types a note that fast
  await mgr.p.waitForTimeout(500);
  await mgr.p.getByRole("button", { name: "Selesaikan" }).click();
  await mgr.p.getByText("Keluhan diselesaikan.").waitFor();
  flow.push(["manager at 390: resolves a layanan complaint", true]);
  await mgr.p.screenshot({ path: `${OUT}/layanan-390.png`, fullPage: true });
  await mgr.c.close();

  // Facility head: Klinis · Layanan as filters, Insiden as the sibling tab; the old address ?tab=insiden opens the register.
  const fh = await open("fh", true, "203.0.113.214");
  await fh.p.goto(`${BASE}/keluhan?tab=insiden`);
  await fh.p.getByRole("heading", { name: "Insiden Keselamatan Pasien", level: 1 }).waitFor(); await loaded(fh.p);
  flow.push(["facility head: ?tab=insiden opens the incident register", new URL(fh.p.url()).pathname === "/keluhan/insiden"]);
  await fh.p.screenshot({ path: `${OUT}/insiden-1440.png`, fullPage: true });
  await fh.p.goto(`${BASE}/keluhan`);
  await fh.p.getByRole("heading", { name: "Keluhan", level: 1 }).waitFor(); await loaded(fh.p);
  const insiden = (await fh.p.getByRole("link", { name: "Insiden", exact: true }).count()) === 1;
  // beside the open record the narrow list folds its filters into one button
  await fh.p.getByRole("button", { name: /^Tampilan/ }).click();
  await fh.p.getByRole("menuitem", { name: /^Klinis/ }).waitFor();
  flow.push(["facility head: filters Klinis and Layanan, and the way to Insiden", (await fh.p.getByRole("menuitem", { name: /^Klinis/ }).count()) === 1
    && (await fh.p.getByRole("menuitem", { name: /^Layanan/ }).count()) === 1 && insiden]);
  await fh.c.close();

  // Therapist: the permission state; no content.
  const th = await open("th", false, "203.0.113.215");
  await th.p.goto(`${BASE}/keluhan/${seed.tasks.rina}`);
  await th.p.locator("main:visible").first().waitFor();
  const tt = await main(th.p);
  flow.push(["therapist: permission state, no content", !tt.includes("Rina Gatal") && !tt.includes("Gatal dan kemerahan")]);
  await th.c.close();
} catch (e) {
  report.error = String(e).slice(0, 2500);
  if (current) await (current as Page).screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => undefined);
} finally {
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  await browser.close();
}
}
