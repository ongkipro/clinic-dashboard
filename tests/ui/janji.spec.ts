// Browser evidence of the appointment pages (PLAN ranks 17, 18, 19; UX-5, UX-33, PR-6, PR-22, PR-48, PR-83) at 390/820/1180/1440 and 200 %
// text. Done when: old ?aksi=baru links still work, a reload never books twice, another branch's id is not found; requesting leave with 3
// bookings lists those 3 and nothing moves without a click; an expired permit shows a warning at booking. Plus: the DP result is shown
// before a cancel or a reschedule and is what then happens, a doctor reads without actions. No console error.
// Seed: tests/ui/seeds/janji.seed.ts — run: pnpm ui:run tests/ui/janji.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pickOption } from "./_select.ts";
import { targetBad, targets } from "./support/layout.ts";
import { loaded } from "./support/loaded.ts";

// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/janji.spec.ts out-dir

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
  password: string; people: Record<string, { email: string; staffId: string }>; b1: string; b2: string; early: string; late: string; plain: string; leave: string[]; laser: string; priced: string; other: string;
  fresh: string; days: string[];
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
  first(): Locator; filter(o: object): Locator; locator(s: string): Locator; getByRole(r: string, o?: object): Locator; getByLabel(t: string | RegExp, o?: { exact?: boolean }): Locator; getAttribute(n: string): Promise<string | null>; evaluate<T>(f: (e: Element) => T): Promise<T>;
  waitFor(): Promise<void>; click(): Promise<void>; fill(v: string): Promise<void>; innerText(): Promise<string>; textContent(): Promise<string | null>; count(): Promise<number>;
  check(): Promise<void>; isDisabled(): Promise<boolean>; nth(i: number): Locator; inputValue(): Promise<string>; selectOption(v: string | object): Promise<unknown>; evaluateAll<T>(f: (e: Element[]) => T): Promise<T>; allInnerTexts(): Promise<string[]>; getByText(t: string, o?: { exact?: boolean }): Locator;
  evaluate<T>(f: (e: Element) => T): Promise<T>; focus(): Promise<void>;
};
type Page = {
  goto(u: string): Promise<unknown>; waitForURL(u: string | RegExp, o?: { waitUntil?: "load" | "commit" }): Promise<void>; waitForTimeout(ms: number): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void>;
  getByLabel(t: string, o?: { exact?: boolean }): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string | RegExp): Locator; locator(s: string): Locator; url(): string;
  evaluate<T>(f: () => T): Promise<T>; screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>; addStyleTag(o: { content: string }): Promise<unknown>;
  on(e: "console", f: (m: { type(): string; text(): string }) => void): void;
  on(e: "request", f: (r: { method(): string; url(): string }) => void): void; off(e: "request", f: (r: { method(): string; url(): string }) => void): void;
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
async function layouts(page: Page, path: string, name: string, ready: string) {
  for (const w of [390, 820, 1180, 1440]) {
    for (const zoom of [1, 2]) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.goto(`${BASE}${path}`);
      await page.getByRole("heading", { name: ready }).first().waitFor(); await loaded(page);
      if (zoom === 2) await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
      await page.waitForTimeout(150);
      const shoot = (zoom === 1 && (w === 390 || w === 820 || w === 1440)) || (zoom === 2 && w === 390);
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
  const form = (p: Page, label: string) => p.locator(`main:visible form[aria-label^="${label}"]`);
  // a row of a list, or of the table that the list is from 48em (both are in the page, one of them shown)
  const item = (p: Page, name: string) => p.locator("main:visible :is(li, tbody tr):visible").filter({ hasText: name });

  const fCtx = await ctxOf("203.0.113.111");
  const f = await fCtx.newPage();
  current = f;
  f.on("console", onConsole);
  await signIn(f, seed.people.fo.email, false);
  const UUID_URL = /\/jadwal\/[0-9a-f-]{36}\?hasil=/;
  const text = (p: Page, slot: string) => p.locator(`main:visible [data-slot=${slot}]`).first().innerText();

  // Rank 17: old links.
  await f.goto(`${BASE}/jadwal?cabang=${seed.b1}&aksi=baru&tanggal=${seed.days[2]}`);
  await f.getByRole("heading", { name: "Janji Baru" }).waitFor(); await loaded(f);
  const oldNew = f.url();
  await f.goto(`${BASE}/jadwal?pasien=${seed.fresh}`);
  await f.getByRole("heading", { name: "Janji Baru" }).waitFor(); await loaded(f);
  flow.push(["old links /jadwal?aksi=baru and ?pasien= open Janji Baru (branch, date and patient kept)", oldNew.includes("/jadwal/baru?") && oldNew.includes(seed.days[2]) && f.url().includes(seed.fresh) && (await main(f)).includes("Budi Baru")]);
  await layouts(f, `/jadwal/baru?cabang=${seed.b1}&pasien=${seed.fresh}`, "baru", "Layanan dan waktu"); // not the title: it is also in the loading fallback

  // An empty form names each missing answer at its button, which is off, in reach and sends nothing. The refusal of the server: tests/scheduling/control-choices.test.ts.
  await f.goto(`${BASE}/jadwal/baru?cabang=${seed.b1}&tanggal=${seed.days[2]}`);
  const save = form(f, "Simpan janji").getByRole("button", { name: "Simpan Janji" });
  await save.waitFor(); await loaded(f);
  let sent = 0;
  const post = (r: { method(): string; url(): string }) => { if (r.method() === "POST" && r.url().startsWith(`${BASE}/jadwal/baru`)) sent++; };
  f.on("request", post);
  await save.focus();
  const empty = await save.evaluate((b: Element) => (b === document.activeElement && b.getAttribute("aria-disabled") === "true" ? document.getElementById(b.getAttribute("aria-describedby") ?? "")?.textContent ?? "" : "can be pressed"));
  await f.keyboard.press("Enter");
  await f.waitForTimeout(500);
  f.off("request", post);
  flow.push(["an empty form names what is missing and sends nothing", empty === "Pilih pasien, layanan, jam, dan lewat apa janji dibuat lebih dulu." && sent === 0]);
  await f.screenshot({ path: `${OUT}/baru-kosong-1440.png`, fullPage: true });

  // Rank 19 and booking: search, service, slot of dr. Ayu whose permit ended the day before.
  await form(f, "Cari pasien").getByLabel("Cari pasien", { exact: true }).fill("Budi");
  await form(f, "Cari pasien").getByRole("button", { name: "Cari" }).click();
  await f.getByRole("list", { name: "Hasil pencarian pasien" }).getByRole("button").first().click();
  // Petugas first: its field lies where the option of Layanan is pressed, and a press there within 450 ms counts as a double one (layer-press.ts 1).
  await pickOption(f.locator("main:visible").getByLabel("Petugas", { exact: true }), { label: "dr. Bima Pratama" });
  await pickOption(f.locator("main:visible").getByLabel("Layanan", { exact: true }), { label: "Konsultasi Dokter" });
  const radios = f.locator("main:visible input[type=radio][name=start]");
  await radios.first().waitFor();
  await radios.nth(30).check();
  const quiet = (await f.locator("main:visible [data-slot=permit-warning]").count()) === 0;
  await pickOption(f.locator("main:visible").getByLabel("Petugas", { exact: true }), { label: "dr. Ayu Lestari" });
  await f.locator("main:visible fieldset label").filter({ hasText: "izin sudah lewat" }).first().waitFor();
  await radios.nth(30).check();
  const warn = await text(f, "permit-warning");
  flow.push(["an expired permit on the booking date shows a warning (none for a valid permit); the slot stays bookable", quiet && warn.includes("Izin praktik dr. Ayu Lestari sudah lewat") && warn.includes("tindakan tidak bisa dimulai")]);
  await f.screenshot({ path: `${OUT}/baru-izin-1440.png`, fullPage: true });
  await f.setViewportSize({ width: 390, height: 844 });
  await measure(f, "baru-izin-390", "baru-izin-390");
  await f.setViewportSize({ width: 1440, height: 900 });
  await pickOption(form(f, "Simpan janji").getByLabel("Janji dibuat lewat", { exact: true }), { label: "Telepon" });
  await form(f, "Simpan janji").getByRole("button", { name: "Simpan Janji" }).click();
  await f.waitForURL(UUID_URL);
  await f.getByText("Janji tersimpan.").waitFor();
  const made = f.url();
  for (let i = 0; i < 2; i++) { await f.goto(made); await f.getByRole("heading", { name: "Budi Baru" }).waitFor(); }
  const page1 = await main(f);
  const count = async () => { await f.goto(`${BASE}/jadwal/daftar?cabang=${seed.b1}`); await f.getByRole("table", { name: "Reservasi" }).first().waitFor(); return item(f, "Budi Baru").count(); };
  flow.push(["saving opens the appointment's page (with the permit warning); reloading it never books again", page1.includes("Terjadwal") && page1.includes("Izin praktik dr. Ayu Lestari") && (await count()) === 1]);

  // Another branch's appointment, and a made-up one, are not found.
  const seen: boolean[] = [];
  for (const id of [seed.other, "0197f0a0-0000-7000-8000-000000000001", "bukan-id"]) {
    await f.goto(`${BASE}/jadwal/${id}`);
    await f.getByText(/tidak ditemukan|could not be found/i).first().waitFor();
    seen.push(!(await f.locator("body").innerText()).includes("Rahasia"));
  }
  flow.push(["another branch's id, an unknown id and a malformed id are not found", seen.every(Boolean)]);

  // The DP result before the cancel: before the limit it goes to the balance, and it does.
  await layouts(f, `/jadwal/${seed.early}`, "janji", "Rina Awal");
  await layouts(f, `/jadwal/${seed.early}?aksi=batal`, "batal", "Batalkan Janji");
  await layouts(f, `/jadwal/${seed.late}?aksi=ubah`, "ubah", "Ubah Jadwal");
  await f.goto(`${BASE}/jadwal/${seed.early}`);
  await f.getByRole("link", { name: "Batalkan" }).click();
  await f.getByRole("heading", { name: "Batalkan Janji" }).waitFor();
  const before = await text(f, "deposit-effect");
  await form(f, "Batalkan janji").getByRole("button", { name: "Batalkan Janji" }).click();
  await form(f, "Batalkan janji").getByText("Tulis alasan pembatalan (minimal 3 huruf).").first().waitFor();
  await form(f, "Batalkan janji").getByLabel("Alasan pembatalan", { exact: true }).fill("Pasien berhalangan");
  await form(f, "Batalkan janji").getByRole("button", { name: "Batalkan Janji" }).click();
  const asks = await form(f, "Batalkan janji").innerText();
  await form(f, "Batalkan janji").getByRole("button", { name: "Ya, Batalkan Janji" }).click();
  await f.waitForURL(/hasil=dibatalkan/);
  await f.getByText("Janji dibatalkan.").waitFor();
  flow.push(["before the limit: the page says the DP goes to the balance, asks once more, and that is what happens",
    before.includes("DP Rp200.000 masuk saldo pasien") && asks.includes("Lanjut batalkan janji ini?") && (await text(f, "deposit-now")).includes("DP Rp200.000 sudah masuk saldo pasien")]);
  await f.screenshot({ path: `${OUT}/batal-hasil-1440.png`, fullPage: true });

  // Past the limit: both changes say the DP is lost, and what to do when the clinic is the cause.
  await f.goto(`${BASE}/jadwal/${seed.late}?aksi=batal`);
  await f.getByRole("heading", { name: "Batalkan Janji" }).waitFor();
  const lostCancel = await text(f, "deposit-effect");
  await f.goto(`${BASE}/jadwal/${seed.late}?aksi=ubah`);
  await f.getByRole("heading", { name: "Ubah Jadwal" }).waitFor(); await loaded(f);
  const lostMove = await main(f);
  flow.push(["past the limit: cancel and reschedule both say the DP is forfeited, and to ask the manager when the clinic is the cause",
    lostCancel.includes("DP Rp200.000 hangus") && lostMove.includes("DP Rp200.000 hangus") && lostMove.includes("minta manajer cabang")]);

  // Ubah Jadwal from the calendar row ends on the new appointment.
  await f.goto(`${BASE}/jadwal?cabang=${seed.b1}&tanggal=${seed.days[3]}`);
  await item(f, "Putri Biasa").waitFor();
  const hrefs = (e: Element[]) => e.map((x) => x.getAttribute("href"));
  const named = await item(f, "Putri Biasa").getByRole("link").evaluateAll(hrefs);
  await item(f, "Putri Biasa").getByRole("button", { name: "Aksi lain untuk Putri Biasa" }).click();
  const rowLinks = [...new Set([...named, ...(await f.getByRole("menu").locator("a").evaluateAll(hrefs))])]; // the name, then the "..." menu
  flow.push(["the calendar row opens the page for Ubah Jadwal and Batalkan (no change without the DP result shown)",
    JSON.stringify(rowLinks) === JSON.stringify([`/jadwal/${seed.plain}`, `/jadwal/${seed.plain}?aksi=ubah`, `/jadwal/${seed.plain}?aksi=batal`])]);
  await f.getByRole("menuitem", { name: "Ubah Jadwal Putri Biasa" }).click();
  await f.getByRole("heading", { name: "Ubah Jadwal" }).waitFor();
  await f.locator("main:visible").getByLabel("Tanggal baru", { exact: true }).fill(seed.days[2]);
  await f.getByText(/^Jam kosong /).waitFor();
  await radios.nth(40).check();
  await form(f, "Ubah jadwal").getByRole("button", { name: "Simpan Jadwal Baru" }).click();
  await f.waitForURL(/hasil=diubah/);
  await f.getByText("Jadwal diubah. Ini janji yang baru.").waitFor();
  const moved = !f.url().includes(seed.plain) && (await main(f)).includes("Dipindah dari");
  await f.getByRole("link", { name: "Buka Janji Lama" }).click();
  await f.getByRole("link", { name: "Buka Janji Baru" }).waitFor();
  flow.push(["Ubah Jadwal opens the new appointment, linked with the old one", moved && (await main(f)).includes("Dipindah")]);

  // A service with a newer price (P09): the slots are those of the present version, and the price is said before the change is saved.
  await layouts(f, `/jadwal/${seed.priced}?aksi=ubah`, "ubah-layanan-baru", "Ubah Jadwal");
  await f.goto(`${BASE}/jadwal/${seed.priced}?aksi=ubah`);
  const said = await text(f, "price-effect");
  flow.push(["a booking of a service with a newer price can be moved, and says the price before saving",
    said.includes("Sampaikan ini sebelum menyimpan") && (await f.locator("main:visible").getByLabel("Tanggal baru", { exact: true }).count()) === 1]);

  // Rank 18: a doctor who left with a booking, an unknown cause and impossible dates.
  await f.goto(`${BASE}/jadwal/terdampak?cabang=${seed.b1}`);
  await f.getByRole("link", { name: "Urus Janji dr. Dina Pindah" }).click();
  await f.waitForURL(/sebab=tenaga/);
  // 0495: a page of work, not a table: who can take over stands ready, one press hands the visit on.
  await f.getByRole("form", { name: "Ganti petugas" }).waitFor();
  const left = await main(f);
  await f.goto(`${BASE}/jadwal/terdampak?cabang=${seed.b1}&sebab=tenaga:0197f0a0-0000-7000-8000-000000000001&dari=2026-99-99&sampai=2027-02-30`);
  await f.getByText(/tidak ada di cabang ini/).waitFor();
  flow.push(["a doctor who left the branch is listed with the booking still in their name; an unknown cause with impossible dates is answered, not an error",
    left.includes("0 dari 1 janji beres") && left.includes("dr. Dina Pindah") && left.includes("Gita Tertinggal") && left.includes("Tidak lagi bertugas di cabang ini")]);

  // Rank 18: a broken device, with contact and change actions.
  await layouts(f, `/jadwal/terdampak?cabang=${seed.b1}`, "terdampak-kosong", "Sedang atau akan berhalangan");
  await f.goto(`${BASE}/jadwal/terdampak?cabang=${seed.b1}`);
  await f.getByRole("link", { name: "Urus Janji Laser CO2 A" }).click();
  await f.waitForURL(/sebab=alat/);
  const list = f.getByRole("list", { name: "Tawarkan jam lain" });
  await list.waitFor();
  const dev = await main(f);
  await f.getByRole("button", { name: "Aksi lain untuk Lina Laser" }).click();
  await f.getByRole("menuitem", { name: "Ubah Jadwal" }).waitFor();
  const canMove = (await f.getByRole("menuitem", { name: "Ubah Jadwal" }).count()) === 1 && (await f.getByRole("menuitem", { name: "Batalkan" }).count()) === 1;
  await f.keyboard.press("Escape");
  await f.getByRole("menu").waitFor({ state: "hidden" });
  flow.push(["a device out of service in the logbook lists its booking with the patient's number, other times and Ubah Jadwal, and says where that is known from",
    dev.includes("0 dari 1 janji beres") && dev.includes("Laser CO2 A") && dev.includes("Lina Laser") && dev.includes("menurut logbook") && canMove
      && (await list.locator("a[href^='tel:']").filter({ hasText: "Lina Laser" }).count()) === 1]);
  await f.screenshot({ path: `${OUT}/terdampak-alat-1440.png`, fullPage: true });
  await f.goto(`${BASE}/jadwal/terdampak?cabang=${seed.b1}`);
  await f.getByRole("link", { name: "Urus Janji dr. Dina Pindah" }).click();
  await f.getByRole("button", { name: "Ganti Petugas (1)" }).click();
  await f.getByRole("heading", { name: "Sudah diganti, kabari pasien (1)" }).waitFor();
  const given = await main(f);
  flow.push(["Ganti Petugas hands the visit to a colleague who is free; the patient still has to be told", given.includes("Petugas yang sudah keluar") && given.includes("Gita Tertinggal") && /sekarang dengan dr\. (Ayu|Bima)/.test(given) && given.includes("0 dari 1 janji beres")]);
  await fCtx.close();

  // The manager requests leave for dr. Bima: refused with the three bookings; Janji Terdampak lists the same three.
  const mCtx = await ctxOf("203.0.113.112");
  const m = await mCtx.newPage();
  current = m;
  m.on("console", onConsole);
  await signIn(m, seed.people.manager.email);
  await m.goto(`${BASE}/jadwal-staf?cabang=${seed.b1}`);
  await m.locator("main:visible #catat-cuti > summary").click(); // the leave form waits closed under "Catat cuti atau izin"
  const lf = form(m, "Catat ketidakhadiran");
  await pickOption(lf.getByLabel("Staf", { exact: true }), { label: "dr. Bima Pratama" });
  await lf.getByLabel("Tanggal", { exact: true }).fill(`${seed.days[5]} sampai ${seed.days[7]}`);
  await lf.getByLabel("Alasan", { exact: true }).fill("Cuti tahunan");
  await lf.getByRole("button", { name: "Catat" }).click();
  await m.getByText(/Staf ini masih punya janji pasien pada hari itu/).waitFor();
  const refused = await main(m);
  const three = ["Cuti Satu", "Cuti Dua", "Cuti Tiga"];
  await m.getByRole("link", { name: "Janji yang terdampak", exact: true }).click();
  await m.getByRole("heading", { name: "Janji Terdampak" }).waitFor(); await loaded(m);
  const q = form(m, "Cari janji terdampak");
  await pickOption(q.getByLabel("Periksa janji petugas, ruang, atau alat", { exact: true }), { label: "dr. Bima Pratama" });
  await q.getByLabel("Periode", { exact: true }).fill(`${seed.days[5]} sampai ${seed.days[7]}`);
  await q.getByRole("button", { name: "Lihat Janji" }).click();
  await m.waitForURL(/sebab=tenaga/);
  const rows = m.getByRole("list", { name: "Janji yang masih berjalan" }); // no absence is recorded yet, so nothing is hit; the three stand in the plan
  await rows.waitFor();
  const ids = await rows.locator("li").evaluateAll((e: Element[]) => e.map((x) => /^\/jadwal\/([0-9a-f-]{36})/.exec(x.querySelector('a[href^="/jadwal/"]')?.getAttribute("href") ?? "")?.[1]));
  flow.push(["requesting leave with 3 bookings names them, and Janji Terdampak lists exactly those 3", three.every((x) => refused.includes(x)) && JSON.stringify(ids) === JSON.stringify(seed.leave)]);
  const still: boolean[] = [];
  for (const id of seed.leave) { await m.goto(`${BASE}/jadwal/${id}`); await m.getByRole("heading", { name: "Ubah Janji" }).waitFor(); await loaded(m); still.push((await main(m)).includes("Terjadwal")); }
  flow.push(["nothing moved: the three are still scheduled", still.every(Boolean)]);
  await layouts(m, `/jadwal/terdampak?cabang=${seed.b1}&sebab=tenaga:${seed.people.bima.staffId}&dari=${seed.days[5]}&sampai=${seed.days[7]}`, "terdampak", "Janji dr. Bima Pratama yang masih berjalan (3)");
  // Kendala klinik (manager): the DP waits for the patient's choice although the limit has passed (0262).
  await m.goto(`${BASE}/jadwal/${seed.late}?aksi=batal`);
  const cf = form(m, "Batalkan janji");
  await cf.getByRole("radio", { name: "Kendala klinik" }).click();
  const clinic = await text(m, "deposit-effect");
  await cf.getByLabel("Alasan pembatalan", { exact: true }).fill("Dokter berhalangan");
  await m.screenshot({ path: `${OUT}/batal-klinik-1440.png`, fullPage: true });
  await cf.getByRole("button", { name: "Batalkan Janji" }).click();
  await cf.getByRole("button", { name: "Ya, Batalkan Janji" }).click();
  await m.waitForURL(/hasil=dibatalkan/);
  await m.getByText("Janji dibatalkan.").waitFor();
  flow.push(["clinic cause past the limit: the DP waits for the patient, as shown", clinic.includes("DP Rp200.000 ditahan dan tidak hangus") && (await text(m, "deposit-now")).includes("Pasien perlu memilih")]);
  // DP Perlu Diputuskan (P07): the choice is recorded there, and the row leaves the list.
  await layouts(m, "/kasir/dp", "dp-diputuskan", "Pasien perlu memilih");
  await m.goto(`${BASE}/kasir/dp`);
  await m.getByRole("button", { name: "Pindahkan DP Lala Mepet ke saldo" }).click();
  await m.getByRole("button", { name: "Pindahkan ke Saldo", exact: true }).click();
  await m.getByText("DP masuk saldo pasien. Beri tahu pasien.").first().waitFor();
  await m.goto(`${BASE}/jadwal/${seed.late}`);
  flow.push(["the patient chose the balance: said on the appointment", (await text(m, "deposit-now")).includes("sudah masuk saldo pasien")]);
  await mCtx.close();

  // Central CS sees masked numbers: without a conversation the branch has to call, and no link leads nowhere.
  const cCtx = await ctxOf("203.0.113.114");
  const c = await cCtx.newPage();
  current = c;
  c.on("console", onConsole);
  await signIn(c, seed.people.cs.email);
  await c.goto(`${BASE}/jadwal/${seed.leave[0]}`);
  await c.getByRole("heading", { name: "Ubah Janji" }).waitFor(); await loaded(c);
  const csText = await main(c);
  flow.push(["Central CS is told that the branch front office calls", csText.includes("Minta front office cabang menghubungi") && !csText.includes("Hubungi lewat")]);
  await cCtx.close();

  // The doctor reads the appointment without actions, DP or contact; and has no Janji Baru or Janji Terdampak.
  const dCtx = await ctxOf("203.0.113.113");
  const d = await dCtx.newPage();
  current = d;
  d.on("console", onConsole);
  await signIn(d, seed.people.bima.email);
  await d.goto(`${BASE}/jadwal/${seed.leave[0]}`);
  await d.getByRole("heading", { name: "Cuti Satu" }).waitFor();
  const doc = await main(d);
  const reads = !["Tindakan", "Hubungi", "DP"].some((x) => doc.includes(x));
  await d.goto(`${BASE}/jadwal/baru`);
  await d.getByText("Anda tidak memiliki akses ke pembuatan janji.").waitFor();
  await d.goto(`${BASE}/jadwal/terdampak`);
  await d.getByText("Anda tidak memiliki akses ke janji terdampak.").waitFor();
  flow.push(["a doctor reads the appointment without actions, DP or contact, and gets no booking or affected list", reads]);
  await dCtx.close();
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
