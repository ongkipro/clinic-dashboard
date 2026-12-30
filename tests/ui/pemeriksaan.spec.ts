// T-052 browser evidence (Lembar Pemeriksaan, UX-8, 19:85–90, PR-10, CLIN-004, CLIN-012) at 390/820/1180/1440 and
// 200 % text. The doctor's queue with states and a filter (filtered-empty with reset); the repeat patient's sheet
// shows two earlier visits, the photos state and the active plan in one screen (PR-10); Mulai Pemeriksaan; a BC
// fact confirmed and one corrected (CLIN-004); SOAP with a template saves; a face-map point placed by tap and
// one by the keyboard form with a dose; a second plan with an item and live prices (CLIN-012); another doctor's
// examination is read-only; Tanda Tangani with the TOTP step-up locks the sheet with version 1, the Koreksi form and
// the Riwayat versi (D-01, D-03, HYG-AUDIT-2); HYG-AUDIT-55 (0169, Pasal 30(6)): a record signed more than 2x24 h ago
// (seed.visits.lama, signed by the same doctor) shows Tambah Adendum instead of Koreksi, and a signed addendum appears under
// the unchanged content; a patient with three earlier allergies and today's "Tidak ada alergi"
// shows all three cautions (count in the queue, wrap-safe badges and one Keputusan alergi row named by each allergy (P20)) at 390
// and 1440 (HYG-AUDIT-15, 0149); Resep (D-06, HYG-AUDIT-8): a draft from the plan's product, a second line removed,
// signed with the TOTP step-up and shown locked, while the pharmacist's Siapkan first shows the unsigned blocker with
// "Dokter menandatangani resep di Pemeriksaan" and after the signature the item without it (needs seed.people.ph and an
// active stock item for "Serum Cerah"); the nurse has no sheet. No console error.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/pemeriksaan.spec.ts out-dir
// Seed: tests/ui/seeds/pemeriksaan.seed.ts — run: pnpm ui:run tests/ui/pemeriksaan.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pickOption, selectedValue } from "./_select.ts";
import { targets } from "./support/layout.ts";
import { hydrated, loaded } from "./support/loaded.ts";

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
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; people: Record<string, { email: string; staffId: string }>; branch: string; visits: Record<string, string>; patients?: Record<string, string> };
mkdirSync(OUT, { recursive: true });
const report: Record<string, unknown> = { layout: {}, flow: [], console: [] };
const flow = report.flow as [string, unknown][];

