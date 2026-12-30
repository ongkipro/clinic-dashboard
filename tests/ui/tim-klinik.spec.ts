// Several doctors, nurses and people at the desk in one clinic (wave 40; 0673, 0674, 0676) at 390/820/1180/1440 and 200 % text.
// Doctors: Antrean Dokter opens on Pasien Saya, with Belum Ada Dokter and Semua beside it; the desk and the facility head set the doctor; a colleague's patient is taken over
// only after the question, and the colleague is told; an own patient is handed on or given back; a branch with one doctor has no tabs. The call to the consultation room.
// Desk: a number that a colleague called a moment ago is asked first ("Ya, Panggil").
// Nurses: Ambil, a refusal that names who was first, Ambil Alih with its question, Lepas (refused while a treatment runs), Serahkan ke Rekan with a message, Pindah Ruang
// with the line about a room in use; the doctor the visit was given to stands in Ruang in the place of the booked one. No console error.
// Seed: tests/ui/seeds/tim-klinik.seed.ts — run: pnpm ui:run tests/ui/tim-klinik.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pickOption } from "./_select.ts";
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
type Patient = { name: string; visit: string; number: string };
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; people: Record<string, { email: string }>; patients: Record<string, Patient> };
const P = seed.patients;
mkdirSync(OUT, { recursive: true });
const report: Record<string, unknown> = { layout: {}, flow: [], console: [] };
const flow = report.flow as [string, unknown][];
/** A check that says what stood there when it fails. */
const check = (name: string, ok: boolean, detail: unknown = "") => { flow.push([name, ok || { ok: false, detail }]); };
type Locator = {
  first(): Locator; filter(o: object): Locator; locator(s: string): Locator; getByRole(r: string, o?: object): Locator; getByLabel(t: string | RegExp, o?: object): Locator; getByText(t: string | RegExp, o?: object): Locator;
  waitFor(o?: object): Promise<void>; click(): Promise<void>; check(): Promise<void>; fill(v: string): Promise<void>; innerText(): Promise<string>; textContent(): Promise<string | null>; count(): Promise<number>; isVisible(): Promise<boolean>;
  getAttribute(n: string): Promise<string | null>; allInnerTexts(): Promise<string[]>;
};
type Page = {
  goto(u: string): Promise<unknown>; url(): string; waitForURL(u: string | RegExp): Promise<void>; waitForTimeout(ms: number): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void>;
  getByLabel(t: string | RegExp, o?: object): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string | RegExp, o?: object): Locator; locator(s: string): Locator; keyboard: { press(k: string): Promise<void> };
  evaluate<T>(f: () => T): Promise<T>; screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>; addStyleTag(o: { content: string }): Promise<unknown>;
  on(e: "console", f: (m: { type(): string; text(): string }) => void): void;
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
async function signIn(page: Page, email: string, totpRole: boolean) {
  await page.goto(`${BASE}/masuk`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Kata sandi").fill(seed.password);
  await page.getByRole("button", { name: "Masuk" }).click();
  await page.waitForURL(new RegExp(`^${BASE}/(?!masuk)[^?#]`)); // the landing page, past "/" (HYG-AUDIT-70)
  if (!totpRole) return;
  await page.goto(`${BASE}/staf`);
  await page.waitForURL(`${BASE}/aktifkan-2fa`);
  await page.getByLabel("Kata sandi").fill(seed.password);
  await page.getByRole("button", { name: "Lanjut" }).click();
  const secret = (await page.getByLabel("Kunci autentikator").textContent())!.trim();
  await page.getByLabel("Masukkan kode 6 digit").fill(totp(secret));
  await page.getByRole("button", { name: "Aktifkan" }).click();
  await page.getByRole("checkbox", { name: "Kode sudah saya simpan" }).click();
  await page.getByRole("button", { name: "Selesai" }).click();
  await page.waitForURL(new RegExp(`^${BASE}/(?!masuk|aktifkan-2fa)[^?#]`));
}
const go = async (p: Page, path: string) => {
  await p.goto(`${BASE}${path}`);
  await p.locator("main:visible").getByRole("heading", { level: 1 }).first().waitFor(); await loaded(p);
  await hydrated(p, "main button, main a[href]");
};
const main = (p: Page) => p.locator("main:visible").innerText();
async function measure(page: Page, key: string, shot = true, fullPage = true) {
  (report.layout as Record<string, unknown>)[key] = await page.evaluate(() => ({
    overflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth),
    squeezed: [...document.querySelectorAll("main dd, main p, main span")].filter((e) => {
      const r = e.getBoundingClientRect(), cs = getComputedStyle(e), em = parseFloat(cs.fontSize), lh = parseFloat(cs.lineHeight) || em * 1.2;
      return !e.classList.contains("sr-only") && cs.display !== "inline" && r.width > 0 && r.width < 4 * em && r.height > 3 * lh && (e.textContent ?? "").trim().length > 4;
    }).map((e) => `${e.tagName}:${(e.textContent || "").trim().slice(0, 30)}`)
      // a label wider than its button spills over the edge or is cut off
      .concat([...document.querySelectorAll<HTMLElement>("main button, main a[data-slot=button]")].filter((e) => e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1).map((e) => `clipped:${(e.textContent || "").trim().slice(0, 40)}`))
      // the shown choice of a picker cut off with "…": the number of the room would be hidden
      .concat([...document.querySelectorAll<HTMLElement>("main table [role=combobox] .line-clamp-2")].filter((e) => e.clientWidth > 0 && e.scrollHeight > e.clientHeight + 1).map((e) => `choice:${e.textContent}`))
      // a table wider than its box hides a column under the fixed one
      .concat([...document.querySelectorAll<HTMLElement>("main table")].filter((e) => e.clientWidth > 0 && e.parentElement!.scrollWidth > e.parentElement!.clientWidth + 1).map((e) => `table:${e.parentElement!.scrollWidth}>${e.parentElement!.clientWidth}`)),
    dash: (document.querySelector("main") as HTMLElement | null)?.innerText.includes("\u2014") ?? false,
  }));
  Object.assign((report.layout as Record<string, object>)[key], await targets(page));
  if (shot) await page.screenshot({ path: `${OUT}/${key.replace("@200%", "-200")}.png`, fullPage });
}
const WIDTHS = [390, 820, 1180, 1440];
/** The page as it is, at every width; `big`: also with 200 % text (the page is loaded again afterwards by the caller). */
async function layouts(p: Page, path: string, name: string, prep?: () => Promise<void>) {
  for (const w of WIDTHS) {
    for (const big of [false, true]) {
      await p.setViewportSize({ width: w, height: 900 });
      await go(p, path);
      if (prep) await prep();
      if (big) await p.addStyleTag({ content: "html { font-size: 200% !important; }" });
      await p.waitForTimeout(400);
      await measure(p, `${name}-${w}${big ? "@200%" : ""}`, !big || w === 390);
    }
  }
  await p.setViewportSize({ width: 1440, height: 900 });
  await go(p, path);
}
const browser = await chromium.launch();
let current: Page | null = null;
let ip = 10;
const open = async (who: string, totpRole = false, width = 1440): Promise<Page> => {
  const c = await browser.newContext({ viewport: { width, height: 900 }, extraHTTPHeaders: { "x-real-ip": `203.0.113.${++ip}` } });
  const p: Page = await c.newPage();
  current = p;
  p.on("console", (m) => { if (m.type() === "error" && !m.text().includes("caret-color") && !m.text().includes("status of 404")) (report.console as string[]).push(m.text().slice(0, 200)); });
  await signIn(p, seed.people[who].email, totpRole);
  return p;
};
const said = (p: Page, text: string | RegExp) => p.getByRole("status").filter({ hasText: text }).first().waitFor({ timeout: 15_000 });
/** The shown line of a patient, in the table or as a row. */
const line = (p: Page, name: string) => p.locator("main:visible :is(tr, li):visible").filter({ hasText: name }).first();
const tabs = async (p: Page) => (await p.getByRole("navigation", { name: "Pasien yang ditampilkan" }).locator("a:visible").allInnerTexts()).map((x) => x.replace(/\s+/g, " ").trim());
const bell = async (p: Page) => { await go(p, "/saya/notifikasi"); return main(p); };
try {
  // The desk: whose patient, and two people who call the same number.
  const lina = await open("lina");
  current = lina;
  await go(lina, "/antrean");
  const board = await main(lina);
  check("Antrean names the doctor, or that there is none", /Ayu Lestari[\s\S]*Belum ada dokter/.test(board) && /Dina Rahmawati[\s\S]*Dokter: dr\. Bima Prakoso/.test(board), board.slice(0, 900));
  await layouts(lina, "/antrean", "antrean-tim");
  const sheetOf = (p: Page) => p.getByRole("dialog");
  await line(lina, P.ayu.name).getByRole("button", { name: /^Aksi lain/ }).click();
  await lina.getByRole("menuitem", { name: "Atur Dokter" }).click();
  await sheetOf(lina).getByRole("button", { name: "Simpan" }).waitFor();
  await lina.waitForTimeout(500);
  await measure(lina, "antrean-atur-dokter-1440", true, false);
  await lina.keyboard.press("Escape");
  await sheetOf(lina).waitFor({ state: "detached" });
  await go(lina, "/hari-ini");
  const today = await main(lina);
  check("Hari Ini says whose patient she is", /Dokter: dr\. Bima Prakoso/.test(today), today.slice(0, 900));
  await layouts(lina, "/hari-ini", "hari-ini-tim");

  const tari = await open("tari");
  await go(tari, "/antrean"); await go(lina, "/antrean"); // both see the number waiting
  const call = (p: Page, x: Patient) => p.getByRole("form", { name: `Panggil ${x.number} ${x.name}`, exact: true });
  await call(tari, P.dina).getByRole("button", { name: /^Panggil/ }).click();
  await line(tari, P.dina.name).getByText("Dipanggil", { exact: true }).first().waitFor();
  current = lina;
  await call(lina, P.dina).getByRole("button", { name: /^Panggil/ }).click();
  const again = lina.getByRole("form", { name: `Panggil lagi ${P.dina.number} ${P.dina.name}` });
  await again.waitFor();
  const question = await again.innerText();
  check("a number a colleague has just called is asked first: where, by whom and when", new RegExp(`${P.dina.number} sudah dipanggil ke .+ oleh Tari Front Office pukul \\d{2}[.:]\\d{2}\\. Panggil ke .+\\?`).test(question), question);
  for (const w of WIDTHS) { await lina.setViewportSize({ width: w, height: 900 }); await lina.waitForTimeout(250); await measure(lina, `panggil-lagi-${w}`); }
  await again.getByRole("button", { name: "Ya, Panggil" }).click();
  await again.waitFor({ state: "detached" });
  await go(lina, "/antrean");
  check("Ya, Panggil calls once more, now in the own name", /Dina Rahmawati[\s\S]*oleh Lina Front Office/.test(await main(lina)), (await main(lina)).slice(0, 900));

  // Doctors.
  const maya = await open("maya", true);
  await go(maya, "/pemeriksaan");
  const first = await main(maya);
  const names = await tabs(maya);
  check("two doctors: three tabs, Pasien Saya first and open", names.length === 3 && /^Pasien Saya/.test(names[0]) && /^Belum Ada Dokter/.test(names[1]) && /^Semua/.test(names[2])
    && /^Pasien Saya/.test((await maya.getByRole("navigation", { name: "Pasien yang ditampilkan" }).locator("a[aria-current]:visible").first().innerText()).trim()), names);
  check("Pasien Saya holds the own patients only", first.includes(P.bunga.name) && !first.includes(P.ayu.name) && !first.includes(P.dina.name), first.slice(0, 900));
  await layouts(maya, "/pemeriksaan", "dokter-pasien-saya");
  await go(maya, "/pemeriksaan?tampil=bebas");
  const free = await main(maya);
  check("Belum Ada Dokter holds the free ones only", free.includes(P.ayu.name) && !free.includes(P.bunga.name) && !free.includes(P.dina.name), free.slice(0, 900));
  await layouts(maya, "/pemeriksaan?tampil=bebas", "dokter-belum-ada");
  await go(maya, "/pemeriksaan?tampil=semua");
  const all = await main(maya);
  check("Semua names the doctor of each", all.includes(P.citra.name) && /Dokter: dr\. Bima Prakoso/.test(all) && /Belum ada dokter/.test(all), all.slice(0, 1200));
  await layouts(maya, "/pemeriksaan?tampil=semua", "dokter-semua");

  // The call to the consultation room, on a free patient.
  await go(maya, "/pemeriksaan?tampil=bebas");
  const toRoom = maya.locator(`form[aria-label="Panggil ${P.ayu.number} ${P.ayu.name}"]:visible`);
  await pickOption(toRoom.getByRole("combobox"), { label: "Periksa 2" });
  await toRoom.getByRole("button", { name: "Panggil ke Ruang Periksa" }).click();
  await said(maya, `${P.ayu.number} dipanggil ke Ruang Periksa 2.`);
  await go(maya, "/pemeriksaan?tampil=bebas");
  check("the doctor's call stands with room, name and hour", /Dipanggil ke Ruang Periksa 2 oleh dr\. Maya Anggraini/.test(await main(maya)), (await main(maya)).slice(0, 900));

  // An own patient: Lepas asks, Serahkan ke Dokter Lain hands on.
  await go(maya, "/pemeriksaan");
  const more = async (item: string) => { await line(maya, P.bunga.name).getByRole("button", { name: `Aksi lain untuk ${P.bunga.name}` }).click(); await maya.getByRole("menuitem", { name: item }).click(); };
  await more("Lepas Pasien");
  const ask = maya.getByRole("alertdialog");
  await ask.getByText("Pasien kembali ke Belum Ada Dokter. Lanjutkan?").waitFor();
  await maya.waitForTimeout(400);
  await measure(maya, "dokter-lepas-1440", true, false);
  await ask.getByRole("button", { name: "Kembali" }).click();
  await ask.waitFor({ state: "detached" });
  for (const w of [390, 1440]) {
    await maya.setViewportSize({ width: w, height: 900 });
    await go(maya, "/pemeriksaan");
    await more("Serahkan ke Dokter Lain");
    await sheetOf(maya).getByRole("button", { name: "Serahkan" }).waitFor();
    await maya.waitForTimeout(500);
    await measure(maya, `dokter-serahkan-${w}`, true, false);
    if (w === 390) { await maya.keyboard.press("Escape"); await sheetOf(maya).waitFor({ state: "detached" }); }
  }
  await pickOption(sheetOf(maya).getByLabel("Dokter", { exact: true }), { label: "dr. Bima Prakoso" });
  await sheetOf(maya).getByRole("button", { name: "Serahkan" }).click();
  await said(maya, `${P.bunga.name} sekarang pasien dr. Bima Prakoso.`);
  await line(maya, P.bunga.name).waitFor({ state: "detached", timeout: 10_000 }); // before the 30 s renewal of the list
  check("handed on: she left Pasien Saya", !(await maya.locator("main:visible [data-slot=person], main:visible a:visible").allInnerTexts()).some((x) => x.includes(P.bunga.name)));

  // A colleague's patient: the question first, then the examination.
  await go(maya, `/pemeriksaan/${P.citra.visit}`);
  const start = maya.locator("form[aria-label^='Mulai pemeriksaan']:visible").first();
  check("a colleague's patient: Ambil Alih, never Mulai Pemeriksaan", await start.getByRole("button", { name: "Ambil Alih" }).count() === 1 && await maya.getByRole("button", { name: "Mulai Pemeriksaan" }).count() === 0);
  await start.getByRole("button", { name: "Ambil Alih" }).click();
  await start.getByText("Pasien ini untuk dr. Bima Prakoso. Ambil alih dan mulai pemeriksaan?").waitFor();
  for (const w of WIDTHS) { await maya.setViewportSize({ width: w, height: 900 }); await maya.waitForTimeout(250); await measure(maya, `dokter-ambil-alih-${w}`); }
  await start.getByRole("button", { name: "Batal" }).click();
  check("Batal takes nobody over", await start.getByRole("button", { name: "Ambil Alih" }).count() === 1);
  await maya.waitForTimeout(600); // one place pressed twice within 450 ms is one press (components/ui/layer-press.ts)
  await start.getByRole("button", { name: "Ambil Alih" }).click();
  await maya.waitForTimeout(600);
  await start.getByRole("button", { name: "Ya, Ambil Alih" }).click();
  await maya.getByRole("form", { name: "Pemeriksaan SOAP" }).first().waitFor();
  check("Ya, Ambil Alih begins the examination", true);

  // The colleague: told, and no longer the doctor of that patient.
  const bima = await open("bima", true);
  const told = await bell(bima);
  check("the colleague is told", told.includes("dokter") || told.includes("Dokter"), told.slice(0, 900));
  await measure(bima, "notifikasi-dokter-1440");
  await go(bima, "/pemeriksaan");
  const his = await main(bima);
  check("dr. Bima: Bunga came, Citra went", his.includes(P.bunga.name) && his.includes(P.dina.name) && !his.includes(P.citra.name), his.slice(0, 900));
  // A free patient begins at once; then nobody is without a doctor.
  await go(bima, `/pemeriksaan/${P.ayu.visit}`);
  await bima.getByRole("button", { name: "Mulai Pemeriksaan" }).first().click();
  await bima.getByRole("form", { name: "Pemeriksaan SOAP" }).first().waitFor();
  await go(bima, "/pemeriksaan?tampil=bebas");
  check("Belum Ada Dokter empty says so", (await main(bima)).includes("Semua pasien sudah ada dokternya."));
  await layouts(bima, "/pemeriksaan?tampil=bebas", "dokter-belum-ada-kosong");

  const sinta = await open("sinta", true);
  await go(sinta, "/pemeriksaan");
  check("one doctor in the branch: no tabs, her patient is there", (await sinta.getByRole("navigation", { name: "Pasien yang ditampilkan" }).count()) === 0 && (await main(sinta)).includes(P.wati.name) && !/Belum Ada Dokter|Belum ada dokter/.test(await main(sinta)), (await main(sinta)).slice(0, 600));
  await layouts(sinta, "/pemeriksaan", "dokter-satu");

  const fh = await open("fh", true);
  await go(fh, "/pemeriksaan?tampil=semua");
  await line(fh, P.dina.name).getByRole("button", { name: `Aksi lain untuk ${P.dina.name}` }).click();
  await fh.getByRole("menuitem", { name: "Atur Dokter" }).click();
  await pickOption(sheetOf(fh).getByLabel("Dokter", { exact: true }), { label: "Belum ditentukan" });
  await sheetOf(fh).getByRole("button", { name: "Simpan" }).click();
  await said(fh, `${P.dina.name} kembali ke Belum Ada Dokter.`);
  check("the facility head gives a patient back to nobody", true);

  // Nurses.
  const dita = await open("dita");
  const eka = await open("eka");
  await go(dita, "/ruang"); await go(eka, "/ruang"); // both see Ratna free
  current = dita;
  await layouts(dita, "/ruang", "ruang-tim");
  await go(dita, "/ruang?tampil=saya");
  check("Tugas saya empty says what to do", (await main(dita)).includes("Belum ada pasien untuk Anda hari ini. Tekan Ambil pada pasien di Semua pasien."));
  await layouts(dita, "/ruang?tampil=saya", "ruang-tugas-saya-kosong");
  await go(dita, "/ruang");
  const form = (p: Page, word: string, name: string) => p.locator(`main:visible form[aria-label="${word}: ${name}"]:visible`).first();
  const word = (p: Page, w: string, name: string) => form(p, w, name).getByRole("button", { name: `${w}: ${name}` });
  await word(dita, "Ambil", P.ratna.name).click();
  await word(dita, "Lepas", P.ratna.name).waitFor();
  check("Ambil: hers, with the hour", /Ratna Wulandari[\s\S]{0,200}Anda, \d{2}[.:]\d{2}/.test(await main(dita)), (await main(dita)).slice(0, 1500));
  current = eka;
  await word(eka, "Ambil", P.ratna.name).click();
  await eka.getByText(/Sudah diambil Ners Dita, \d{2}[.:]\d{2}\. Pilih pasien lain, atau tekan Ambil Alih\./).first().waitFor();
  check("the second Ambil is refused and names who was first", true);
  for (const w of WIDTHS) { await eka.setViewportSize({ width: w, height: 900 }); await eka.waitForTimeout(250); await measure(eka, `ruang-sudah-diambil-${w}`); }
  await word(eka, "Ambil Alih", P.ratna.name).click();
  await form(eka, "Ambil Alih", P.ratna.name).getByText(/Pasien ini sudah diambil Ners Dita pukul \d{2}[.:]\d{2}\. Ambil alih\?/).waitFor();
  for (const w of WIDTHS) { await eka.setViewportSize({ width: w, height: 900 }); await eka.waitForTimeout(250); await measure(eka, `ruang-ambil-alih-${w}`); }
  check("the question takes the place of the refusal", !(await eka.getByText(/^Sudah diambil Ners Dita/).first().isVisible().catch(() => false)));
  await form(eka, "Ambil Alih", P.ratna.name).getByRole("button", { name: "Ya, Ambil Alih" }).click();
  await word(eka, "Lepas", P.ratna.name).waitFor();
  const lost = await bell(dita);
  check("Ners Dita is told that a colleague took over", lost.includes("Pasien di ruang diambil alih atau diserahkan"), lost.slice(0, 900));
  await go(eka, "/ruang");
  await word(eka, "Lepas", P.ratna.name).click();
  await word(eka, "Ambil", P.ratna.name).waitFor();
  check("Lepas: she is free again", true);

  // Lepas while a treatment runs: an older page still shows it.
  current = dita;
  await go(dita, "/ruang");
  await word(dita, "Ambil", P.ratna.name).click();
  await word(dita, "Lepas", P.ratna.name).waitFor();
  const old = dita;
  const tab = await (dita as unknown as { context(): { newPage(): Promise<Page> } }).context().newPage();
  await go(tab, `/ruang/${P.ratna.visit}`);
  current = tab;
  await tab.getByLabel(/Identitas pasien sudah dicocokkan/).check();
  const begin = tab.getByRole("form", { name: "Mulai Facial Hidrasi" });
  await pickOption(begin.getByLabel("Pelaksana"), { label: "Ners Dita" });
  await go(old, "/ruang"); // just before the start: the list renews itself every 30 s and would show the running treatment
  await word(old, "Lepas", P.ratna.name).waitFor();
  await begin.getByRole("button", { name: /^Mulai/ }).click();
  await tab.getByRole("timer").first().waitFor();
  current = old;
  await word(old, "Lepas", P.ratna.name).click();
  await old.getByText("Tindakan masih berjalan. Serahkan ke rekan, atau minta rekan menekan Ambil Alih.").first().waitFor();
  check("Lepas while a treatment runs is refused with the way out", true);
  await old.waitForTimeout(400); // the pressed button is back at its full size
  await measure(old, "ruang-lepas-ditolak-1440");

  // Pindah Ruang with the room in use, then Serahkan ke Rekan with a message.
  current = tab;
  for (const w of [390, 820, 1440]) {
    await tab.setViewportSize({ width: w, height: 900 });
    await go(tab, `/ruang/${P.ratna.visit}`);
    await measure(tab, `ruang-berjalan-${w}`);
    await tab.getByRole("button", { name: `Pindah ruang ${P.ratna.name}` }).click();
    await sheetOf(tab).getByText(/Ruang Tindakan 2 sedang dipakai sejak \d{2}[.:]\d{2}/).waitFor();
    await tab.waitForTimeout(500);
    await measure(tab, `ruang-pindah-${w}`, true, false);
    if (w !== 1440) { await tab.keyboard.press("Escape"); await sheetOf(tab).waitFor({ state: "detached" }); }
  }
  check("Pindah Ruang says that the other room is in use", true);
  await pickOption(sheetOf(tab).getByLabel("Ruang tujuan"), { label: "Ruang Tindakan 2" });
  await sheetOf(tab).getByRole("button", { name: "Pindahkan" }).click();
  await sheetOf(tab).waitFor({ state: "detached" });
  await go(tab, `/ruang/${P.ratna.visit}`);
  check("she is in the new room; a warning never blocks", /Ruang Tindakan 2 · Facial Hidrasi/.test(await main(tab)), (await main(tab)).slice(0, 900));
  for (const w of [390, 1440]) {
    await tab.setViewportSize({ width: w, height: 900 });
    await go(tab, `/ruang/${P.ratna.visit}`);
    await tab.getByRole("button", { name: `Serahkan ${P.ratna.name} ke rekan` }).click();
    await sheetOf(tab).getByRole("button", { name: "Serahkan" }).waitFor();
    await tab.waitForTimeout(500);
    await measure(tab, `ruang-serahkan-${w}`, true, false);
    if (w === 390) { await tab.keyboard.press("Escape"); await sheetOf(tab).waitFor({ state: "detached" }); }
  }
  await pickOption(sheetOf(tab).getByRole("combobox", { name: "Rekan" }), { label: "Ners Eka" });
  await sheetOf(tab).getByLabel(/^Pesan untuk rekan/).fill("Masker dibuka pukul 14.30, lalu serum. Pasien minta selimut tambahan dan ingin dibangunkan bila tertidur.");
  await sheetOf(tab).getByRole("button", { name: "Serahkan" }).click();
  await sheetOf(tab).waitFor({ state: "detached" });
  await go(tab, `/ruang/${P.ratna.visit}`);
  check("handed on: the colleague has her, the performer stays, no Serahkan any more", /Dijaga: Ners Eka/.test(await main(tab)) && (await tab.getByRole("button", { name: `Serahkan ${P.ratna.name} ke rekan` }).count()) === 0, (await main(tab)).slice(0, 900));
  current = eka;
  await go(eka, "/ruang");
  const boardNow = await main(eka);
  check("the board of the colleague: hers, the performer beside it, the message", /Dijaga: Anda · Pelaksana: Ners Dita/.test(boardNow) && /Pesan dari Ners Dita: Masker dibuka/.test(boardNow), boardNow.slice(0, 1500));
  await layouts(eka, "/ruang", "ruang-papan");
  await layouts(eka, `/ruang/${P.ratna.visit}`, "ruang-diterima");
  await go(eka, "/ruang?tampil=saya");
  check("Tugas saya holds both running patients", (await main(eka)).includes(P.umi.name) && (await main(eka)).includes(P.ratna.name));

  // Last (0676): the doctor a visit was given to, in Ruang and in Tugas saya of that doctor; also for a patient who walked in.
  current = dita;
  await go(dita, "/ruang");
  const lineIn = async (x: Patient) => line(dita, x.name).innerText();
  const [came, walked] = [await lineIn(P.tiara), await lineIn(P.vina)];
  check("Ruang: the doctor the visit was given to stands in the place of the booked one", /Dokter: dr\. Bima Prakoso/.test(came) && !/Janji dengan/.test(came), came);
  check("Ruang: a patient who walked in shows the doctor she was given to", /Dokter: dr\. Bima Prakoso/.test(walked), walked);
  await layouts(dita, "/ruang", "ruang-dokter");
  current = bima;
  await go(bima, "/ruang?tampil=saya");
  const tasks = await main(bima);
  check("Tugas saya of that doctor holds both", tasks.includes(P.tiara.name) && tasks.includes(P.vina.name), tasks.slice(0, 900));
  await measure(bima, "ruang-tugas-dokter-1440");

  check("no long dash on any page", Object.values(report.layout as Record<string, { dash?: boolean }>).every((x) => !x.dash), Object.entries(report.layout as Record<string, { dash?: boolean }>).filter(([, x]) => x.dash).map(([n]) => n));
} catch (e) {
  report.error = String(e).slice(0, 2500);
  if (current) await (current as Page).screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => undefined);
  process.exitCode = 1;
} finally {
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  await browser.close();
}
}
