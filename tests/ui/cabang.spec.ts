// T-036 browser evidence (UX-2, PR-2) at 390/820/1180/1440 and 200 % text. Done when: the branch master
// is saved and audited, and this browser check passes. The Owner sees the branch list with the SET-46
// badge, opens Kemang (tabs ?bagian=; a section shows its facts and Ubah opens its form), saves Identitas, Jam Buka (with a midday break), a closure for today, a room and
// a device, Layanan Tersedia and Izin; the SATUSEHAT banner clears once the licence data is complete; a
// bad WhatsApp number is refused with its copy and the field keeps the value; the Owner adds a branch;
// the Manager reaches Jam through the menu link, edits hours and rooms at Kemang, reads the rest and
// does not find Makassar; the Pengaturan links (SET-2, SET-3, SET-46) lead to the branch pages.
// No console error.
// Seed: tests/ui/seeds/cabang.seed.ts — run: pnpm ui:run tests/ui/cabang.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pickOption } from "./_select.ts";
import { targetBad, targets } from "./support/layout.ts";
import { loaded } from "./support/loaded.ts";

// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/cabang.spec.ts out-dir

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
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; people: Record<string, { email: string }>; kemang: string; makassar: string; facial: string };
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
  waitFor(): Promise<void>; click(): Promise<void>; fill(v: string): Promise<void>; innerText(): Promise<string>; textContent(): Promise<string | null>; count(): Promise<number>;
  check(): Promise<void>; selectOption(v: string | object): Promise<unknown>; evaluateAll<T>(f: (e: Element[]) => T): Promise<T>; allInnerTexts(): Promise<string[]>; getByText(t: string, o?: { exact?: boolean }): Locator;
  evaluate<T>(f: (e: Element) => T): Promise<T>;
};
type Page = {
  goto(u: string): Promise<unknown>; waitForURL(u: string | RegExp, o?: { waitUntil?: "load" | "commit" }): Promise<void>; waitForTimeout(ms: number): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void>;
  getByLabel(t: string, o?: { exact?: boolean }): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string): Locator; locator(s: string): Locator; url(): string;
  evaluate<T>(f: () => T): Promise<T>; screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>; addStyleTag(o: { content: string }): Promise<unknown>;
  on(e: "console", f: (m: { type(): string; text(): string }) => void): void;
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
    const vis = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const ctl = [...document.querySelectorAll("main a, main button, main input:not([type=hidden]), main textarea, main select, main summary")].filter(vis);
    return {
      overflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth),
      // A checkbox's target is its label (clicking the label toggles it; the label is 44 px high).
      // Diagnostic (HYG-AUDIT-49 W11): which controls are under 44 px, so a baseline is told apart from a changed control.
      small: ctl.filter((e) => Math.round(e.getBoundingClientRect().height) < 44 && !(["checkbox", "radio"].includes((e as HTMLInputElement).type) && e.closest("label")))
        .slice(0, 6).map((e) => `${e.tagName}:${Math.round(e.getBoundingClientRect().height)}:${(e.getAttribute("aria-label") || e.textContent || (e as HTMLInputElement).name || "").trim().slice(0, 30)}`),
      // Text squeezed to a sliver (one letter per line at 200 %): a value cell narrower than four
      // characters of its own font while holding more text than that.
      squeezed: [...document.querySelectorAll("main dd, main p")].filter((e) => {
        const r = e.getBoundingClientRect();
        const em = parseFloat(getComputedStyle(e).fontSize);
        return r.width > 0 && r.width < 4 * em && (e.textContent ?? "").trim().length > 4;
      }).length,
      wide: [...document.querySelectorAll("main *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 3).map((e) => `${e.tagName}.${(e.className || "").toString().slice(0, 40)}:${(e.textContent || "").slice(0, 30)}`),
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
}
const onConsole = (m: { type(): string; text(): string }) =>
  m.type() === "error" && !m.text().includes("caret-color") && !m.text().includes("status of 404") && (report.console as string[]).push(m.text().slice(0, 200));

const browser = await chromium.launch();
let current: Page | null = null;
try {
  const ctxOf = (ip: string) => browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": ip } });
  const main = (p: Page) => p.locator("main:visible").innerText();
  const sec = (p: Page, h: string) => p.locator("main:visible section").filter({ has: p.getByRole("heading", { name: h, exact: true }) });
  const form = (p: Page, label: string) => p.locator(`main:visible form[aria-label="${label}"]`);
  const sheet = (p: Page, label: string) => p.locator(`[role=dialog] form[aria-label="${label}"]`);
  const open = (p: Page, label: string) => p.getByRole("button", { name: `Ubah ${label}`, exact: true }).click();
  const tab = (p: Page, name: string) => p.getByRole("navigation", { name: "Bagian cabang" }).getByRole("link", { name, exact: true }).click();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());

  const oCtx = await ctxOf("203.0.113.81");
  const o = await oCtx.newPage();
  current = o;
  o.on("console", onConsole);
  await signIn(o, seed.people.owner.email);
  await o.goto(`${BASE}/pengaturan/cabang`);
  await o.getByRole("heading", { name: "Data Cabang", exact: true }).waitFor(); await loaded(o);
  const list = await main(o);
  flow.push(["the Owner's branch list shows both branches with the missing-licence badge and Tambah Cabang", list.includes("Cabang Kemang") && list.includes("Cabang Makassar") && list.includes("Izin belum lengkap") && list.includes("Tambah Cabang") && list.includes("WIB (Jakarta)") && list.includes("WITA (Makassar)") && !list.includes("undefined")]);
  await layouts(o, "/pengaturan/cabang", "list");
  for (const tab of ["profil", "jam", "ruang", "layanan", "izin", "riwayat"]) await layouts(o, `/pengaturan/cabang/${seed.kemang}?bagian=${tab}`, `detail-${tab}`);
  // The form of 28 times, at every width and 200 % text.
  for (const w of [390, 820, 1180, 1440]) {
    for (const zoom of [1, 2]) {
      await o.setViewportSize({ width: w, height: 900 });
      await o.goto(`${BASE}/pengaturan/cabang/${seed.kemang}?bagian=jam`);
      await o.getByRole("button", { name: "Ubah Jam buka", exact: true }).click();
      if (zoom === 2) await o.addStyleTag({ content: "html { font-size: 200% !important; }" });
      await o.waitForTimeout(150);
      await measure(o, `jam-form-${w}${zoom === 2 ? "@200%" : ""}`, w === 390 ? `jam-form-390${zoom === 2 ? "-200" : ""}` : undefined);
    }
  }
  await o.setViewportSize({ width: 1440, height: 900 });
  // Other pages link to a section by its hash: it opens the tab.
  await o.goto(`${BASE}/pengaturan/cabang/${seed.kemang}#ruang`);
  await o.waitForURL(new RegExp("bagian=ruang$"));
  await o.getByRole("heading", { name: "Alat", exact: true }).waitFor();
  flow.push(["a link to #ruang opens the Ruang & Alat tab", true]);
  await o.goto(`${BASE}/pengaturan/cabang/${seed.kemang}`);
  await o.getByText("Cabang belum punya kredensial SATUSEHAT").waitFor();
  flow.push(["the UX-2 banner shows while the licence data is incomplete", true]);
  // Identitas.
  await open(o, "Identitas cabang");
  await form(o, "Identitas cabang").getByLabel("Alamat", { exact: true }).fill("Jl. Kemang Raya 10");
  await form(o, "Identitas cabang").getByRole("button", { name: "Simpan" }).click();
  await sec(o, "Identitas").getByText("Tersimpan.").waitFor();
  flow.push(["a saved section closes and shows the new value", (await sec(o, "Identitas").innerText()).includes("Jl. Kemang Raya 10") && (await form(o, "Identitas cabang").count()) === 0]);
  // WhatsApp: a bad number is refused with its copy, the field keeps the value.
  await open(o, "Nomor WhatsApp");
  await form(o, "Nomor WhatsApp").getByLabel("Nomor WhatsApp cabang", { exact: true }).fill("08123");
  await form(o, "Nomor WhatsApp").getByRole("button", { name: "Simpan" }).click();
  await form(o, "Nomor WhatsApp").locator("p[role=alert]").waitFor();
  const waErr = await form(o, "Nomor WhatsApp").locator("p[role=alert]").innerText();
  const waKept = await form(o, "Nomor WhatsApp").getByLabel("Nomor WhatsApp cabang", { exact: true }).evaluate((e: Element) => (e as HTMLInputElement).value);
  flow.push(["a bad WhatsApp number is refused with its copy and the field keeps it", waErr.includes("+62") && waKept === "08123"]);
  await form(o, "Nomor WhatsApp").getByLabel("Nomor WhatsApp cabang", { exact: true }).fill("+6281211112222");
  await form(o, "Nomor WhatsApp").getByRole("button", { name: "Simpan" }).click();
  await sec(o, "Nomor WhatsApp").getByText("Tersimpan.").waitFor();
  // Jam Buka: Senin 09:00-12:00 and 13:00-20:00.
  await tab(o, "Jam Buka");
  await open(o, "Jam buka");
  const hrs = form(o, "Jam buka");
  const senin = hrs.locator("fieldset").filter({ hasText: "Senin" });
  await senin.getByLabel("Buka 1", { exact: true }).fill("09:00");
  await senin.getByLabel("Tutup 1", { exact: true }).fill("12:00");
  await senin.getByLabel("Buka 2", { exact: true }).fill("13:00");
  await senin.getByLabel("Tutup 2", { exact: true }).fill("20:00");
  await hrs.getByRole("button", { name: "Simpan" }).click();
  await sec(o, "Jam Buka").getByText("Jam buka tersimpan.").waitFor();
  // A closure for today (branch time).
  const cl = form(o, "Tambah libur");
  await cl.getByLabel("Tanggal libur", { exact: true }).fill(today);
  await cl.getByLabel("Alasan", { exact: true }).fill("Rapat darurat");
  await cl.getByRole("button", { name: "Tambah Libur" }).click();
  await o.locator("main:visible").getByRole("list", { name: "Libur terjadwal" }).waitFor();
  flow.push(["a closure for today is added and listed", (await o.locator("main:visible").getByRole("list", { name: "Libur terjadwal" }).innerText()).includes("Rapat darurat")]);
  // HYG-AUDIT-49: Hapus asks first, naming the closure; Batal keeps it (the later reload checks it is still listed).
  const libur = o.locator("main:visible").getByRole("list", { name: "Libur terjadwal" });
  await libur.getByRole("button", { name: "Hapus" }).first().click();
  const ask = libur.locator("p[role=alert]").first();
  await ask.waitFor();
  const askText = await ask.innerText();
  await libur.getByRole("button", { name: "Batal" }).first().click();
  flow.push(["Hapus libur asks first (names the closure, warns bookings may land on it); Batal keeps it",
    askText.startsWith("Hapus libur ") && askText.includes("booking bisa masuk") && (await libur.innerText()).includes("Rapat darurat")]);
  // A room and a device, each in its sheet.
  await tab(o, "Ruang & Alat");
  await sec(o, "Ruang").getByRole("button", { name: "Tambah Ruang", exact: true }).click();
  await sheet(o, "Tambah ruang").getByLabel("Nama ruang", { exact: true }).fill("Ruang Tindakan 1");
  await sheet(o, "Tambah ruang").getByRole("button", { name: "Tambah Ruang" }).click();
  await sec(o, "Ruang").getByText("Ruang ditambahkan.").waitFor();
  await sec(o, "Alat").getByRole("button", { name: "Tambah Alat", exact: true }).click();
  await sheet(o, "Tambah alat").getByLabel("Nama alat", { exact: true }).fill("Laser A");
  await pickOption(sheet(o, "Tambah alat").getByLabel("Jenis alat", { exact: true }), "laser_non_ablative");
  await o.waitForTimeout(600); // the option lay over this button: a press there within 450 ms counts as a double one (components/ui/layer-press.ts 1)
  await sheet(o, "Tambah alat").getByRole("button", { name: "Tambah Alat" }).click();
  await sec(o, "Alat").getByText("Alat ditambahkan.").waitFor();
  await sec(o, "Ruang").getByRole("button", { name: "Nonaktifkan Ruang Tindakan 1", exact: true }).click();
  await sec(o, "Ruang").getByRole("button", { name: "Aktifkan Ruang Tindakan 1", exact: true }).click();
  await sec(o, "Ruang").getByRole("button", { name: "Nonaktifkan Ruang Tindakan 1", exact: true }).waitFor();
  const resources = await main(o);
  flow.push(["the new room and device are listed", resources.includes("Ruang Tindakan 1") && resources.includes("Laser A") && resources.includes("Laser non-ablatif")]);
  // Layanan Tersedia.
  await tab(o, "Layanan");
  await form(o, "Layanan tersedia").getByLabel(/Facial Brightening/).check();
  await form(o, "Layanan tersedia").getByRole("button", { name: "Simpan" }).click();
  await form(o, "Layanan tersedia").getByText("Layanan tersedia tersimpan.").waitFor();
  // Izin: complete the SET-46 data, the banner clears.
  await tab(o, "Izin");
  const izin = form(o, "Data izin"); // open while the data is incomplete
  await izin.getByLabel("Nomor izin klinik", { exact: true }).fill("503/123/KLINIK");
  await izin.getByLabel("NIB", { exact: true }).fill("1234567890123");
  await izin.getByLabel("ID organisasi SATUSEHAT", { exact: true }).fill("org-uji-1");
  await pickOption(izin.getByLabel("Penanggung jawab klinik", { exact: true }), { label: "dr. Penanggung Jawab" });
  await izin.getByRole("button", { name: "Simpan" }).click();
  await sec(o, "Izin").getByText("Tersimpan.").waitFor();
  await o.goto(`${BASE}/pengaturan/cabang/${seed.kemang}?bagian=jam`);
  await o.getByRole("heading", { name: "Jam Buka", exact: true }).waitFor();
  const after = await main(o);
  flow.push(["after a reload everything is kept and the banner is gone", !after.includes("Cabang belum punya kredensial SATUSEHAT") && after.includes("Data izin lengkap") && after.includes("09.00–12.00, 13.00–20.00") && after.includes("Rapat darurat") && after.includes("Cabang · KMG · WIB (Jakarta)") && !after.includes("undefined")]);
  await tab(o, "Ruang & Alat");
  await o.getByRole("heading", { name: "Alat", exact: true }).waitFor();
  const things = await main(o);
  flow.push(["after a reload the room and the device are kept", things.includes("Ruang Tindakan 1") && things.includes("Laser A")]);
  await tab(o, "Riwayat");
  await o.getByRole("heading", { name: "Perubahan Terakhir", exact: true }).waitFor();
  flow.push(["Riwayat names the changes", (await main(o)).includes("Jam buka diubah")]);
  await tab(o, "Izin");
  await o.getByRole("heading", { name: "Izin", exact: true }).waitFor();
  await o.screenshot({ path: `${OUT}/owner-detail-1440.png`, fullPage: true });
  await o.setViewportSize({ width: 390, height: 900 });
  await measure(o, "owner-detail-390", "owner-detail-390");
  await o.setViewportSize({ width: 1440, height: 900 });
  // Add a branch.
  await o.goto(`${BASE}/pengaturan/cabang`);
  await o.getByRole("button", { name: "Tambah Cabang", exact: true }).click();
  await sheet(o, "Tambah Cabang").getByLabel("Kode", { exact: true }).fill("BSD-1");
  await sheet(o, "Tambah Cabang").getByLabel("Nama cabang", { exact: true }).fill("Cabang BSD");
  await sheet(o, "Tambah Cabang").getByRole("button", { name: "Tambah Cabang", exact: true }).click(); // asks: the code stands on every bill
  await sheet(o, "Tambah Cabang").getByRole("group", { name: "Konfirmasi" }).getByText("dengan kode BSD-1?").waitFor();
  await o.waitForTimeout(600); // a second press at the same place within 450 ms is no press (components/ui/layer-press.ts)
  await sheet(o, "Tambah Cabang").getByRole("button", { name: "Ya, Tambah Cabang" }).click();
  await o.getByRole("heading", { name: "Cabang BSD" }).waitFor();
  flow.push(["the Owner adds a branch and lands on its page", (await main(o)).includes("BSD-1")]);
  // The Pengaturan links lead to the branch pages (SET-2, SET-3, SET-46).
  await o.goto(`${BASE}/pengaturan/klinik`);
  await o.getByRole("heading", { level: 1 }).waitFor();
  const hrefs = await o.locator("main:visible a").evaluateAll((els: Element[]) => els.map((e) => e.getAttribute("href") ?? ""));
  flow.push(["Pengaturan Klinik & Cabang links to the branch pages, none to /cabang", hrefs.includes("/pengaturan/cabang/jam") && hrefs.includes("/pengaturan/cabang") && !hrefs.includes("/cabang")]);
  await oCtx.close();

  // The Manager of Kemang.
  const mCtx = await ctxOf("203.0.113.82");
  const m = await mCtx.newPage();
  current = m;
  m.on("console", onConsole);
  await signIn(m, seed.people.mgr.email);
  await m.goto(`${BASE}/pengaturan/cabang/jam`);
  await m.waitForURL(new RegExp(`/pengaturan/cabang/${seed.kemang}`));
  await m.getByRole("heading", { name: "Jam Buka", exact: true }).waitFor();
  const jam = await m.getByRole("button", { name: "Ubah Jam buka", exact: true }).count();
  await tab(m, "Izin");
  await m.getByRole("heading", { name: "Izin", exact: true }).waitFor();
  const izinText = await main(m);
  const izinButtons = await m.locator("main:visible section button").count();
  await tab(m, "Profil");
  await m.getByRole("heading", { name: "Identitas", exact: true }).waitFor();
  flow.push(["the Manager reaches Jam through the menu link; the profile and licence are read-only for them", m.url().includes(seed.kemang) && jam === 1 && izinButtons === 0 && (await m.locator("main:visible section button").count()) === 0 && izinText.includes("503/123/KLINIK")]);
  await tab(m, "Jam Buka");
  await open(m, "Jam buka");
  const mHrs = form(m, "Jam buka");
  await mHrs.locator("fieldset").filter({ hasText: "Sabtu" }).getByLabel("Buka 1", { exact: true }).fill("10:00");
  await mHrs.locator("fieldset").filter({ hasText: "Sabtu" }).getByLabel("Tutup 1", { exact: true }).fill("16:00");
  await mHrs.getByRole("button", { name: "Simpan" }).click();
  await sec(m, "Jam Buka").getByText("Jam buka tersimpan.").waitFor();
  flow.push(["the Manager saves hours at their own branch", true]);
  // The app's not-found page (Bahasa copy since HYG-AUDIT-1; no "404" text): a branch outside the manager's set gets notFound().
  // Streamed (cacheComponents) the HTTP status may already be 200 when notFound() runs (as tests/ui/situs.spec.ts notes for an unknown
  // slug), so the proof is the not-found page itself and the other branch's name never showing; the status is recorded.
  const other = (await m.goto(`${BASE}/pengaturan/cabang/${seed.makassar}`)) as { status(): number } | null;
  await m.getByText("Halaman tidak ditemukan").first().waitFor();
  flow.push(["the Manager does not find another branch (not-found page)", !(await m.locator("body").innerText()).includes("Cabang Makassar")]);
  report.otherBranchStatus = other?.status() ?? null;
  await m.screenshot({ path: `${OUT}/manager-other-1440.png`, fullPage: true });
  await mCtx.close();
} catch (e) {
  report.error = String(e).split("\n").slice(0, 3).join(" ");
  if (current) {
    await current.screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => {});
    report.failureText = await current.locator("main:visible").innerText().catch(() => "");
  }
  process.exitCode = 1;
} finally {
  await browser.close();
  const bad = Object.entries(report.layout as Record<string, { overflowX: number; minTarget: number | null; unnamed: number; under?: string[]; touch?: { under: string[] } }>)
    .filter(([, v]) => v.overflowX || targetBad(v) || v.unnamed || (v as { squeezed?: number }).squeezed).map(([k]) => k);
  report.failed = { flows: flow.filter(([, ok]) => ok !== true).map(([k]) => k), layouts: bad, console: (report.console as string[]).length };
  if (flow.some(([, ok]) => ok !== true) || bad.length || (report.console as string[]).length) process.exitCode = 1;
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
}
}