// A failed check records false, which the judge fails on (scripts/ui-run.sh), and its detail as a separate entry: a detail object
// in place of false passed the judge silently (HYG-AUDIT-86 review run).
const check = (name: string, pass: boolean, detail: Record<string, unknown>) => {
  flow.push([name, pass]);
  if (!pass) flow.push([`${name} (detail)`, detail]);
};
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
  check(): Promise<void>; uncheck(): Promise<void>; isChecked(): Promise<boolean>; isDisabled(): Promise<boolean>; nth(i: number): Locator; inputValue(): Promise<string>; selectOption(v: string | object): Promise<unknown>; evaluateAll<T>(f: (e: Element[]) => T): Promise<T>; allInnerTexts(): Promise<string[]>; getByText(t: string, o?: { exact?: boolean }): Locator;
  evaluate<T>(f: (e: Element) => T): Promise<T>;
  focus(): Promise<void>;
};
type Page = {
  goto(u: string): Promise<unknown>; waitForURL(u: string | RegExp, o?: { waitUntil?: "load" | "commit" }): Promise<void>; waitForTimeout(ms: number): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void>;
  getByLabel(t: string, o?: { exact?: boolean }): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string): Locator; locator(s: string): Locator; url(): string;
  evaluate<T>(f: () => T): Promise<T>; screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>; addStyleTag(o: { content: string }): Promise<unknown>;
  on(e: "console", f: (m: { type(): string; text(): string }) => void): void;
  keyboard: { press(k: string): Promise<void> };
};
let docSecret = ""; // the doctor's authenticator key, enrolled at sign-in (for the signing step-up)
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
  docSecret = secret;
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
      // A checkbox's target is its label (clicking the label toggles it; the label is 44 px high).
      // Which control is the smallest (diagnostic only; not a failure by itself).
      minEl: ctl.map((e) => ({ h: Math.round((["checkbox", "radio"].includes((e as HTMLInputElement).type) && e.closest("label") ? e.closest("label")! : e).getBoundingClientRect().height), d: `${e.tagName}.${(e.getAttribute("aria-label") || e.textContent || (e as HTMLInputElement).name || "").trim().slice(0, 30)}` }))
        .sort((a, b) => a.h - b.h).slice(0, 2).map((x) => `${x.h}:${x.d}`),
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
  // The sheet shows one of its four parts (AU-clinical-6); Simpan stands in the foot that stays in view.
  const part = async (p: Page, name: string) => {
    await p.getByRole("tab", { name: new RegExp(`^${name}`) }).click();
    await p.locator("main:visible [role=tab][aria-selected=true]").filter({ hasText: name }).waitFor();
  };
  const simpan = (p: Page) => p.locator("main:visible [data-slot=sheet-foot]").getByRole("button", { name: "Simpan", exact: true }).click();
  const main = (p: Page) => p.locator("main:visible").innerText();

  // Doctor (second factor required): the queue with states and the filter.
  const dCtx = await ctxOf("203.0.113.191");
  const d = await dCtx.newPage();
  current = d;
  d.on("console", onConsole);
  await signIn(d, seed.people.doc.email, true);
  await d.goto(`${BASE}/pemeriksaan?tampil=semua`);
  await d.getByRole("heading", { name: "Antrean Dokter", level: 1 }).waitFor();
  await d.getByRole("link", { name: /Dewi Diperiksa/ }).first().waitFor(); await loaded(d);
  const list = await main(d);
  flow.push(["queue: three patients with their state; allergy count; the examining doctor", /Sari Berulang[\s\S]*1 catatan alergi[\s\S]*Siap diperiksa/.test(list)
    && /Budi Menunggu[\s\S]*Menunggu intake/.test(list) && /Dewi Diperiksa[\s\S]*Sedang diperiksa[\s\S]*dr\. Bima/.test(list)]);
  await layouts(d, "/pemeriksaan", "antrean");
  await d.goto(`${BASE}/pemeriksaan?status=diperiksa`);
  await d.getByRole("link", { name: /Dewi Diperiksa/ }).first().waitFor();
  flow.push(["queue: the filter shows only the matching state", !(await main(d)).includes("Sari Berulang")]);
  await d.goto(`${BASE}/pemeriksaan?status=menunggu`);
  await d.getByRole("link", { name: /Budi Menunggu/ }).first().waitFor();
  await d.goto(`${BASE}/pemeriksaan`);

  // PR-10: the repeat patient's sheet, before the examination: earlier visits, photos state, active plan.
  await d.getByRole("table", { name: "Pasien hari ini" }).getByRole("link", { name: "Periksa Sari Berulang" }).click();
  await d.waitForURL(`${BASE}/pemeriksaan/${seed.visits.sari}`);
  await d.getByRole("heading", { name: "Sari Berulang", level: 1 }).waitFor();
  // The photo panel streams in under Suspense (HYG-AUDIT-43): wait for its state before reading the sheet.
  const line = d.getByRole("tab", { name: /^Peta & Foto/ });
  await line.filter({ hasText: /foto/ }).waitFor();
  const sheet = await main(d);
  flow.push(["PR-10: two earlier visits, photos state and the active plan on one screen", sheet.includes("Akne vulgaris ringan") && sheet.includes("Kontrol jerawat")
    && (/belum ada foto|\d+ foto/.test(sheet)) && sheet.includes("Rencana aktif: Program Jerawat") && sheet.includes("Serum Cerah × 2")]);
  flow.push(["header: the unverified allergy caution", /Alergi tercatat\s+Amoksisilin \(belum diverifikasi\)/.test(sheet)]);
  await d.getByRole("form", { name: "Mulai pemeriksaan Sari Berulang" }).getByRole("button", { name: "Mulai Pemeriksaan" }).click();
  await d.getByRole("form", { name: "Pemeriksaan SOAP" }).waitFor();
  await layouts(d, `/pemeriksaan/${seed.visits.sari}`, "lembar");

  // CLIN-004: confirm the medication, correct the allergy.
  await d.getByRole("form", { name: "Verifikasi Obat yang sedang dipakai" }).getByRole("button", { name: "Benar" }).click();
  await d.getByText("Ditandai benar.").waitFor();
  const af = d.getByRole("form", { name: "Keputusan alergi Amoksisilin", exact: true });
  await af.getByRole("button", { name: "Koreksi" }).click();
  await af.getByLabel("Alergi yang benar").fill("Amoksisilin dan penisilin");
  await af.getByRole("button", { name: "Simpan Koreksi" }).click();
  await d.getByText("Koreksi alergi tersimpan.").waitFor();
  await d.goto(`${BASE}/pemeriksaan/${seed.visits.sari}`);
  await d.getByRole("form", { name: "Pemeriksaan SOAP" }).waitFor();
  const verified = await main(d);
  flow.push(["CLIN-004: the BC value stays, the verification shows beside it; the caution is verified", /Alergi tercatat\s+Amoksisilin/.test(verified)
    && verified.includes("Dikoreksi: Amoksisilin dan penisilin") && verified.includes("(diverifikasi)") && /Obat yang sedang dipakai:[^\n]*Tidak ada[\s\S]*Benar/.test(verified)]);

  // SOAP with a template.
  const soap = d.getByRole("form", { name: "Pemeriksaan SOAP" });
  await soap.getByRole("group", { name: "Templat pemeriksaan" }).getByLabel("Jerawat").check();
  await pickOption(soap.getByLabel("Fitzpatrick"), "IV");
  await pickOption(soap.getByLabel("Derajat"), "sedang");
  await soap.getByLabel("Asesmen", { exact: true }).fill("Akne vulgaris sedang, kambuh");
  await soap.getByText("Tanda vital", { exact: false }).first().click(); // closed until needed
  await soap.getByLabel("Nadi").fill("82");
  await soap.getByLabel(/L70\.0/).check();
  // HYG-AUDIT-39 (REVIEW-W7-final M1/m1): a malformed free code is blocked in the browser and the unsaved SOAP stays; a valid one is saved.
  await soap.getByText("Kode lain", { exact: true }).click(); // closed until needed
  const lain = soap.getByLabel("Kode ICD-10 lain");
  await lain.fill("L70.0, jerawat");
  await simpan(d);
  await d.waitForTimeout(600);
  const blocked = (await d.getByText("Pemeriksaan tersimpan.").count()) === 0
    && (await soap.getByLabel("Asesmen", { exact: true }).inputValue()) === "Akne vulgaris sedang, kambuh";
  await lain.fill("l65.9");
  await simpan(d);
  await d.getByText("Pemeriksaan tersimpan.").waitFor();
  // Review R3: on the same page the saved picks stay after the save. A controlled picker took Radix Select's own reset (to its mount
  // value, no template here) as a pick: the template fields vanished and the sign stayed held.
  await d.waitForTimeout(200);
  const afterSave = { template: await soap.getByRole("group", { name: "Templat pemeriksaan" }).getByLabel("Jerawat").isChecked(), fitzpatrick: await selectedValue(soap.getByLabel("Fitzpatrick")),
    unsaved: await d.getByText(/belum disimpan/).count() };
  check("HYG-AUDIT-86 review: after a save the template and its picks stay as saved on the page, with nothing left unsaved",
    afterSave.template && afterSave.fitzpatrick === "IV" && afterSave.unsaved === 0, afterSave);
  await d.goto(`${BASE}/pemeriksaan/${seed.visits.sari}`);
  await d.getByRole("form", { name: "Pemeriksaan SOAP" }).waitFor();
  const s2 = d.getByRole("form", { name: "Pemeriksaan SOAP" });
  flow.push(["SOAP: template value, assessment, vital and code are kept", (await selectedValue(s2.getByLabel("Fitzpatrick"))) === "IV"
    && (await s2.getByLabel("Asesmen", { exact: true }).inputValue()) === "Akne vulgaris sedang, kambuh" && (await s2.getByLabel(/L70\.0/).isChecked())]);
  flow.push(["ICD-10 lain: a malformed code is blocked before submit (SOAP kept); l65.9 is saved as L65.9", blocked
    && (await s2.getByLabel("Kode ICD-10 lain").inputValue()) === "L65.9"]);

  // Face map: a tap places a point; the keyboard form adds a tindakan point with a dose.
  await part(d, "Peta & Foto");
  const map = d.getByRole("img", { name: /Peta Wajah depan/ });
  await map.click();
  const mf = d.getByRole("form", { name: "Tambah titik" });
  const tapped = (await mf.getByLabel("Posisi dari kiri").inputValue()) !== "";
  await mf.getByLabel("Keterangan titik").fill("Papul pipi kanan");
  await mf.getByRole("button", { name: "Tambah Titik" }).click();
  await d.getByText("Titik tersimpan.").waitFor();
  const mf2 = d.getByRole("form", { name: "Tambah titik" });
  await mf2.getByLabel("Keterangan titik").fill("Dahi");
  await d.waitForTimeout(1700); // a button rests while its result stands (layer-press.ts)
  await mf2.getByRole("button", { name: "Tambah Titik" }).click(); // no point chosen: the folded position opens and takes the focus
  await mf2.getByLabel("Posisi dari kiri").waitFor();
  // the focus follows a frame after the field unfolds
  let unfolded = false;
  for (let i = 0; i < 20 && !unfolded; i++) { unfolded = await mf2.getByLabel("Posisi dari kiri").evaluate((el: HTMLElement) => el === document.activeElement); if (!unfolded) await d.waitForTimeout(50); }
  await mf2.getByLabel("Posisi dari kiri").fill("500");
  await mf2.getByLabel("Posisi dari atas").fill("300");
  await pickOption(mf2.getByRole("radiogroup", { name: "Jenis titik" }), "tindakan");
  await mf2.getByLabel("Keterangan titik").fill("Dahi");
  await mf2.getByLabel("Dosis titik").fill("0,5");
  await pickOption(mf2.getByLabel("Satuan"), "ml");
  await mf2.getByRole("button", { name: "Tambah Titik" }).click();
  // The first point's "Titik tersimpan." may still be on screen: wait for the map itself to count the second point before reloading.
  await d.getByRole("img", { name: /Peta Wajah depan: 2 titik/ }).waitFor();
  await d.goto(`${BASE}/pemeriksaan/${seed.visits.sari}?bagian=peta-foto`);
  await d.getByRole("img", { name: /Peta Wajah depan: 2 titik/ }).waitFor();
  // From the map to the plan: a point added later changes the proposed dose of the open form, never the one typed over that total.
  const total = d.getByRole("region", { name: "Dari peta ke rencana" });
  await total.getByText("Masukkan ke rencana").first().click();
  const doses = [await total.getByLabel("Dosis (opsional)").first().inputValue()];
  const mf3 = d.getByRole("form", { name: "Tambah titik" });
  await pickOption(mf3.getByRole("radiogroup", { name: "Jenis titik" }), "tindakan");
  await mf3.getByLabel("Keterangan titik").fill("Pipi");
  await mf3.getByLabel("Dosis titik").fill("0,5");
  await pickOption(mf3.getByLabel("Satuan"), "ml");
  await d.getByRole("img", { name: /Peta Wajah depan: 2 titik/ }).click({ position: { x: 90, y: 90 } });
  await mf3.getByRole("button", { name: "Tambah Titik" }).click();
  await d.getByRole("img", { name: /Peta Wajah depan: 3 titik/ }).waitFor();
  doses.push(await total.getByLabel("Dosis (opsional)").first().inputValue());
  flow.push(["the dose proposed for the plan follows the points of the map", doses[0] === "0,5" && doses[1] === "1"]);
  const marks = await d.locator("main:visible table").first().innerText();
  flow.push(["face map: a tapped point, a save without a point that asks for one, and a keyboard point with a dose per point", tapped && unfolded && marks.includes("Papul pipi kanan") && /Dahi[\s\S]*0,5 ml/.test(marks)]);
  await d.screenshot({ path: `${OUT}/peta-1440.png`, fullPage: true });

  // CLIN-012: a second plan in parallel with an item; live prices; Tanda Tangani disabled with its reason.
  const np = d.getByRole("form", { name: "Rencana baru" });
  await np.getByLabel("Nama rencana").fill("Program Flek");
  await np.getByLabel("Kondisi").fill("Melasma ringan");
  await np.getByRole("button", { name: "Buat Rencana" }).click();
  await d.getByText("Rencana dibuat.", { exact: true }).waitFor();
  await d.goto(`${BASE}/pemeriksaan/${seed.visits.sari}`);
  const flek = d.getByRole("region", { name: "Program Flek" });
  await flek.waitFor();
  await flek.getByText("Tambah item").click();
  const add = flek.getByRole("form", { name: "Tambah item rencana" });
  await pickOption(add.getByLabel("Item katalog"), { label: "Toner Lembut" });
  await add.getByLabel("Jumlah").fill("3");
  await add.getByRole("button", { name: "Tambah ke Rencana" }).click();
  await d.getByText("Item ditambahkan.").waitFor();
  await d.goto(`${BASE}/pemeriksaan/${seed.visits.sari}`);
  await d.getByRole("region", { name: "Program Flek" }).waitFor();
  const plans = await d.getByRole("complementary", { name: "Rencana Perawatan" }).innerText();
  flow.push(["CLIN-012: two plans side by side with their own items and live totals", plans.includes("Program Jerawat") && plans.includes("Program Flek")
    && /Toner Lembut × 3\s*Rp\s?300\.000/.test(plans) && /Rp\s?850\.000/.test(plans)]);
  // AU-clinical-6: the plan stays beside every part, and the way to the signature stays in view, with what is still missing.
  const foot = d.locator("main:visible [data-slot=sheet-foot]");
  const inView = async () => { const b = await foot.boundingBox(); return !!b && b.y + b.height <= 901 && b.y >= 0; };
  const stays: boolean[] = [];
  for (const name of ["Pemeriksaan", "Peta & Foto", "Resep & Rutinitas", "Tanda Tangan"]) {
    await part(d, name);
    await d.evaluate(() => window.scrollTo(0, 0));
    // on the last part the foot stands at its end: over it, it would cover the code and the button to sign (A10-09)
    const place = await foot.evaluate((e: Element) => getComputedStyle(e).position);
    stays.push(name === "Tanda Tangan" ? place === "static" : await inView(), await d.getByRole("complementary", { name: "Rencana Perawatan" }).isVisible());
  }
  flow.push(["AU-clinical-6: 1440, plan beside each of the four parts, foot in view on three and at the end of the one to sign", stays.every(Boolean)]);
  const signForm = d.getByRole("form", { name: "Tanda tangani pemeriksaan" });
  flow.push(["Tanda Tangani asks for the authenticator code (D-01)", (await signForm.getByLabel("Kode autentikator").count()) === 1
    && (await signForm.getByRole("button", { name: "Tanda Tangani" }).count()) === 1]);
  await d.screenshot({ path: `${OUT}/rencana-1440.png`, fullPage: true });
  // Compact: the Riwayat disclosure keeps a typed SOAP edit.
  await d.setViewportSize({ width: 390, height: 900 });
  await d.goto(`${BASE}/pemeriksaan/${seed.visits.sari}`);
  await d.getByRole("form", { name: "Pemeriksaan SOAP" }).waitFor();
  await d.getByLabel("Subjektif").fill("Gatal ringan");
  await d.getByText(/Riwayat \(2 kunjungan\)/).click();
  flow.push(["compact: the Riwayat disclosure opens and the typed text is kept", (await d.getByLabel("Subjektif").inputValue()) === "Gatal ringan" && (await main(d)).includes("Akne vulgaris ringan")]);
  flow.push(["AU-clinical-6: 390, the foot with Simpan and Tanda Tangani is in view", await inView()]);
  await d.screenshot({ path: `${OUT}/riwayat-390.png`, fullPage: true });
  await d.setViewportSize({ width: 1440, height: 900 });
  // Another doctor's examination: read-only.
  await d.goto(`${BASE}/pemeriksaan/${seed.visits.dewi}`);
  await d.getByRole("heading", { name: "Dewi Diperiksa", level: 1 }).waitFor();
  flow.push(["another doctor's examination is read-only", (await main(d)).includes("Diperiksa dr. Bima") && (await d.getByRole("form", { name: "Pemeriksaan SOAP" }).count()) === 0]);
  // Rule 110 (P20): she takes it over with a reason, after a question that names both; the first doctor's draft stays readable as a copy.
  {
    await d.getByText("Ambil alih pemeriksaan", { exact: true }).click();
    const take = d.getByRole("form", { name: "Ambil alih pemeriksaan" });
    await take.getByLabel("Alasan diambil alih").fill("Dokter pertama dipanggil darurat");
    await take.getByLabel("Usaha menghubungi dokter pertama").fill("Ditelepon 2 kali, tidak diangkat");
    await take.getByRole("button", { name: "Ambil Alih", exact: true }).click();
    const question = await take.getByRole("alert").innerText();
    await take.getByRole("button", { name: "Ya, Ambil Alih" }).click();
    await d.getByRole("form", { name: "Pemeriksaan SOAP" }).waitFor();
    const x = await main(d);
    check("rule 110: taking over asks with both names, opens an empty sheet of the new doctor and keeps the first doctor's copy",
      question.includes("Dewi Diperiksa") && question.includes("dr. Bima") && x.includes("Diambil alih dr. Ayu dari dr. Bima")
        && (await d.getByRole("form", { name: "Pemeriksaan SOAP" }).getByLabel("Asesmen", { exact: true }).inputValue()) === "", { question });
    await layouts(d, `/pemeriksaan/${seed.visits.dewi}`, "ambil-alih");
  }
  // D-01: the author signs with a current code; the sheet locks with version 1. D-03: Koreksi and Riwayat versi.
  await d.goto(`${BASE}/pemeriksaan/${seed.visits.sari}`);
  await part(d, "Tanda Tangan");
  const sf = d.getByRole("form", { name: "Tanda tangani pemeriksaan" });
  await sf.waitFor();
  // HYG-AUDIT-86 (UIA-01): signing signs the stored draft, so typed SOAP text holds Tanda Tangani until it is saved (the reason named,
  // aria-disabled, a keyboard submit cancelled) and leaving asks first (a beforeunload listener that cancels); the Simpan Pemeriksaan
  // beside the sign saves the SOAP form and releases it.
  const leavingAsks = () => d.evaluate(() => { const e = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
  const signBtn = sf.getByRole("button", { name: "Tanda Tangani", exact: true });
  const cleanBefore = !(await leavingAsks()) && (await sf.getByText(/belum disimpan/).count()) === 0;
  // A picker change alone counts too (FormSelect sets a hidden input without input or change events).
  await part(d, "Pemeriksaan");
  await pickOption(d.getByRole("form", { name: "Pemeriksaan SOAP" }).getByLabel("Derajat"), "berat");
  await part(d, "Tanda Tangan");
  await d.waitForTimeout(200);
  const heldByPicker = (await sf.getByText(/Ada perubahan yang belum disimpan/).count()) === 1;
  await part(d, "Pemeriksaan");
  await d.getByLabel("Subjektif").fill("Gatal ringan sejak seminggu");
  await part(d, "Tanda Tangan");
  const held = (await sf.getByText(/Ada perubahan yang belum disimpan/).count()) === 1 && (await signBtn.getAttribute("aria-disabled")) === "true"
    && (await leavingAsks());
  await signBtn.focus();
  await d.keyboard.press("Enter");
  await d.waitForTimeout(800);
  const notSigned = (await d.locator("form[aria-label='Pemeriksaan SOAP']").count()) === 1 && (await d.getByText(/Ditandatangani · versi 1/).count()) === 0;
  await sf.getByRole("button", { name: "Simpan Pemeriksaan" }).click();
  await d.locator("main:visible form[aria-label='Pemeriksaan SOAP']").getByText("Pemeriksaan tersimpan.").waitFor({ state: "attached" }); // its part is closed now
  await d.getByText("Semua tersimpan. Siap ditandatangani.").waitFor(); // what the doctor sees: the foot
  const released = (await sf.getByText(/belum disimpan/).count()) === 0 && (await signBtn.getAttribute("aria-disabled")) !== "true" && !(await leavingAsks());
  // The reset React applies after the save keeps the saved pick: FormSelect follows the refreshed default, not the one it captured.
  const pickerKept = (await d.locator("form[aria-label='Pemeriksaan SOAP']").locator('input[type="hidden"][name="tv_derajat"]').inputValue()) === "berat";
  check("HYG-AUDIT-86: typed SOAP holds Tanda Tangani (reason, aria-disabled, Enter cancelled, leaving asks); Simpan beside it saves and releases it",
    cleanBefore && heldByPicker && held && notSigned && released && pickerKept, { cleanBefore, heldByPicker, held, notSigned, released, pickerKept });
  // Review R1: a page shown again from the router cache (Back) reconnects its effects; text typed before leaving stays held.
  await part(d, "Pemeriksaan");
  await soap.getByLabel("Objektif").fill("Papul eritem pipi kanan");
  let asked = "";
  d.once("dialog", (q: { message(): string; accept(): Promise<void> }) => { asked = q.message(); void q.accept(); }); // a link away from unsaved text asks (components/ui/unsaved.ts)
  await d.locator("main:visible [data-slot=page-back]").click(); // "‹ Antrean Dokter" above the title (UX4D-05)
  await d.waitForURL((u: URL) => u.pathname === "/pemeriksaan");
  check("a link away from unsaved text asks first", asked === "Perubahan belum disimpan. Tetap pindah halaman?", { asked });
  await d.goBack();
  await soap.waitFor();
  // The fields not typed since the save must show what was stored, at once and later: a page shown again with an older copy of the
  // record would let the next save write the older values back.
  const shownBack = async () => ({
    subjektif: await soap.getByLabel("Subjektif").inputValue(),
    derajat: await soap.locator('input[type="hidden"][name="tv_derajat"]').inputValue(),
  });
  const backAt0 = await shownBack();
  await d.waitForTimeout(300);
  const keptOnBack = (await soap.getByLabel("Objektif").inputValue()) === "Papul eritem pipi kanan";
  await part(d, "Tanda Tangan");
  const heldOnBack = (await sf.getByText(/Ada perubahan yang belum disimpan/).count()) === 1 && (await signBtn.getAttribute("aria-disabled")) === "true";
  check("HYG-AUDIT-86 review: back to the sheet, the text typed before leaving is still there and still holds Tanda Tangani",
    keptOnBack && heldOnBack, { keptOnBack, heldOnBack });
  await part(d, "Pemeriksaan");
  await d.waitForTimeout(2000);
  const backAt2 = await shownBack();
  check("HYG-AUDIT-86 review: back to the sheet, the fields not typed since the save show what was stored (Subjektif, Derajat berat)",
    [backAt0, backAt2].every((b) => b.subjektif === "Gatal ringan sejak seminggu" && b.derajat === "berat"), { backAt0, backAt2 });
  // Review R2: a refused save keeps what was typed, keeps the sign held and says why beside it; the save after it releases the sign
  // and moves focus to the code field (review R5).
  if (!(await soap.getByLabel("Suhu").isVisible())) await soap.getByText("Tanda vital").first().click();
  await soap.getByLabel("Suhu").fill("365");
  await part(d, "Tanda Tangan");
  await sf.getByRole("button", { name: "Simpan Pemeriksaan" }).click();
  await sf.getByText("Suhu diisi dalam °C dengan satu desimal. Contoh: 36,5.").waitFor();
  await part(d, "Pemeriksaan");
  const onRefusal = {
    objektif: await soap.getByLabel("Objektif").inputValue(),
    suhu: await soap.getByLabel("Suhu").inputValue(),
    derajat: await soap.locator('input[type="hidden"][name="tv_derajat"]').inputValue(),
  };
  const keptOnRefusal = onRefusal.objektif === "Papul eritem pipi kanan" && onRefusal.suhu === "365" && onRefusal.derajat === "berat";
  await part(d, "Tanda Tangan");
  const heldOnRefusal = (await signBtn.getAttribute("aria-disabled")) === "true" && (await leavingAsks());
  await part(d, "Pemeriksaan");
  await soap.getByLabel("Suhu").fill("36,5");
  await part(d, "Tanda Tangan");
  await sf.getByRole("button", { name: "Simpan Pemeriksaan" }).click();
  await d.locator("main:visible form[aria-label='Pemeriksaan SOAP']").getByText("Pemeriksaan tersimpan.").waitFor({ state: "attached" });
  await d.waitForTimeout(200);
  const releasedAgain = (await sf.getByText(/belum disimpan/).count()) === 0 && (await signBtn.getAttribute("aria-disabled")) !== "true";
  // The save after Back keeps the stored Derajat: Radix Select's own reset to its mount value ("sedang") no longer wins (FormSelect).
  const derajatSaved = await d.locator("form[aria-label='Pemeriksaan SOAP']").locator('input[type="hidden"][name="tv_derajat"]').inputValue();
  const focusOnCode = await d.evaluate(() => (document.activeElement as HTMLInputElement | null)?.name === "totp_code");
  check("HYG-AUDIT-86 review: a refused save keeps the typed text and the hold, with the refusal beside the sign; the next save releases it and focuses the code",
    keptOnRefusal && heldOnRefusal && releasedAgain && derajatSaved === "berat" && focusOnCode,
    { onRefusal, heldOnRefusal, releasedAgain, derajatSaved, focusOnCode });
  await d.waitForTimeout(31_000); // a new 30-second TOTP window (the enrolment code is not accepted twice)
  // HYG-AUDIT-90: a save from a second tab makes this page stale: Tanda Tangani is refused with the reason, and signs after a reload.
  // Another action in this tab first (Koreksi on an intake fact, verified above) refreshes the page, but the SOAP form still shows the older text.
  // Reloaded before that: a textarea keeps the text it was loaded with until the form is reset (after this tab's own save it would follow).
  await d.goto(`${BASE}/pemeriksaan/${seed.visits.sari}`);
  await soap.waitFor();
  const tab = await dCtx.newPage();
  await tab.goto(`${BASE}/pemeriksaan/${seed.visits.sari}`);
  const tabSoap = tab.getByRole("form", { name: "Pemeriksaan SOAP" });
  await tabSoap.waitFor(); await hydrated(tab, 'textarea[name="subjective"]'); // before that, fill() loses its selection to React and puts the new text before the old one
  await tabSoap.getByLabel("Subjektif").fill("Gatal ringan sejak seminggu, dari tab lain");
  await simpan(tab);
  await tabSoap.getByText("Pemeriksaan tersimpan.").waitFor();
  await tab.close();
  const vf = d.getByRole("form", { name: "Verifikasi Obat yang sedang dipakai" });
  await vf.getByRole("button", { name: "Koreksi" }).click();
  await vf.getByRole("button", { name: "Simpan Koreksi" }).click(); // the same value once more
  await d.getByText("Koreksi tersimpan.", { exact: true }).waitFor(); // not response.finished(): that has no time limit, and one nightly run waited there until it was stopped
  await d.waitForTimeout(500);
  const stillOlder = (await soap.getByLabel("Subjektif").inputValue()) === "Gatal ringan sejak seminggu";
  await part(d, "Tanda Tangan");
  const olderText = stillOlder && (await signBtn.getAttribute("aria-disabled")) !== "true";
  await sf.getByLabel("Kode autentikator").fill(totp(docSecret));
  await sf.getByRole("button", { name: "Tanda Tangani" }).click();
  await sf.getByText("Isi berubah sejak halaman ini dibuka. Muat ulang untuk melihat versi terbaru.").waitFor();
  const staleHeld = (await d.getByText(/Ditandatangani · versi 1/).count()) === 0;
  await d.goto(`${BASE}/pemeriksaan/${seed.visits.sari}`);
  await soap.waitFor();
  const newer = await soap.getByLabel("Subjektif").inputValue();
  const reloaded = newer === "Gatal ringan sejak seminggu, dari tab lain";
  check("HYG-AUDIT-90: a page made stale by a second tab cannot sign, also after another action refreshed it; a reload shows the newer text",
    olderText && staleHeld && reloaded, { olderText, staleHeld, reloaded, newer });
  // This page's own save moves the version it posts: the sign below needs no reload.
  await soap.getByLabel("Catatan rencana").fill("Kontrol dua minggu");
  await part(d, "Tanda Tangan");
  await sf.getByRole("button", { name: "Simpan Pemeriksaan" }).click();
  await d.locator("main:visible form[aria-label='Pemeriksaan SOAP']").getByText("Pemeriksaan tersimpan.").waitFor({ state: "attached" });
  await d.waitForTimeout(31_000); // that code is used
  await sf.getByLabel("Kode autentikator").fill(totp(docSecret));
  await sf.getByRole("button", { name: "Tanda Tangani" }).click();
  // The revalidated sheet unmounts the sign form (and its "ditandatangani dan terkunci" status): wait for the locked badge.
  await d.getByText(/Ditandatangani · versi 1/).filter({ visible: true }).first().waitFor();
  await d.goto(`${BASE}/pemeriksaan/${seed.visits.sari}`);
  await part(d, "Tanda Tangan");
  await d.getByText(/Ditandatangani · versi 1/).filter({ visible: true }).first().waitFor();
  const lastPart = await main(d);
  await part(d, "Pemeriksaan");
  const locked = `${lastPart}\n${await main(d)}`;
  flow.push(["HYG-AUDIT-86: the signed version holds the SOAP text saved from beside the sign", locked.includes("Gatal ringan sejak seminggu, dari tab lain") && locked.includes("Kontrol dua minggu")]);
  flow.push(["D-01: signed, locked with version 1; no SOAP form; what the treatments still wait for, by name", locked.includes("Ditandatangani · versi 1")
    && (await d.getByRole("form", { name: "Pemeriksaan SOAP" }).count()) === 0 && /Tindakan belum dapat dimulai\. Yang masih kurang:\s+Facial Hidrasi\s+\S/.test(locked) // the room's treatment; Serum Cerah is the pharmacy's
    && !/Yang masih kurang:[\s\S]*Serum Cerah/.test(await d.getByRole("group", { name: "Kesiapan tindakan" }).innerText())]);
  await part(d, "Tanda Tangan");
  await d.getByText("Koreksi rekam medis").click();
  const kf = d.getByRole("form", { name: "Koreksi rekam medis" });
  await kf.getByLabel("Asesmen").fill("Akne vulgaris sedang");
  await kf.getByLabel("Alasan koreksi").fill("Derajat akne salah tulis");
  await kf.getByRole("button", { name: "Simpan Koreksi" }).click();
  await d.getByText(/Ditandatangani · versi 2/).filter({ visible: true }).first().waitFor(); // the persisted state, not the transient status
  await d.goto(`${BASE}/pemeriksaan/${seed.visits.sari}?bagian=tanda-tangan`);
  await d.getByText(/Ditandatangani · versi 2/).filter({ visible: true }).first().waitFor();
  const versions = await d.getByRole("region", { name: "Riwayat versi" }).innerText();
  flow.push(["D-03: version 2 with its reason; version 1 kept in Riwayat versi", /Versi 2 · koreksi[\s\S]*Versi 1 · asli/.test(versions)]);
  // HYG-AUDIT-55 (0169, Pasal 30(6)): a record signed 50 h ago (seed.visits.lama, dr. Ayu) has no Koreksi; Tambah Adendum with the
  // Pasal 30 copy; the addendum signs with a current TOTP code and shows under the unchanged record, on the patient profile and
  // in the Salinan Rekam Medis PDF; layouts at 390/820/1180/1440 and 200 % before and after.
  if (seed.visits.lama && seed.patients?.lama) {
    const LAMA = `/pemeriksaan/${seed.visits.lama}?bagian=tanda-tangan`;
    await d.goto(`${BASE}${LAMA}`);
    await d.getByText(/Ditandatangani · versi 1/).filter({ visible: true }).first().waitFor();
    const lateSheet = await main(d);
    flow.push(["HYG-AUDIT-55: past 2x24 h no Koreksi form; Tambah Adendum offered; the next-step copy names the 2x24 h rule",
      (await d.getByText("Koreksi rekam medis").count()) === 0 && (await d.getByRole("form", { name: "Koreksi rekam medis" }).count()) === 0
      && (await d.locator("summary", { hasText: "Tambah Adendum" }).count()) === 1 && !lateSheet.includes("Adendum 1")
      && lateSheet.includes("perubahan lewat koreksi dalam 2×24 jam, setelah itu lewat adendum")]);
    await layouts(d, LAMA, "lama");
    await d.locator("summary", { hasText: "Tambah Adendum" }).click();
    const af2 = d.getByRole("form", { name: "Tambah adendum" });
    await af2.waitFor();
    const opened = await main(d);
    flow.push(["HYG-AUDIT-55: the Tambah Adendum panel carries the Pasal 30 copy (content cannot be changed; the original stays)",
      opened.includes("Sudah lewat 2×24 jam sejak ditandatangani, jadi isi klinis tidak dapat diubah (Permenkes 24/2022 Pasal 30)")
      && opened.includes("Isi aslinya tidak berubah")]);
    await d.setViewportSize({ width: 390, height: 900 });
    await measure(d, "lama-form-390", "lama-form-390");
    await d.setViewportSize({ width: 1440, height: 900 });
    await af2.getByLabel("Isi adendum").fill("Kode diagnosis yang tepat L70.1; asesmen tetap.");
    await af2.getByLabel("Alasan adendum").fill("Kode ICD-10 keliru");
    // A wrong code is refused and keeps the typed text; then a current code from a fresh 30-second window signs it.
    await af2.getByLabel("Kode autentikator").fill("000000");
    await d.waitForTimeout(500); // the button comes where the fold was pressed: within 450 ms that is a double press and is held (ui/layer-press.ts)
    await af2.getByRole("button", { name: "Tambah Adendum" }).click();
    await af2.getByRole("button", { name: "Ya, Tambah Adendum" }).click();
    await af2.getByText("Masukkan kode autentikator 6 digit yang masih berlaku.").waitFor();
    flow.push(["HYG-AUDIT-55: a wrong TOTP code is refused, the typed addendum kept, nothing written",
      (await af2.getByLabel("Isi adendum").inputValue()) === "Kode diagnosis yang tepat L70.1; asesmen tetap." && (await d.getByRole("region", { name: "Adendum" }).count()) === 0]);
    await d.waitForTimeout(31_000); // a new TOTP window: the signing code above is not accepted twice
    await af2.getByLabel("Kode autentikator").fill(totp(docSecret));
    await af2.getByRole("button", { name: "Tambah Adendum" }).click();
    const ask = await af2.getByRole("alert").filter({ hasText: "Adendum tersimpan permanen" }).innerText();
    await af2.getByRole("button", { name: "Ya, Tambah Adendum" }).click();
    await part(d, "Pemeriksaan"); // the addenda stand under the record itself
    await d.getByRole("region", { name: "Adendum" }).waitFor();
    flow.push(["HYG-AUDIT-55: the first press only asks (permanent, cannot be changed or removed)", ask.includes("tidak dapat diubah atau dihapus")]);
    await d.goto(`${BASE}/pemeriksaan/${seed.visits.lama}`);
    await d.getByRole("region", { name: "Adendum" }).waitFor();
    const withAddendum = await d.getByRole("region", { name: "Adendum" }).innerText();
    const after = await main(d);
    flow.push(["HYG-AUDIT-55: the signed addendum shows under the record (author, reason, signature); the record stays version 1 with its assessment",
      withAddendum.includes("Adendum 1 · dr. Ayu") && withAddendum.includes("Kode diagnosis yang tepat L70.1; asesmen tetap.")
      && withAddendum.includes("Alasan: Kode ICD-10 keliru · ditandatangani") && after.includes("Ditandatangani · versi 1")
      && after.includes("Bekas jerawat atrofik ringan") && after.indexOf("Bekas jerawat atrofik ringan") < after.indexOf("Adendum 1")]);
    await layouts(d, LAMA, "adendum");
    // The patient profile (Rekam Medis summary) and the Salinan Rekam Medis PDF (the form's own POST, as its submit sends it).
    const PROFIL = `/pasien/${seed.patients.lama}?bagian=rekam-medis`;
    await d.goto(`${BASE}${PROFIL}`);
    await d.getByRole("heading", { name: "Laila Rekam Lama", level: 1 }).waitFor();
    const profil = await main(d);
    flow.push(["HYG-AUDIT-55: the patient profile shows the addendum after the record summary", profil.includes("Adendum 1")
      && profil.includes("Kode diagnosis yang tepat L70.1; asesmen tetap.") && profil.indexOf("Bekas jerawat atrofik ringan") < profil.indexOf("Adendum 1")]);
    const copy = d.getByRole("form", { name: "Salinan rekam medis" });
    await copy.getByLabel("Alasan permintaan").fill("Permintaan pasien untuk arsip pribadi");
    const pdf = await d.evaluate(async () => {
      const f = document.querySelector('form[aria-label="Salinan rekam medis"]') as HTMLFormElement;
      const res = await fetch(f.getAttribute("action")!, { method: "POST", body: new FormData(f) });
      const bytes = new Uint8Array(await res.arrayBuffer());
      return { status: res.status, type: res.headers.get("content-type"), text: Array.from(bytes, (b) => String.fromCharCode(b)).join("") };
    });
    writeFileSync(`${OUT}/salinan-lama.pdf`, Buffer.from(pdf.text, "latin1"));
    flow.push(["HYG-AUDIT-55: the Salinan Rekam Medis PDF prints the addendum after the signed content", pdf.status === 200 && pdf.text.startsWith("%PDF-")
      && pdf.text.includes("Adendum 1 - dr. Ayu") && pdf.text.includes("Kode diagnosis yang tepat L70.1; asesmen tetap.")
      && pdf.text.indexOf("Bekas jerawat atrofik ringan") < pdf.text.indexOf("Adendum 1")]);
  } else flow.push(["HYG-AUDIT-55 addendum check skipped: seed.visits.lama / patients.lama missing (a visit signed > 48 h ago by this doctor)", false]);
  await layouts(d, `/pemeriksaan/${seed.visits.sari}`, "tertanda");

  // D-06 (HYG-AUDIT-8): Resep on the sheet, signed with the same step-up; the pharmacist sees it in Siapkan.
  await d.goto(`${BASE}/pemeriksaan/${seed.visits.sari}?bagian=resep`);
  const resep = d.getByRole("region", { name: "Resep", exact: true });
  await resep.getByRole("form", { name: "Buat resep" }).getByRole("button", { name: "Buat Resep" }).click();
  await resep.getByRole("form", { name: "Tambah obat ke resep" }).waitFor();
  const addRx = async (label: string, qty: string, dose: string, freq: string) => {
    const f = resep.getByRole("form", { name: "Tambah obat ke resep" });
    await pickOption(f.getByLabel("Obat", { exact: true }), { label });
    await f.getByLabel("Jumlah").fill(qty);
    await f.getByLabel("Dosis").fill(dose);
    await f.getByLabel("Frekuensi").fill(freq);
    await pickOption(f.getByRole("radiogroup", { name: "Dioles atau diminum?" }), { label: "Dioles" }); // 0557: asked for what is no cosmetic
    await f.getByRole("button", { name: "Tambah ke Resep" }).click();
    await resep.getByRole("list", { name: "Obat dalam resep" }).getByText(new RegExp(`^${label.replace(/ \(dari rencana\)$/, "")} ·`)).waitFor();
  };
  await addRx("Serum Cerah (dari rencana)", "1", "1 pump", "2 × sehari, malam hari");
  await addRx("Toner Lembut (dari rencana)", "1", "Oles tipis", "pagi hari"); // also in the seed plan (stage 2)
  await resep.getByRole("button", { name: "Hapus Toner Lembut dari resep" }).click();
  // The row's own remove form unmounts with the row, so its "Obat dihapus dari resep." never renders; wait for the row to go.
  await resep.getByRole("button", { name: "Hapus Toner Lembut dari resep" }).waitFor({ state: "detached" });
  const draftRx = await resep.innerText();
  flow.push(["D-06: a draft with the plan's product, dose and frequency as the signa; the removed line is gone", draftRx.includes("Draf resep")
    && /Serum Cerah · 1 [^\n]*\n[\s\S]*1 pump, 2 × sehari, malam hari/.test(draftRx) && !draftRx.includes("Toner Lembut ·")
    && (await resep.getByRole("form", { name: "Tanda tangani resep" }).getByLabel("Kode autentikator").count()) === 1]);
  // The pharmacist (no second factor needed) before the signature: the blocker and who unblocks it.
  const phCtx = seed.people.ph ? await ctxOf("203.0.113.193") : null;
  const ph = phCtx ? await phCtx.newPage() : null;
  if (ph) {
    ph.on("console", onConsole);
    await signIn(ph, seed.people.ph.email, false);
    await ph.goto(`${BASE}/apotek/siapkan`);
    await ph.getByRole("heading", { name: "Siapkan", level: 1 }).waitFor(); await loaded(ph);
    const before = await main(ph);
    flow.push(["Siapkan before the signature: Resep belum ditandatangani with Dokter menandatangani resep di Pemeriksaan", before.includes("Resep belum ditandatangani: Serum Cerah")
      && before.includes("Dokter menandatangani resep di Pemeriksaan")]);
  } else flow.push(["Siapkan check skipped: seed.people.ph missing", false]);
  await d.waitForTimeout(31_000); // a new TOTP window: the code used for the examination is not accepted twice
  const rs = resep.getByRole("form", { name: "Tanda tangani resep" });
  await rs.getByLabel("Kode autentikator").fill(totp(docSecret));
  await rs.getByRole("button", { name: "Tanda Tangani" }).click();
  await d.getByText(/Ditandatangani · .* · berlaku sampai/).first().waitFor();
  await d.goto(`${BASE}/pemeriksaan/${seed.visits.sari}?bagian=resep`);
  await d.getByText(/Ditandatangani · .* · berlaku sampai/).first().waitFor();
  const signedRx = await d.getByRole("region", { name: "Resep", exact: true }).innerText();
  flow.push(["D-06: signed, locked: no add, remove or sign form; the line queued for the pharmacy", /Serum Cerah · 1/.test(signedRx)
    && signedRx.includes("Apotek: menunggu disiapkan") && (await d.getByRole("form", { name: "Tambah obat ke resep" }).count()) === 0
    && (await d.getByRole("form", { name: "Tanda tangani resep" }).count()) === 0 && (await d.getByRole("button", { name: /dari resep$/ }).count()) === 0]);
  for (const w of [390, 1440]) {
    await d.setViewportSize({ width: w, height: 900 });
    await d.goto(`${BASE}/pemeriksaan/${seed.visits.sari}?bagian=resep`);
    await d.getByText(/Ditandatangani · .* · berlaku sampai/).first().waitFor();
    await measure(d, `resep-${w}`, `resep-${w}`);
  }
  await d.setViewportSize({ width: 1440, height: 900 });
  if (ph && phCtx) {
    await ph.goto(`${BASE}/apotek/siapkan`);
    await ph.getByRole("heading", { name: "Siapkan", level: 1 }).waitFor(); await loaded(ph);
    const after = await main(ph);
    flow.push(["Siapkan after the signature: Serum Cerah listed, no Resep belum ditandatangani", after.includes("Serum Cerah") && !after.includes("Resep belum ditandatangani")]);
    await phCtx.close();
  }

  // HYG-AUDIT-15 (0149): three allergies from three earlier visits, today's intake says Tidak ada alergi.
  const LIA = ["Penisilin dan turunan beta-laktam (ruam gatal seluruh tubuh)", "Lateks sarung tangan medis", "Asam salisilat konsentrasi tinggi pada peeling kimia"];
  await d.goto(`${BASE}/pemeriksaan`);
  await d.getByRole("table", { name: "Pasien hari ini" }).getByRole("link", { name: /Lia Banyak Alergi/ }).first().waitFor();
  flow.push(["HYG-AUDIT-15 queue: three allergy notes although today's answer is Tidak ada alergi", /Lia Banyak Alergi[\s\S]*3 catatan alergi/.test(await main(d))]);
  await d.goto(`${BASE}/pemeriksaan/${seed.visits.lia}`);
  await d.getByRole("form", { name: "Mulai pemeriksaan Lia Banyak Alergi" }).getByRole("button", { name: "Mulai Pemeriksaan" }).click();
  await d.getByRole("form", { name: "Pemeriksaan SOAP" }).waitFor();
  for (const w of [390, 1440]) {
    await d.setViewportSize({ width: w, height: 900 });
    await d.goto(`${BASE}/pemeriksaan/${seed.visits.lia}`);
    await d.getByRole("form", { name: "Pemeriksaan SOAP" }).waitFor();
    const bar = d.locator("main:visible [aria-label='Peringatan dan rencana aktif']");
    // Each allergy of the red box: its text, its box against the viewport, and whether its own text is clipped (scrollWidth).
    type Badge = { text: string; left: number; right: number; clipped: boolean; vw: number };
    const badges = (await bar.evaluate((el: Element) => [...el.querySelectorAll("[data-allergy=recorded] > ul:first-of-type > li")]
      .map((e) => { const r = e.getBoundingClientRect(); return { text: e.textContent ?? "", left: r.left, right: r.right, clipped: e.scrollWidth > e.clientWidth + 1, vw: innerWidth }; }))) as Badge[];
    // One verify row per allergy, named by it (so the doctor's decision lands on the allergy it says).
    let verify = 0;
    for (const a of LIA) verify += await bar.getByRole("form", { name: `Keputusan alergi ${a}`, exact: true }).count();
    const all3 = LIA.every((a) => badges.some((b: Badge) => b.text === `${a} (belum diverifikasi)`));
    const inside = badges.every((b: Badge) => b.left >= 0 && b.right <= b.vw + 1 && !b.clipped);
    const none = (await bar.innerText()).includes("Tidak ada alergi yang tercatat");
    check(`HYG-AUDIT-15 sheet ${w}: all three allergies shown, wrapped inside the viewport, one named Keputusan alergi each`,
      all3 && badges.length === 3 && inside && verify === 3 && !none, { badges, verify, none });
    await measure(d, `alergi-${w}`, `alergi-${w}`);
  }
  // Clearing an allergy asks first, and a mistaken clearing can be put back while the examination is a draft (0190).
  {
    const a = LIA[1];
    const bar = d.locator("main:visible [aria-label='Peringatan dan rencana aktif']");
    const group = bar.getByRole("form", { name: `Keputusan alergi ${a}`, exact: true });
    await group.getByRole("button", { name: "Hapus", exact: true }).click();
    await group.getByLabel(`Alasan menghapus alergi ${a}`).fill("Sudah diuji, bukan alergi"); // rule 109: a reason, one allergy at a time
    await group.getByRole("button", { name: "Hapus Alergi", exact: true }).click();
    const question = await group.getByRole("alert").innerText();
    await group.getByRole("button", { name: "Batal" }).click();
    const kept = (await bar.locator("[data-allergy=recorded] > ul").first().innerText()).includes(a);
    await group.getByRole("button", { name: "Hapus Alergi", exact: true }).click();
    await group.getByRole("button", { name: "Ya, Hapus Alergi" }).click();
    const back = bar.getByRole("button", { name: `Kembalikan alergi ${a}`, exact: true });
    await back.waitFor();
    const gone = (await group.count()) === 0;
    await back.click();
    await bar.getByText("Alergi dikembalikan.").waitFor();
    await group.waitFor();
    check("clearing an allergy asks with its name, Batal keeps it, and Kembalikan puts it back",
      question.includes(a) && question.includes("Lia Banyak Alergi") && question.includes("perawat dan apoteker") && kept && gone && (await back.count()) === 0, { question, kept, gone });
  }
  // HYG-AUDIT-86 (UIA-02): a visit without plan items says so before the sign, and Tanda Tangani asks once (signing locks the plan);
  // Batal keeps the draft.
  await part(d, "Tanda Tangan");
  const lsf = d.getByRole("form", { name: "Tanda tangani pemeriksaan" });
  const listed = (await d.getByRole("list", { name: "Sebelum menandatangani" }).innerText()).includes("Belum ada item rencana perawatan.");
  await lsf.getByRole("button", { name: "Tanda Tangani", exact: true }).click();
  const askedZero = await lsf.getByRole("alert").innerText().catch(() => "");
  await lsf.getByRole("button", { name: "Batal" }).click();
  const keptDraft = (await d.locator("form[aria-label='Pemeriksaan SOAP']").count()) === 1
    && (await lsf.getByRole("button", { name: "Tanda Tangani", exact: true }).count()) === 1;
  check("HYG-AUDIT-86: without plan items the step says so and Tanda Tangani asks once; Batal keeps the draft",
    listed && /Belum ada item rencana perawatan[\s\S]*Tetap tanda tangani\?/.test(askedZero) && keptDraft, { listed, askedZero, keptDraft });
  await d.setViewportSize({ width: 1440, height: 900 });
  await dCtx.close();

  // Nurse: no sheet (clinical readers only); the plan projection is not a page here.
  const nCtx = await ctxOf("203.0.113.192");
  const n = await nCtx.newPage();
  current = n;
  n.on("console", onConsole);
  await signIn(n, seed.people.nur.email, false); // a nurse has no second factor (PR-3)
  await n.goto(`${BASE}/pemeriksaan/${seed.visits.sari}`);
  await n.locator("main:visible").first().waitFor();
  flow.push(["nurse: the sheet answers the permission state", !(await main(n)).includes("Amoksisilin")]);
  await nCtx.close();
} catch (e) {
  report.error = String(e).slice(0, 2500);
  if (current) await current.screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => undefined);
} finally {
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  await browser.close();
}
}
