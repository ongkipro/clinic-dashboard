// T-068 browser evidence (Logbook UX-9 ▸ Logbook 17:189, Insiden UX-28 ▸ Insiden 17:188, PR-82) at 390/820/1180/1440 and
// 200 % text. The manager sees the laser past its calibration due date (scenario PR-82), records the calibration and
// the device is no longer overdue; the nurse records sterilization and a B3 waste handover and reports an incident with
// a patient, then sees her own reports only; the facility head opens the register from Keluhan › Insiden, takes the
// KNC, is shown "Investigasi belum selesai", investigates, decides no external report and closes it; the owner reads
// the logbook only. No console error.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/logbook.spec.ts out-dir
// Seed: tests/ui/seeds/logbook.seed.ts — run: pnpm ui:run tests/ui/logbook.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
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
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; people: Record<string, { email: string; staffId: string }>; branches: Record<string, string>; laser: string; scheduleId: string; incidentId: string };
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
  waitFor(o?: object): Promise<void>; click(): Promise<void>; fill(v: string): Promise<void>; innerText(): Promise<string>; textContent(): Promise<string | null>; count(): Promise<number>;
  check(): Promise<void>; getAttribute(n: string): Promise<string | null>; selectOption(v: string | object): Promise<unknown>; getByText(t: string | RegExp, o?: { exact?: boolean }): Locator;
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

  // Manager (scenario PR-82): the laser is past its calibration due date — the alert in Notifikasi data and the
  // overdue block on the Kalibrasi tab; Jadwal for each device; a calibration entry clears it.
  const mgr = await open("mgr", "203.0.113.191", true);
  await mgr.p.goto(`${BASE}/logbook?tab=calibration`);
  await mgr.p.getByRole("heading", { name: /^Logbook Alat, Sterilisasi & Limbah/, level: 1 }).waitFor(); await loaded(mgr.p);
  const cal = await main(mgr.p);
  flow.push(["PR-82: the manager sees the laser past its calibration due date", /Alat lewat jatuh tempo kalibrasi[\s\S]*Laser Pico Kemang · kalibrasi jatuh tempo/.test(cal)]);
  flow.push(["devices list with schedules and Jadwal for the manager", /Tiap 180 hari, berikutnya/.test(cal) && (await mgr.p.getByRole("button", { name: "Jadwal Perawatan" }).count()) >= 2]);
  await layouts(mgr.p, "/logbook?tab=calibration", "kalibrasi");
  await mgr.p.getByRole("button", { name: "Catat Kalibrasi atau Perawatan" }).click();
  const dv = mgr.p.getByRole("form", { name: "Catat kalibrasi atau perawatan" });
  await pickOption(dv.getByLabel("Alat"), { label: "Laser Pico Kemang" });
  await pickOption(dv.getByLabel("Hasil"), { label: "Baik" });
  await dv.getByLabel("Teknisi atau perusahaan servis").fill("PT Kalibrasi Medika");
  await dv.getByLabel("Nomor sertifikat (opsional)").fill("CAL-2026-11");
  await dv.getByRole("button", { name: "Simpan" }).click();
  await ok(mgr.p, "Catatan disimpan.");
  await mgr.p.goto(`${BASE}/logbook?tab=calibration`);
  await mgr.p.getByRole("row", { name: /sertifikat CAL-2026-11/ }).first().waitFor();
  const after = await main(mgr.p);
  flow.push(["the calibration entry clears the overdue device and moves its due date", !/Alat lewat jatuh tempo kalibrasi/.test(after) && /Kalibrasi · Laser Pico Kemang[\s\S]*PT Kalibrasi Medika/.test(after)]);
  // Review e891e890 P1-3: unticking "Jadwal aktif" deactivates the schedule (an unchecked box is absent from the form).
  await mgr.p.getByRole("button", { name: "Jadwal Kalibrasi Laser Pico Kemang" }).click();
  const sc = mgr.p.getByRole("form", { name: "Jadwal kalibrasi Laser Pico Kemang" });
  await sc.getByLabel("Jadwal aktif").uncheck();
  await sc.getByRole("button", { name: "Simpan Jadwal" }).click();
  await ok(mgr.p, "Jadwal disimpan.");
  await mgr.p.goto(`${BASE}/logbook?tab=calibration`);
  await mgr.p.getByRole("row", { name: /Laser Pico Kemang/ }).first().waitFor();
  flow.push(["unticking Jadwal aktif deactivates the schedule", /Tiap 180 hari, berikutnya [^\n]*\s+Jadwal nonaktif/.test(await main(mgr.p))]);
  await mgr.c.close();

  // Nurse: sterilization (a missing field refused, then saved), B3 waste; reports an incident with a patient.
  const nur = await open("nur", "203.0.113.192");
  await nur.p.goto(`${BASE}/logbook`);
  await nur.p.getByRole("heading", { name: /^Logbook Alat, Sterilisasi & Limbah/, level: 1 }).waitFor(); await loaded(nur.p);
  flow.push(["nurse: Sterilisasi lists the seeded cycle", /Autoklaf · siklus AC-101/.test(await main(nur.p))]);
  await layouts(nur.p, "/logbook", "sterilisasi");
  await nur.p.getByRole("button", { name: "Catat Sterilisasi" }).click();
  const st = nur.p.getByRole("form", { name: "Catat sterilisasi" });
  await pickOption(st.getByLabel("Metode"), { label: "Sinar UV" });
  // Ruang first: its field lies where the option "Gagal" was pressed, and a press there within 450 ms counts as a double one (layer-press.ts 1).
  await pickOption(st.getByLabel("Ruang (opsional)"), { label: "Ruang Tindakan 1" });
  await pickOption(st.getByLabel("Hasil indikator"), { label: "Gagal" });
  await st.getByLabel("Alat atau set yang disterilkan").fill("Pinset dan gunting");
  // A tablet turned and turned back while a field has the focus: the text stays and the sheet has its full height again (layer-press.ts 3).
  for (const [width, height] of [[768, 1024], [1024, 768], [768, 1024]]) { await nur.p.setViewportSize({ width, height }); await nur.p.waitForTimeout(400); }
  flow.push(["the sheet turned on a tablet keeps the text and fills the height", await nur.p.evaluate(() => {
    const sheet = document.querySelector('[data-slot="drawer-content"]')!;
    return innerHeight - sheet.getBoundingClientRect().height <= 17 && [...sheet.querySelectorAll("input")].some((i) => i.value === "Pinset dan gunting");
  })]);
  await nur.p.setViewportSize({ width: 1440, height: 900 });
  await st.getByRole("button", { name: "Simpan" }).click();
  await ok(nur.p, "Catatan disimpan.");
  await nur.p.goto(`${BASE}/logbook`);
  await nur.p.getByRole("row", { name: /Pinset dan gunting/ }).first().waitFor();
  flow.push(["a failed sterilization cycle is recorded and shown as Gagal", /Pinset dan gunting\s+Sinar UV · Ruang Tindakan 1\s+Belum steril\. Sterilkan ulang dan catat hasilnya sebelum dipakai\.\s+Gagal/.test(await main(nur.p))]);
  await nur.p.goto(`${BASE}/logbook?tab=b3_waste`);
  await nur.p.getByRole("button", { name: "Catat Serah Limbah B3" }).click();
  const w = nur.p.getByRole("form", { name: "Catat serah limbah B3" });
  await pickOption(w.getByLabel("Kategori"), { label: "Benda tajam" });
  await w.getByLabel("Jumlah (gram)").fill("1250");
  await w.getByLabel("Pengangkut berizin").fill("PT Olah Limbah Berizin");
  await w.getByLabel("Nomor bukti serah (manifes)").fill("MNF-0042");
  await w.getByRole("button", { name: "Simpan" }).click();
  await ok(nur.p, "Catatan disimpan.");
  await nur.p.goto(`${BASE}/logbook?tab=b3_waste`);
  await nur.p.getByRole("row", { name: /manifes MNF-0042/ }).first().waitFor();
  flow.push(["B3 waste handover recorded (category, quantity, handler, manifest)", /Benda tajam · 1,25\u00a0kg\s+PT Olah Limbah Berizin\s+manifes MNF-0042/.test(await main(nur.p))]);
  // 0227: waste put in store with its last day; the nurse checks the emergency kit.
  await nur.p.getByRole("button", { name: "Catat Limbah Disimpan" }).click();
  const sw = nur.p.getByRole("form", { name: "Catat limbah disimpan" });
  await pickOption(sw.getByLabel("Kategori"), { label: "Infeksius" });
  await sw.getByLabel("Jumlah (gram)").fill("800");
  await sw.getByRole("button", { name: "Simpan" }).click();
  await ok(nur.p, "Catatan disimpan.");
  await nur.p.goto(`${BASE}/logbook?tab=b3_waste`);
  await nur.p.getByRole("heading", { name: "Limbah yang masih disimpan" }).waitFor();
  flow.push(["stored waste stands above the entries with its last day", /Limbah yang masih disimpan[\s\S]*Infeksius · 800\u00a0g/.test(await main(nur.p))]);
  await layouts(nur.p, "/logbook?tab=b3_waste", "limbah");
  // the stored waste goes along with a handover, and comes back when the handover is corrected without it
  await nur.p.goto(`${BASE}/logbook?tab=b3_waste`);
  await nur.p.getByRole("button", { name: "Catat Serah Limbah B3" }).click();
  const w2 = nur.p.getByRole("form", { name: "Catat serah limbah B3" });
  await pickOption(w2.getByLabel("Kategori"), { label: "Infeksius" });
  await w2.getByRole("checkbox", { name: /^800 g, disimpan/ }).check();
  await w2.getByLabel("Jumlah (gram)").fill("800");
  await w2.getByLabel("Pengangkut berizin").fill("PT Olah Limbah Berizin");
  await w2.getByLabel("Nomor bukti serah (manifes)").fill("MNF-0043");
  await w2.getByRole("button", { name: "Simpan" }).click();
  await ok(nur.p, "Catatan disimpan.");
  await nur.p.goto(`${BASE}/logbook?tab=b3_waste`);
  await nur.p.getByRole("row", { name: /manifes MNF-0043/ }).first().waitFor();
  flow.push(["waste that went along leaves the list of stored waste", (await nur.p.getByRole("heading", { name: "Limbah yang masih disimpan" }).count()) === 0]);
  await nur.p.getByRole("row", { name: /manifes MNF-0043/ }).first().getByRole("button", { name: /^Koreksi/ }).click();
  const wf = nur.p.getByRole("form", { name: "Koreksi catatan serah limbah B3" });
  flow.push(["the correction shows the waste ticked", await wf.getByRole("checkbox", { name: /^800 g, disimpan/ }).isChecked()]);
  await wf.getByRole("checkbox", { name: /^800 g, disimpan/ }).uncheck();
  await wf.getByLabel("Alasan koreksi").fill("Limbah belum ikut diangkut");
  await wf.getByRole("button", { name: "Simpan Koreksi" }).click();
  await ok(nur.p, "Koreksi disimpan. Catatan lama tetap tersimpan dan ditandai Dikoreksi.");
  await nur.p.goto(`${BASE}/logbook?tab=b3_waste`);
  await nur.p.getByRole("heading", { name: "Limbah yang masih disimpan" }).waitFor();
  await layouts(nur.p, "/logbook?tab=emergency_kit", "kit");
  await layouts(nur.p, "/pelimpahan", "pelimpahan-perawat"); // 0231: her own delegations, nothing to record
  flow.push(["nurse: Pelimpahan is read only", (await nur.p.getByRole("button", { name: "Catat Pelimpahan" }).count()) === 0]);
  await nur.p.goto(`${BASE}/keluhan/insiden`);
  await nur.p.getByRole("heading", { name: /^Insiden Keselamatan Pasien/, level: 1 }).waitFor(); await loaded(nur.p);
  await nur.p.getByRole("link", { name: "Catat Insiden" }).click();
  const rf = nur.p.getByRole("form", { name: "Catat insiden" });
  await pickOption(rf.getByLabel("Jenis insiden"), { value: "ktd" });
  await pickOption(rf.getByLabel("Pasien (opsional)"), { index: 1 });
  await rf.getByLabel("Ringkasan kejadian").fill("Kemerahan pasca laser melebihi perkiraan");
  await rf.getByLabel("Tindakan segera").fill("Kompres dingin dan observasi 30 menit");
  await rf.getByRole("button", { name: "Simpan Laporan" }).click();
  await ok(nur.p, "Insiden dicatat.");
  flow.push(["the saved report leads to the incident, and its form is gone (no second report by a second press)", (await nur.p.getByRole("link", { name: "Lihat Insiden" }).count()) === 1 && (await rf.count()) === 0]);
  await nur.p.goto(`${BASE}/keluhan/insiden`);
  await nur.p.locator("main:visible").getByText(/Kemerahan pasca laser/).filter({ visible: true }).first().waitFor();
  const mine = await main(nur.p);
  // Review e891e890 P2-5: the incident with a patient: its detail (the patient link) measured too.
  await nur.p.getByRole("link", { name: /^Kejadian Tidak Diharapkan \(KTD\)/ }).first().click();
  await nur.p.getByRole("heading", { name: "Kejadian Tidak Diharapkan", level: 1 }).waitFor(); await loaded(nur.p);
  const ktd = nur.p.url().replace(BASE, "");
  await layouts(nur.p, ktd, "insiden-pasien");
  await nur.p.goto(`${BASE}/keluhan/insiden`);
  await nur.p.locator("main:visible").getByText(/Kemerahan pasca laser/).filter({ visible: true }).first().waitFor();
  flow.push(["the nurse sees her reports and their state only", /Insiden yang Anda laporkan\. Hasil investigasinya tidak/.test(mine) && /\(KTD\)[\s\S]*Dewi Lestari/.test(mine) && /Dilaporkan/.test(mine)]);
  await nur.c.close();

  // Facility head: the register; takes the KNC, investigates, decides no external report, closes.
  const fh = await open("fh", "203.0.113.193", true);
  const shown = (text: string) => fh.p.locator("main:visible").getByText(text).filter({ visible: true }).first(); // not a copy for another width
  await fh.p.goto(`${BASE}/keluhan?tab=insiden`);
  await fh.p.getByRole("heading", { name: /^Insiden Keselamatan Pasien/, level: 1 }).waitFor(); await loaded(fh.p);
  const reg = await main(fh.p);
  flow.push(["facility head: the register lists both incidents", !/Insiden yang Anda laporkan/.test(reg) && /\(KNC\)/.test(reg) && /\(KTD\)/.test(reg)]);
  await layouts(fh.p, "/keluhan/insiden", "insiden");
  await fh.p.goto(`${BASE}/keluhan/insiden/${seed.incidentId}`);
  await fh.p.getByRole("heading", { name: "Kejadian Nyaris Cedera", level: 1 }).waitFor(); await loaded(fh.p);
  const opened = await main(fh.p);
  flow.push(["facility head: the open incident names its reporter, beside the register", /Pelapor[\s\S]*Sinta Perawat/.test(opened) && /\(KTD\)/.test(opened)]);
  await fh.p.getByRole("button", { name: "Tangani" }).click();
  await shown("Investigasi belum selesai").waitFor();
  flow.push(["taken: 'Investigasi belum selesai' until the investigation is recorded; no close yet",
    (await fh.p.getByRole("button", { name: "Tutup Insiden" }).count()) === 0]);
  await fh.p.getByRole("button", { name: "Catat Investigasi" }).click();
  const inv = fh.p.getByRole("form", { name: "Catat Investigasi" });
  await inv.getByLabel("Hasil investigasi").fill("Dua serum dengan kemasan mirip disimpan berdampingan");
  await inv.getByLabel("Akar masalah").fill("Penataan rak tanpa pemisah");
  await inv.getByRole("button", { name: "Simpan" }).click();
  await shown("Penataan rak tanpa pemisah").waitFor();
  await fh.p.getByRole("button", { name: "Keputusan Pelaporan" }).click();
  const det = fh.p.getByRole("form", { name: "Keputusan Pelaporan" });
  await pickOption(det.getByLabel("Perlu dilaporkan ke pihak luar?"), { value: "no" });
  await fh.p.waitForTimeout(600); // the option lay where Simpan is: within 450 ms that is one press (layer-press.ts 1)
  await det.getByRole("button", { name: "Simpan" }).click();
  await shown("Tidak perlu dilaporkan ke pihak luar").waitFor();
  await layouts(fh.p, `/keluhan/insiden/${seed.incidentId}`, "insiden-detail");
  await fh.p.getByRole("button", { name: "Tutup Insiden" }).click();
  const cl = fh.p.getByRole("form", { name: "Tutup Insiden" });
  await cl.getByLabel("Tindakan korektif").fill("Rak diberi pemisah dan label warna");
  await cl.getByRole("button", { name: "Simpan" }).click();
  await shown("Rak diberi pemisah dan label warna").waitFor();
  const closed = await main(fh.p);
  flow.push(["closed with the corrective action and the full history", /Ditutup/.test(closed) && /Riwayat[\s\S]*Dilaporkan\s+[^\n]+\)\s+\d[\s\S]*Mulai ditangani\s+[^\n]+\)\s+\d[\s\S]*Investigasi selesai\s+[^\n]+\)\s+\d[\s\S]*Keputusan pelaporan\s+[^\n]+\)\s+\d[\s\S]*Ditutup\s+[^\n]+\)\s+\d/.test(closed)]);
  // 0227: the two printed versions; a storage place. 0231: Pelimpahan and Surat Kompetensi.
  await fh.p.goto(`${BASE}/keluhan/insiden/${seed.incidentId}/cetak?untuk=luar`);
  await fh.p.getByRole("heading", { name: "Cetak Insiden", level: 1 }).waitFor(); await loaded(fh.p);
  flow.push(["the outside version names nobody", !/Sinta/.test(await main(fh.p))]);
  await layouts(fh.p, `/keluhan/insiden/${seed.incidentId}/cetak`, "insiden-cetak");
  await fh.p.goto(`${BASE}/logbook?tab=temperature`);
  await fh.p.getByRole("button", { name: "Tambah Tempat" }).click();
  const pl = fh.p.getByRole("form", { name: "Tambah tempat penyimpanan" });
  await pl.getByLabel("Nama tempat").fill("Kulkas obat ruang 1");
  await pl.getByRole("button", { name: "Simpan" }).click();
  await shown("Kulkas obat ruang 1").waitFor();
  await layouts(fh.p, "/logbook?tab=temperature", "suhu");
  await layouts(fh.p, "/pelimpahan", "pelimpahan");
  await layouts(fh.p, "/staf/kompetensi", "kompetensi");
  await fh.c.close();

  // Owner reads the logbook of a chosen branch (no Catat).
  const own = await open("own", "203.0.113.194", true);
  await own.p.goto(`${BASE}/logbook?tab=sterilization&cabang=${seed.branches.b1}`);
  await own.p.getByRole("heading", { name: "Logbook Alat, Sterilisasi & Limbah", level: 1 }).waitFor(); await loaded(own.p);
  flow.push(["the page names the branch the address picked", /Cabang Kemang/.test((await own.p.locator("[data-slot=branch-select]").first().textContent()) ?? "")]);
  flow.push(["owner reads only: no Catat, the read-only note", (await own.p.getByRole("button", { name: "Catat Sterilisasi" }).count()) === 0 && /Peran Anda hanya dapat membaca logbook\./.test(await main(own.p))]);
  await own.c.close();
} catch (e) {
  report.error = String(e).slice(0, 2500);
  if (current) await (current as Page).screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => undefined);
} finally {
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  await browser.close();
}
}
