// T-043 browser evidence (UX-33, PR-48) at 390/820/1180/1440 and 200 % text. Done when: shifts and leave
// persist per branch (the module-level availability is proven in tests/scheduling). The Manager opens
// Jadwal Praktik from the menu, sees the branch hours, saves next week (a shift with a break for two
// doctors), gets the overlap refusal with the posted values kept, records and cancels a leave, filters by
// role (filtered-empty for therapists). In a branch of 69 people a manager is told that the roster ends, fills a week with the chips, sees the count under the
// grid and repeats it (JDW-02, 09, 14, 15; second round A28: search, one bar that stays, the day on a phone); a nurse reads her own month. The Owner switches branch; the FO has no access. No console error.
// Seed: tests/ui/seeds/jadwal-staf.seed.ts — run: pnpm ui:run tests/ui/jadwal-staf.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pickOption } from "./_select.ts";
import { targetBad, targets } from "./support/layout.ts";
import { loaded } from "./support/loaded.ts";

// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/jadwal-staf.spec.ts out-dir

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
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; people: Record<string, { email: string; staffId: string }>; kemang: string; makassar: string; bintaro: string };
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
  waitFor(o?: { state?: "hidden"; timeout?: number }): Promise<void>; click(): Promise<void>; fill(v: string): Promise<void>; innerText(): Promise<string>; textContent(): Promise<string | null>; count(): Promise<number>;
  check(): Promise<void>; inputValue(): Promise<string>; selectOption(v: string | object): Promise<unknown>; evaluateAll<T>(f: (e: Element[]) => T): Promise<T>; allInnerTexts(): Promise<string[]>; getByText(t: string | RegExp, o?: { exact?: boolean }): Locator;
  evaluate<T>(f: (e: Element) => T): Promise<T>; focus(): Promise<void>; isVisible(): Promise<boolean>;
};
type Dialog = { message(): string; accept(): Promise<void>; dismiss(): Promise<void> };
type Page = {
  goto(u: string): Promise<unknown>; waitForURL(u: string | RegExp, o?: { waitUntil?: "load" | "commit" }): Promise<void>; waitForTimeout(ms: number): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void>;
  getByLabel(t: string, o?: { exact?: boolean }): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string): Locator; locator(s: string): Locator; url(): string;
  evaluate<T>(f: () => T): Promise<T>; screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>; addStyleTag(o: { content: string }): Promise<unknown>;
  on(e: "console", f: (m: { type(): string; text(): string }) => void): void;
  emulateMedia(o: { media: "print" | "screen" }): Promise<void>;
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
async function layouts(page: Page, path: string, name: string) {
  for (const w of [390, 820, 1180, 1440]) {
    for (const zoom of [1, 2]) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.goto(`${BASE}${path}`);
      await page.getByRole("heading", { level: 1 }).waitFor(); await loaded(page);
      if (zoom === 2) await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
      await page.waitForTimeout(150);
      const shoot = (zoom === 1 && w !== 1180) || (zoom === 2 && w === 390);
      await measure(page, `${name}-${w}${zoom === 2 ? "@200%" : ""}`, shoot ? `${name}-${w}${zoom === 2 ? "-200" : ""}` : undefined);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}
const onConsole = (m: { type(): string; text(): string }) =>
  m.type() === "error" && !m.text().includes("caret-color") && !m.text().includes("status of 404") && (report.console as string[]).push(m.text().slice(0, 200));

// A check that stands alone: what throws is a failure of this check, not of the ones after it.
const check = async (name: string, f: () => Promise<boolean>) => { flow.push([name, await f().catch((e) => { (report.threw as string[]).push(`${name}: ${String(e).split("\n")[0]}`); return false; })]); };
report.threw = [];

const browser = await chromium.launch();
let current: Page | null = null;
try {
  const ctxOf = (ip: string) => browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": ip } });
  // Next 16 keeps the previous page in the DOM, hidden (Activity, display:none): use the visible main only.
  const main = (p: Page) => p.locator("main:visible").innerText();
  const form = (p: Page, label: string) => p.locator(`main:visible form[aria-label="${label}"]`);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
  const addDays = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const monday = (d: string) => addDays(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));
  const next = monday(addDays(today, 7));
  const label = (d: string) => new Intl.DateTimeFormat("id-ID", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
  const doc1 = "dr. Ayu Lestari", doc2 = "dr. Bima Pratama";

  const mCtx = await ctxOf("203.0.113.91");
  const m = await mCtx.newPage();
  current = m;
  m.on("console", onConsole);
  await signIn(m, seed.people.mgr.email);
  // "/" is a placeholder outside the app shell: start from a page inside it, then use the menu.
  await m.goto(`${BASE}/pengaturan`);
  const menu = m.getByRole("navigation", { name: "Menu utama" });
  await menu.getByRole("link", { name: "Jadwal Praktik" }).click(); // in the group of this page (Staf & Pengaturan), which starts open (UX4D-03)
  await m.waitForURL(/\/jadwal-staf/);
  await m.getByRole("heading", { name: "Jadwal Praktik", exact: true }).waitFor();
  // The title is also in the Suspense fallback: wait for the streamed body (its hours heading) before reading the page (W20 round 3).
  await m.locator("main:visible").getByRole("heading", { level: 2, name: /^Jam buka & libur / }).waitFor();
  // The page writes times the Indonesian way, 07.00 (`dot()` in page.tsx since HYG-AUDIT-1); the spec had kept "07:00" (W20 round 3).
  const first = await main(m);
  flow.push(["the Manager opens Jadwal Praktik from the menu and sees the branch hours and the roster", first.includes("Jam buka & libur Cabang Kemang") && first.includes("07.00–22.00") && first.includes(doc1) && first.includes("Ners Citra")]);
  await layouts(m, `/jadwal-staf?minggu=${next}`, "week");
  await m.goto(`${BASE}/jadwal-staf?minggu=${next}`);
  const wk = form(m, "Jadwal minggu ini");
  const who = (n: string, d: string) => `${n}, ${label(d)}`;
  const tue = addDays(next, 1);
  // A cell shows its hours as text and opens the four times beside it; its accessible name says what it holds.
  const cell = (n: string, d: string) => form(current!, "Jadwal minggu ini").getByRole("button", { name: `Jam kerja ${who(n, d)}:` });
  const held = async (n: string, d: string) => ((await cell(n, d).getAttribute("aria-label")) ?? "").split(": ")[1];
  const setHours = async (n: string, d: string, times: [string, string][]) => {
    await cell(n, d).click();
    const pop = current!.getByRole("dialog", { name: `Ubah jam ${who(n, d)}` });
    for (const [l, v] of times) await pop.getByLabel(`${l} ${who(n, d)}`, { exact: true }).fill(v);
    await pop.getByRole("button", { name: "Pakai Jam Ini" }).click();
    await cell(n, d).waitFor(); // back in reach once the box is closed
  };
  await setHours(doc1, next, [["Mulai kerja", "09:00"], ["Selesai kerja", "17:00"], ["Mulai istirahat", "12:00"], ["Selesai istirahat", "13:00"]]);
  await setHours("Ners Citra", tue, [["Mulai kerja", "08:00"], ["Selesai kerja", "12:00"]]);
  await setHours(doc2, tue, [["Mulai kerja", "13:00"], ["Selesai kerja", "24:00"]]);
  await wk.getByRole("button", { name: "Simpan Jadwal" }).click();
  await wk.getByText("Jadwal minggu ini tersimpan.").waitFor();
  await m.reload();
  await cell(doc2, tue).waitFor();
  const kept = await held(doc2, tue);
  const brk = await held(doc1, next);
  flow.push(["a week with a break and a shift to 24:00 is saved and shown after a reload", kept === "13.00–24.00" && brk === "09.00–17.00, istirahat 12.00–13.00"]);
  // A break outside the shift: refused with its copy; the posted values stay in the fields.
  const wk2 = form(m, "Jadwal minggu ini");
  const WRONG = "13.00–24.00, Istirahat harus di dalam jam kerja., istirahat 10.00–11.00, belum disimpan"; // the box itself says why it cannot be saved
  await setHours(doc2, tue, [["Mulai istirahat", "10:00"], ["Selesai istirahat", "11:00"]]);
  await wk2.getByRole("button", { name: "Simpan Jadwal" }).click();
  await form(m, "Jadwal minggu ini").locator("p[role=alert]").waitFor();
  const err = await form(m, "Jadwal minggu ini").locator("p[role=alert]").innerText();
  const still = await held(doc2, tue);
  flow.push(["a break outside the shift is refused with its copy and the posted values stay", err.includes(`${doc2}, `) && err.includes("Istirahat harus di dalam jam kerja. Belum ada yang disimpan.") && still === WRONG]);
  await m.screenshot({ path: `${OUT}/week-refused-1440.png`, fullPage: true });
  // Leave: record and cancel.
  await m.locator("main:visible #catat-cuti > summary").click(); // the leave form waits closed under "Catat cuti atau izin"
  const lf = form(m, "Catat ketidakhadiran");
  await pickOption(lf.getByLabel("Staf", { exact: true }), { label: doc1 });
  await pickOption(lf.getByLabel("Jenis", { exact: true }), "leave");
  await lf.getByLabel("Tanggal", { exact: true }).fill(`${addDays(next, 3)} sampai ${addDays(next, 4)}`);
  await lf.getByLabel("Alasan", { exact: true }).fill("Cuti tahunan");
  await lf.getByRole("button", { name: "Catat" }).click();
  await m.locator("main:visible").getByRole("list", { name: "Cuti dan izin minggu ini" }).waitFor();
  const leaveText = await m.locator("main:visible").getByRole("list", { name: "Cuti dan izin minggu ini" }).innerText();
  const marked = (await main(m)).includes("Tidak hadir");
  flow.push(["a leave is recorded, listed and marked in the grid", leaveText.includes(doc1) && /^Cuti$/m.test(leaveText) && leaveText.includes("Cuti tahunan") && marked]);
  await measure(m, "week-leave-1440", "week-leave-1440");
  await m.locator("main:visible").getByRole("button", { name: `Batalkan Cuti ${doc1}` }).click(); // asks for the reason in a dialog
  const cancel = m.getByRole("alertdialog").locator(`form[aria-label^="Batalkan Cuti ${doc1}"]`);
  await cancel.getByLabel("Alasan pembatalan", { exact: true }).fill("Jadwal berubah");
  await cancel.getByRole("button", { name: "Batalkan" }).click();
  await m.getByText("Tidak ada staf yang cuti atau izin minggu ini.").waitFor();
  flow.push(["a leave is cancelled and leaves the list", true]);
  // Role filter: Terapis → filtered-empty; Dokter → only doctors.
  // The refused hours above are still in the grid: a link that puts another grid here asks first, and reloading asks too.
  const role = async (name: string) => { await m.locator("main:visible").getByRole("button", { name: /^Peran:/ }).click(); await m.getByRole("menuitem", { name, exact: true }).click(); };
  let asked = "";
  m.once("dialog", (d: Dialog) => { asked = d.message(); void d.dismiss(); });
  await role("Terapis");
  await m.waitForTimeout(500);
  await m.keyboard.press("Escape"); // staying leaves the menu open, and an open menu hides the grid from getByRole
  await m.getByRole("menu").waitFor({ state: "hidden" });
  const stays = !m.url().includes("peran=") && (await held(doc2, tue)) === WRONG;
  const reloadAsks = await m.evaluate(() => { const e = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
  flow.push(["unsaved hours: another role asks first, and staying keeps them; a reload asks too", asked === "1 perubahan jadwal belum disimpan dan akan hilang. Tetap pindah?" && stays && reloadAsks]);
  m.once("dialog", (d: Dialog) => { void d.accept(); });
  await role("Terapis");
  await m.getByText("Tidak ada staf dengan peran Terapis di cabang ini.").waitFor();
  await role("Dokter");
  await m.waitForURL(/peran=doctor/);
  // The grid only (the leave form's staff list names everyone on purpose).
  const docs = await form(m, "Jadwal minggu ini").innerText();
  // Saving under the Dokter filter keeps the nurse's shift (impl review r1 P1).
  await setHours(doc1, tue, [["Mulai kerja", "10:00"], ["Selesai kerja", "12:00"]]);
  await form(m, "Jadwal minggu ini").getByRole("button", { name: "Simpan Jadwal" }).click();
  await form(m, "Jadwal minggu ini").getByText("Jadwal minggu ini tersimpan.").waitFor();
  await m.goto(`${BASE}/jadwal-staf?minggu=${next}&peran=nurse`);
  await cell("Ners Citra", tue).waitFor();
  const nurse = await held("Ners Citra", tue);
  flow.push(["the role filter shows filtered-empty for therapists and only doctors; a save there keeps the nurse's shift",
    docs.includes(doc1) && docs.includes(doc2) && !docs.includes("Ners Citra") && !docs.includes("FO Sintetis") && nurse === "08.00–12.00"]);
  // N06: the empty week after it takes last week's hours; nothing is stored until Simpan Jadwal, so a reload is empty again.
  await m.goto(`${BASE}/jadwal-staf?minggu=${addDays(next, 7)}`);
  await m.getByRole("button", { name: "Salin dari Minggu…" }).click();
  await m.getByRole("button", { name: /^Minggu lalu/ }).click();
  await m.getByText(/hari kerja disalin dari minggu sebelumnya/).waitFor();
  const copied = await held("Ners Citra", addDays(tue, 7));
  m.once("dialog", (d: Dialog) => { void d.accept(); });
  await m.goto(`${BASE}/jadwal-staf?minggu=${addDays(next, 7)}`);
  await cell("Ners Citra", addDays(tue, 7)).waitFor();
  flow.push(["Salin dari Minggu, Minggu lalu, fills the form and saves nothing", copied === "08.00–12.00, belum disimpan" && (await held("Ners Citra", addDays(tue, 7))) === "belum dijadwalkan"]);
  // the repeated week has hours and the one before it has none: nothing to take in turn. Saving fills the shown week, and the answer stays.
  const mSheet = m.getByRole("dialog").filter({ hasText: "Ulangi jadwal" });
  await m.getByRole("button", { name: "Ulangi Sampai…" }).click();
  await mSheet.getByRole("button", { name: "Lihat Hasilnya" }).waitFor();
  const turns = await mSheet.getByText("Dua minggu bergantian").count();
  await mSheet.getByLabel("Sampai tanggal", { exact: true }).fill(addDays(next, 13));
  await m.keyboard.press("Tab");
  await mSheet.getByRole("button", { name: "Lihat Hasilnya" }).click();
  await mSheet.getByRole("button", { name: "Simpan Semua Minggu" }).waitFor();
  await m.waitForTimeout(1700);
  await mSheet.getByRole("button", { name: "Simpan Semua Minggu" }).click();
  await mSheet.getByText(/hari kerja diisi sampai/).waitFor();
  await m.waitForTimeout(800); // the page behind it is drawn again
  const answered = await mSheet.getByText(/hari kerja diisi sampai/).count();
  const onSaid = await m.evaluate(() => Boolean(document.activeElement?.matches("[data-slot=repeat-answer]") && document.activeElement.querySelector("[data-slot=form-ok]")));
  flow.push(["two weeks in turn is offered only when the earlier one has hours", turns === 0]);
  flow.push(["the answer of a repeat stays when the shown week was filled by it, and has the focus", answered === 1 && onSaid]);
  await layouts(m, `/jadwal-staf/cetak?minggu=${next}`, "print");
  const paper = await m.locator("main:visible [data-print=a4]").innerText(); // the paper, not the note beside it that says what is left out
  flow.push(["the printed schedule names the doctors and their hours, no nurse and no leave", paper.includes(doc1) && paper.includes(doc2) && !paper.includes("Ners Citra") && !/cuti|sakit/i.test(paper)]);
  await m.setViewportSize({ width: 390, height: 900 });
  const box = m.getByRole("region", { name: "Tabel jadwal praktik dokter" });
  await box.focus();
  const wide = await box.evaluate((e: Element) => ({ more: e.scrollWidth > e.clientWidth, held: e === document.activeElement }));
  const cue = m.locator("main:visible").getByText("Geser tabel ke samping untuk melihat hari lain.");
  const said = await cue.isVisible();
  await m.emulateMedia({ media: "print" });
  await m.setViewportSize({ width: 680, height: 960 }); // the 180 mm an A4 sheet leaves between its margins
  const onPaper = await m.locator("main:visible [data-print=a4] table").evaluate((t: Element) => t.scrollWidth <= document.documentElement.clientWidth && t.getBoundingClientRect().right <= innerWidth);
  const cuePrinted = await cue.isVisible();
  await m.emulateMedia({ media: "screen" });
  await m.setViewportSize({ width: 1440, height: 900 });
  flow.push(["the week scrolls by keyboard on a phone and says so; on paper all seven days fit and the sentence is gone", wide.more && wide.held && said && onPaper && !cuePrinted]);
  await m.goto(`${BASE}/jadwal-staf?minggu=${next}&peran=doctor`);
  await cell(doc1, next).waitFor();
  await m.setViewportSize({ width: 390, height: 900 });
  await m.screenshot({ path: `${OUT}/week-doctors-390.png`, fullPage: true });
  await m.setViewportSize({ width: 1440, height: 900 });
  await mCtx.close();

  // JDW-15, 02, 09: a branch of 69 people, from "the roster ends" to four filled weeks.
  const bCtx = await ctxOf("203.0.113.94");
  const b = await bCtx.newPage();
  current = b;
  b.on("console", onConsole);
  await signIn(b, seed.people.b_manager.email);
  await b.goto(`${BASE}/ringkasan/cabang`);
  const ends = b.locator("main:visible [data-slot=notice]").filter({ hasText: "Jadwal Praktik terisi sampai" });
  await ends.waitFor();
  await layouts(b, "/ringkasan/cabang", "home");
  await b.goto(`${BASE}/ringkasan/cabang`);
  await ends.getByRole("link", { name: "Isi Jadwal" }).click();
  await b.waitForURL(/jadwal-staf\?.*minggu=/);
  const opened = b.url(); // the pharmacists stop on Saturday and never work on a Sunday: the first empty day is the Monday after it (A28-8)
  flow.push(["the home opens the first empty day, not a weekday on which that role never works", opened.includes(`minggu=${next}&hari=${next}`)]);
  await b.goto(`${BASE}/jadwal-staf?minggu=${next}`);
  const nurse1 = "Ners Rina", nurse2 = "Ners Dewi";
  const grid = () => form(b, "Jadwal minggu ini");
  const boxOf = (n: string, d: string) => grid().getByRole("button", { name: new RegExp(`^Jam kerja ${n.replace(".", "\\.")} .*${label(d)}:`) });
  const hold = async (n: string, d: string) => ((await boxOf(n, d).getAttribute("aria-label")) ?? "").split(": ")[1];
  await boxOf(nurse1, next).waitFor();
  flow.push(["the manager's home says until when the roster is filled and opens the week of the first empty day, which says so too", (await main(b)).includes("Setelah itu pasien belum bisa booking.") && (await hold(nurse1, next)) === "belum dijadwalkan"]);
  await check("the link names a day, a phone opens that day, and it stays when a role is chosen", async () => {
    await b.setViewportSize({ width: 390, height: 844 });
    await b.goto(`${BASE}/jadwal-staf?minggu=${next}&hari=${addDays(next, 3)}`);
    await boxOf(nurse1, addDays(next, 3)).waitFor();
    const on = async () => ((await grid().getByRole("group", { name: "Pilih hari" }).getByRole("button", { pressed: true }).getAttribute("aria-label")) ?? "").startsWith(label(addDays(next, 3)));
    const first = await on();
    await b.locator("main:visible").getByRole("button", { name: /^Peran:/ }).click();
    await b.getByRole("menuitem", { name: "Terapis", exact: true }).click();
    await b.waitForURL(/peran=therapist/);
    await grid().locator("section:visible").getByText(/^Terapis /).first().waitFor();
    await grid().locator("section:visible").getByText(/^Ners /).first().waitFor({ state: "hidden" });
    return first && (await on());
  });
  await check("in the week itself a phone goes to the first empty day; a wide screen, where every day is in sight, has no such button", async () => {
    await b.goto(`${BASE}/jadwal-staf?minggu=${next}`);
    await boxOf(nurse1, next).waitFor();
    const days = grid().getByRole("group", { name: "Pilih hari" });
    await days.getByRole("button", { name: label(addDays(next, 4)) }).click();
    const go = b.locator("main:visible").getByRole("button", { name: "Buka hari kosong pertama" });
    await go.click();
    const there = ((await days.getByRole("button", { pressed: true }).getAttribute("aria-label")) ?? "").startsWith(label(next));
    await days.getByRole("button", { name: label(addDays(next, 4)) }).click(); // offered again: gone on a wide screen is then no accident
    await go.waitFor();
    await b.setViewportSize({ width: 1440, height: 900 });
    return there && !(await go.isVisible());
  });
  await check("a phone that shows the first empty day offers no way to it: after the link and after the button, which leaves the focus on that day", async () => {
    await b.setViewportSize({ width: 390, height: 844 });
    await b.goto(`${BASE}/jadwal-staf?minggu=${next}&hari=${next}`);
    await boxOf(nurse1, next).waitFor();
    const days = grid().getByRole("group", { name: "Pilih hari" });
    const go = b.locator("main:visible").getByRole("button", { name: "Buka hari kosong pertama" });
    const said = await b.locator("main:visible [data-slot=notice]").filter({ hasText: "Jadwal Praktik terisi sampai" }).count();
    const arrived = await go.count();
    await days.getByRole("button", { name: label(addDays(next, 2)) }).click();
    await go.click();
    const focused = await b.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? "");
    return said === 1 && arrived === 0 && (await go.count()) === 0 && focused.startsWith(label(next));
  });
  await check("a search that hides nobody refuses neither Salin nor Ulangi", async () => {
    await b.goto(`${BASE}/jadwal-staf?minggu=${next}&peran=doctor`);
    const find = grid().getByLabel("Cari staf di jadwal");
    await find.fill("dr.");
    await b.getByRole("button", { name: "Ulangi Sampai…" }).click();
    const opens = await b.getByRole("dialog").waitFor({ timeout: 5000 }).then(() => true, () => false);
    if (opens) await b.keyboard.press("Escape");
    await b.getByRole("button", { name: "Salin dari Minggu…" }).click();
    await b.getByRole("button", { name: /^Minggu lalu/ }).click();
    await b.waitForTimeout(300);
    const copied = (await grid().getByText(/perubahan belum disimpan/).count()) > 0;
    await b.evaluate(() => window.addEventListener("beforeunload", (e) => e.stopImmediatePropagation(), { capture: true })); // nothing here is kept
    return opens && copied;
  });
  await b.setViewportSize({ width: 1440, height: 900 });
  await layouts(b, `/jadwal-staf?minggu=${next}`, "busy");
  await b.goto(`${BASE}/jadwal-staf?minggu=${next}`);
  await boxOf(nurse1, next).waitFor();
  const chips = grid().getByRole("group", { name: "Isi cepat" });
  // A28-3: nothing to save, nothing in the way; the first change brings the bar back into view.
  const atFoot = () => grid().locator("[data-slot=save-bar]").evaluate((e: Element) => ({ position: getComputedStyle(e).position, seen: e.getBoundingClientRect().top < innerHeight }));
  const dayButtons = b.locator("main:visible").getByRole("group", { name: "Pilih hari" });
  const shownDay = async () => (await dayButtons.getByRole("button", { pressed: true }).getAttribute("aria-label")) ?? "";
  await b.setViewportSize({ width: 390, height: 844 });
  const clean = await atFoot();
  await dayButtons.getByRole("button", { name: label(addDays(next, 3)) }).click();
  const pick = async (name: string) => { await b.locator("main:visible").getByRole("button", { name: /^Peran:/ }).click(); await b.getByRole("menuitem", { name, exact: true }).click(); };
  await pick("Terapis");
  await b.waitForURL(/peran=therapist/);
  await grid().locator("section:visible").getByText(/^Terapis /).first().waitFor();
  await grid().locator("section:visible").getByText(/^Ners /).first().waitFor({ state: "hidden" });
  const kept3 = await shownDay();
  await chips.getByRole("button").first().click();
  const first3 = grid().locator("section:visible").getByRole("button", { name: /^Jam kerja/ }).first();
  const filledDay = (await first3.getAttribute("aria-label")) ?? "";
  await first3.click();
  flow.push(["on a phone the chosen day stays when a role is chosen, and the box that is filled is of that day (A28-2)", kept3.startsWith(label(addDays(next, 3))) && filledDay.includes(label(addDays(next, 3)))]);
  const changedFoot = await atFoot();
  flow.push(["on a phone the save bar stays in view only when there is something to save (A28-3)", clean.position === "static" && changedFoot.position === "sticky" && changedFoot.seen]);
  // A28-5, 6: hours and days in one bar that stays, small, and not with large text or in a low window.
  const bars: Record<string, unknown> = report.bars = {};
  const bar = async (w: number, h: number, zoom = false) => {
    await b.setViewportSize({ width: w, height: h });
    await b.evaluate(zoom ? () => { document.documentElement.style.fontSize = "200%"; } : () => { document.documentElement.style.fontSize = ""; });
    await b.evaluate(() => scrollTo(0, 1500));
    await b.waitForTimeout(200);
    const x = await grid().locator("[data-slot=week-bar]").evaluate((e: Element) => { const q = e.getBoundingClientRect(); return { stays: getComputedStyle(e).position === "sticky", inView: q.top >= 50 && q.bottom < innerHeight / 2, share: q.height / innerHeight }; });
    bars[`${w}x${h}${zoom ? "@200%" : ""}`] = x;
    return x;
  };
  const fixed = [await bar(1440, 900), await bar(1366, 640), await bar(820, 1180), await bar(390, 844), await bar(390, 640)];
  await b.screenshot({ path: `${OUT}/bar-390.png` });
  const moves = [await bar(1440, 900, true), await bar(820, 1180, true), await bar(390, 844, true), await bar(844, 390), await bar(1366, 600)];
  await bar(1440, 900);
  flow.push(["hours and days stay in view while the list scrolls, in at most a third of the window; not with text at 200% nor in a low window (A28-5, 6)", fixed.every((x) => x.stays && x.inView && x.share <= 1 / 3) && moves.every((x) => !x.stays)]);
  // Going back with Shift+Tab, what has the focus stands under the bar, also when the bar is high: a notice above it, a narrow phone, hours chosen.
  const hiddenFocus: Record<string, number> = report.hiddenFocus = {} as Record<string, number>;
  await check("with Shift+Tab nothing that has the focus is under the bar", async () => {
    for (const [w, h] of [[375, 740], [820, 1180], [1180, 700]]) { // 375 with the scroll bar of this browser: the width a 360 px phone has for the page
      await b.setViewportSize({ width: w, height: h });
      await b.evaluate(() => { document.documentElement.style.setProperty("--notice", "48px"); });
      if ((await chips.getByRole("button", { pressed: true }).count()) === 0) await chips.getByRole("button").first().click();
      // a box in the middle of the list, 10 px under the edge of the bar, and the focus on the one after it
      await b.evaluate(() => {
        const all = [...document.querySelectorAll<HTMLElement>("main [role=region] button")].filter((x) => x.offsetParent);
        const [box, next] = all.slice(Math.floor(all.length / 2));
        const edge = () => box.closest("form")!.querySelector("[data-slot=week-bar]")!.getBoundingClientRect().bottom;
        box.scrollIntoView({ block: "center" });
        scrollBy({ top: box.getBoundingClientRect().top - (edge() - 10), behavior: "instant" });
        next.focus({ preventScroll: true });
      });
      await b.waitForTimeout(200);
      await b.keyboard.press("Shift+Tab");
      await b.waitForTimeout(400);
      const worst = await b.evaluate(() => {
        const a = document.activeElement as HTMLElement, bar = a.closest("form")!.querySelector("[data-slot=week-bar]")!;
        if (!a.closest("[role=region]") || getComputedStyle(bar).position !== "sticky") throw new Error(`no sticky bar, or the focus is elsewhere: ${getComputedStyle(bar).position}, ${a.ariaLabel}`);
        return bar.getBoundingClientRect().bottom - a.getBoundingClientRect().top;
      });
      hiddenFocus[`${w}x${h}`] = Math.round(worst);
    }
    await b.evaluate(() => { document.documentElement.style.removeProperty("--notice"); });
    return Object.values(hiddenFocus).every((x) => x <= 0);
  });
  await bar(1440, 900);
  // A28-13: the search hides rows, and the form still holds every box.
  b.once("dialog", (d: Dialog) => { void d.accept(); });
  await b.goto(`${BASE}/jadwal-staf?minggu=${next}`);
  await boxOf(nurse1, next).waitFor();
  const inputs = () => grid().locator('input[type="hidden"][name^="s_"]').count();
  const all = await inputs();
  const search = grid().getByLabel("Cari staf di jadwal");
  await search.fill("ners dewi");
  await b.keyboard.press("Enter"); // no save
  const rowsLeft = await grid().locator("section").first().getByRole("button", { name: /^Jam kerja/ }).count();
  const found = rowsLeft === 1 && (await boxOf(nurse2, next).isVisible()) && (await inputs()) === all && (await grid().locator("p[role=alert], [data-slot=form-ok]").count()) === 0;
  await search.fill("zzz");
  const nobody = await grid().getByText("Tidak ada staf bernama “zzz”.").isVisible();
  await search.fill("");
  flow.push(["a name is found without losing a box of the form, and a role says how many it has (A28-13)", found && nobody && (await grid().innerText()).includes("Perawat (18)")]);
  await check("the place of the answer of the search is there before there is an answer", async () => (await grid().locator("p[role=status][data-slot=search-said]").count()) === 1);
  await check("while a name is searched, Ulangi and Salin fill nobody and say why", async () => {
    await search.fill("ners dewi");
    await b.getByRole("button", { name: "Ulangi Sampai…" }).click();
    await b.waitForTimeout(400);
    const sheets = await b.getByRole("dialog").count();
    if (sheets) { await b.keyboard.press("Escape"); return false; }
    const why = (await grid().locator("[data-slot=copy-week]").innerText()).includes("Hapus pencarian nama dulu");
    await b.getByRole("button", { name: "Salin dari Minggu…" }).click();
    await b.getByRole("button", { name: /^Minggu lalu/ }).click();
    await b.waitForTimeout(300);
    const empty = (await hold(nurse2, next)) === "belum dijadwalkan" && (await grid().getByText(/perubahan belum disimpan/).count()) === 0;
    return why && empty && (await search.inputValue()) === "ners dewi" && (await grid().locator("[data-slot=copy-week]").innerText()).includes("Hapus pencarian nama dulu");
  });
  await search.fill("");
  await check("the count is read with its pauses and names the half that is short", async () =>
    /^Dokter: siang 0 · , malam 0\. Kurang siang dan malam, minggu lalu siang \d+ · , malam \d+$/.test(((await grid().locator("[data-slot=cover]").filter({ hasText: "Dokter" }).first().textContent()) ?? "").trim()));
  // A28-12: this week and last week each on one line.
  const lines: number[] = [];
  for (const w of [1440, 1180, 820, 390]) {
    await b.setViewportSize({ width: w, height: 900 });
    lines.push(await grid().locator("[data-slot=cover][data-low]:visible").evaluateAll((e: Element[]) => Math.max(0, ...e.map((x) => x.getBoundingClientRect().height))));
  }
  await b.setViewportSize({ width: 1440, height: 900 });
  report.coverHeights = lines;
  flow.push(["the count under the grid needs two lines at most (A28-12)", lines.every((x) => x > 0 && x <= 52)]);
  const late = chips.getByRole("button", { name: /^13\.00–21\.00/ });
  await late.focus();
  await b.keyboard.press("Enter");
  await boxOf(nurse2, next).focus();
  const plain = (await boxOf(nurse2, next).getAttribute("aria-expanded")) === null;
  await b.keyboard.press("Enter");
  const byKey = await hold(nurse2, next);
  const shut = (await b.getByRole("dialog").count()) === 0;
  const heard = await grid().locator("[data-slot=chips-said]").innerText();
  await grid().getByRole("button", { name: new RegExp(`^Isi seminggu ${nurse1} `) }).click();
  await grid().getByText(/7 hari diisi 13\.00–21\.00/).waitFor();
  const row = await Promise.all([0, 1, 2, 3, 4, 5, 6].map((i) => hold(nurse1, addDays(next, i))));
  await chips.getByRole("button", { name: "Libur" }).click();
  await boxOf(nurse1, addDays(next, 6)).click();
  const freed = await hold(nurse1, addDays(next, 6));
  const inReach = await chips.evaluate((e: Element) => { const r = e.getBoundingClientRect(); return scrollY > 300 && r.top >= 50 && r.bottom < 300; }); // the nurses stand some screens down
  const emptied = await grid().locator("[data-slot=chips-said]").innerText();
  await b.screenshot({ path: `${OUT}/busy-chips-1440.png` });
  await boxOf(nurse1, addDays(next, 6)).focus();
  await b.keyboard.press("Escape");
  const calm = (await chips.getByRole("button", { pressed: true }).count()) === 0 && (await boxOf(nurse1, addDays(next, 6)).evaluate((e: Element) => e === document.activeElement));
  flow.push(["the line of the chips keeps telling about the names after the first box (A28-9)", heard.includes("Nama staf mengisi seminggu.")]);
  flow.push(["with a chip on: a box is no popup, what it took is said, and Escape in the grid ends it with the focus where it was",
    plain && heard.includes(nurse2) && heard.includes("13.00–21.00") && emptied.includes(nurse1) && emptied.includes("dikosongkan") && calm]);
  if (!calm) await chips.getByRole("button", { pressed: true }).click();
  await boxOf(nurse1, addDays(next, 6)).focus();
  await b.keyboard.press("Enter");
  await b.getByRole("dialog").waitFor();
  await b.keyboard.press("Escape");
  await b.getByRole("dialog").waitFor({ state: "hidden" });
  const escaped = (await b.getByRole("dialog").count()) === 0 && (await hold(nurse1, next)) === "13.00–21.00, belum disimpan";
  await boxOf(nurse1, addDays(next, 1)).click();
  await b.getByRole("dialog").getByRole("button", { name: "Kosongkan" }).click();
  await b.getByRole("dialog").waitFor({ state: "hidden" });
  flow.push(["Kosongkan empties the box, closes it and gives the focus back to it (A28-10)", (await hold(nurse1, addDays(next, 1))) === "belum dijadwalkan" && (await boxOf(nurse1, addDays(next, 1)).evaluate((e: Element) => e === document.activeElement))]);
  flow.push(["Escape in an open box closes only the box", escaped]);
  flow.push(["a chip fills a box by keyboard without opening it, a name takes the week, Libur empties a box, and the chips stay in view", byKey === "13.00–21.00, belum disimpan" && shut && row.every((x) => x === "13.00–21.00, belum disimpan") && freed === "belum dijadwalkan" && inReach]);
  await b.getByRole("button", { name: "Ulangi Sampai…" }).click();
  await b.getByText("Simpan Jadwal dulu, lalu ulangi.").waitFor();
  await b.getByRole("button", { name: "Salin dari Minggu…" }).click();
  let lag = 0; // how long an action of this page is held back
  await b.route("**/jadwal-staf**", async (r: { request(): { method(): string }; continue(): Promise<void> }) => { if (lag > 0 && r.request().method() === "POST") await new Promise((x) => setTimeout(x, lag)); await r.continue().catch(() => undefined); });
  lag = 2500;
  await b.getByRole("button", { name: /^Dua minggu lalu/ }).click(); // one more read, of a week the page did not load
  await b.keyboard.press("Escape");
  if ((await chips.getByRole("button", { pressed: true }).count()) === 0) await late.click();
  await boxOf("dr. Andi", next).click(); // his hours two weeks ago were 09.00–17.00
  await late.click();
  await grid().getByText(/hari kerja disalin dari minggu \d/).waitFor();
  lag = 0;
  flow.push(["hours typed while a copy is read stay", (await hold("dr. Andi", next)) === "13.00–21.00, belum disimpan"]);
  const count = await grid().locator("[data-slot=cover]").count();
  const nurses = await grid().locator("[data-slot=cover]").filter({ hasText: "Perawat" }).first().innerText();
  await b.screenshot({ path: `${OUT}/busy-filled-1440.png`, fullPage: true });
  await grid().getByRole("button", { name: "Simpan Jadwal" }).click();
  await grid().getByText("Jadwal minggu ini tersimpan.").waitFor();
  flow.push(["the copy of two weeks ago keeps what the chips filled; the count stands under every day, and a shared lunch hour is no hole", (await hold(nurse1, next)) === "13.00–21.00" && count === 21 && /siang\s*[1-9]/.test(nurses)]);
  const sheet = b.getByRole("dialog").filter({ hasText: "Ulangi jadwal" });
  const openSheet = async () => { await b.getByRole("button", { name: "Ulangi Sampai…" }).click(); await sheet.getByRole("button", { name: "Lihat Hasilnya" }).waitFor(); };
  await openSheet();
  await sheet.getByLabel("Sampai tanggal", { exact: true }).fill(addDays(next, 27));
  await b.keyboard.press("Tab");
  await sheet.getByRole("button", { name: "Lihat Hasilnya" }).click();
  await sheet.getByRole("list", { name: "Hasil per minggu" }).waitFor();
  const onPlan = await b.evaluate(() => Boolean(document.activeElement?.closest("[data-slot=repeat-plan]")));
  const savable = () => sheet.getByRole("button", { name: "Simpan Semua Minggu" }).count();
  const until = async (d: string) => { await sheet.getByLabel("Sampai tanggal", { exact: true }).fill(d); await b.keyboard.press("Tab"); };
  await until(addDays(next, 20));
  lag = 2500;
  await b.waitForTimeout(1700);
  await sheet.getByRole("button", { name: "Lihat Hasilnya" }).click();
  await b.waitForTimeout(700);
  const early = (await savable()) + (await sheet.getByRole("list", { name: "Hasil per minggu" }).count());
  lag = 0;
  await sheet.getByRole("list", { name: "Hasil per minggu" }).waitFor();
  await b.waitForTimeout(2500);
  await sheet.getByRole("button", { name: "Tutup" }).click();
  await sheet.waitFor({ state: "hidden" });
  await b.getByRole("button", { name: "Ulangi Sampai…" }).click();
  await sheet.waitFor();
  const old = await savable();
  flow.push(["the outcome takes the focus; an older one is never shown or savable while a new one is read, nor after reopening", onPlan && early === 0 && old === 0]);
  if (old > 0) await until(addDays(next, 26));
  await until(addDays(next, 27));
  await b.waitForTimeout(1700);
  await sheet.getByRole("button", { name: "Lihat Hasilnya" }).click();
  await sheet.getByRole("list", { name: "Hasil per minggu" }).waitFor();
  const perWeek = await sheet.getByRole("list", { name: "Hasil per minggu" }).getByRole("listitem").count();
  for (const w of [390, 820, 1440]) for (const zoom of w === 390 ? [1, 2] : [1]) {
    await b.setViewportSize({ width: w, height: 900 });
    if (zoom === 2) await b.addStyleTag({ content: "html { font-size: 200% !important; }" });
    await b.waitForTimeout(400);
    (report.layout as Record<string, unknown>)[`sheet-${w}${zoom === 2 ? "@200%" : ""}`] = { ...(await targets(b)), overflowX: await sheet.evaluate((e: Element) => Math.max(0, ...[e, ...e.querySelectorAll("[data-slot=sheet-body], ul, label, p")].map((x) => x.scrollWidth - x.clientWidth))) };
    await b.screenshot({ path: `${OUT}/sheet-${w}${zoom === 2 ? "-200" : ""}.png` });
    if (zoom === 2) await b.evaluate(() => { [...document.querySelectorAll("style")].filter((s) => s.textContent?.includes("200% !important")).forEach((s) => s.remove()); });
  }
  await b.waitForTimeout(1700); // the button that took the place of the pressed one rests for a moment (layer-press.ts)
  await sheet.getByRole("button", { name: "Simpan Semua Minggu" }).click();
  await sheet.getByText("1 hari bentrok dengan cabang lain").waitFor();
  const clash = await sheet.innerText();
  const firstTick = await sheet.locator("[data-slot=clash-first]").isVisible();
  await b.screenshot({ path: `${OUT}/sheet-clash-1440.png` });
  await sheet.getByRole("checkbox", { name: "Biarkan hari yang bentrok kosong, isi yang lain" }).check();
  const ticked = !(await sheet.locator("[data-slot=clash-first]").isVisible());
  await b.waitForTimeout(1700);
  await sheet.getByRole("button", { name: "Simpan Semua Minggu" }).click();
  await sheet.getByText(/hari kerja diisi sampai/).waitFor();
  const done = await sheet.innerText();
  const num = (t: string) => Number(t.replaceAll(".", ""));
  const promised = num(/([\d.]+) hari kerja akan diisi/.exec(clash)?.[1] ?? "0");
  const weekly = [...clash.matchAll(/([\d.]+) akan diisi/g)].map((x) => num(x[1]));
  flow.push(["beside the save button a line says what to do with the clash until the box is ticked; the refusal names the box; the clash is not counted (A28-4, 11)",
    firstTick && ticked && clash.includes("Centang “Biarkan hari yang bentrok kosong, isi yang lain”") && clash.includes("1 bentrok") && promised === weekly.reduce((n, x) => n + x, 0) && done.includes(`${new Intl.NumberFormat("id-ID").format(promised)} hari kerja diisi`)]);
  await b.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });
  await check("only clashing days are left: no box to tick and no save button, and the sheet says that nothing can be filled", async () => {
    await b.getByRole("button", { name: "Ulangi Sampai…" }).click();
    await sheet.getByLabel("Sampai tanggal", { exact: true }).fill(addDays(next, 27));
    await b.keyboard.press("Tab");
    await b.waitForTimeout(1700);
    await sheet.getByRole("button", { name: "Lihat Hasilnya" }).click();
    await sheet.getByRole("button", { name: "Simpan Semua Minggu" }).waitFor();
    await b.waitForTimeout(1700);
    await sheet.getByRole("button", { name: "Simpan Semua Minggu" }).click();
    await sheet.getByText("1 hari bentrok dengan cabang lain").waitFor();
    await b.screenshot({ path: `${OUT}/sheet-all-clash-1440.png` });
    const t = await sheet.innerText();
    const inside = await b.evaluate(() => Boolean(document.activeElement?.closest("[data-slot=repeat-plan], [data-slot=repeat-answer]")));
    return t.includes("tidak ada yang bisa diisi") && !t.includes("Centang") && inside && (await sheet.getByRole("checkbox").count()) === 0 && (await savable()) === 0;
  });
  await b.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });
  await b.goto(`${BASE}/jadwal-staf?minggu=${addDays(next, 21)}`);
  await boxOf(nurse1, addDays(next, 21)).waitFor();
  const [end3, ends3] = [await hold(nurse1, addDays(next, 21)), await ends.count()];
  flow.push(["Ulangi Sampai asks for a saved week, shows three weeks, names the clash and saves nothing, then fills all but that day; the warning is gone",
    perWeek === 3 && clash.includes("dr. Rina") && clash.includes("sudah bertugas di cabang lain") && clash.includes("Belum ada yang disimpan.") && done.includes("1 hari yang bentrok dibiarkan kosong") && end3 === "13.00–21.00" && ends3 === 0]);
  await layouts(b, `/jadwal-staf?minggu=${addDays(next, 21)}`, "month");
  await layouts(b, `/jadwal-staf/cetak?minggu=${next}&peran=nurse`, "print-nurse");
  await b.goto(`${BASE}/jadwal-staf/cetak?minggu=${next}&peran=nurse`); // drawn anew: without the 200% text of the last layout
  const sheetBox = b.getByRole("region", { name: "Tabel jadwal kerja perawat" });
  await sheetBox.waitFor();
  const fits: boolean[] = [];
  for (const w of [1180, 1440]) { await b.setViewportSize({ width: w, height: 900 }); fits.push(await sheetBox.evaluate((e: Element) => e.scrollWidth <= e.clientWidth)); }
  await b.setViewportSize({ width: 820, height: 900 });
  const told = (await sheetBox.evaluate((e: Element) => e.scrollWidth > e.clientWidth)) === (await b.locator("main:visible").getByText("Geser tabel ke samping untuk melihat hari lain.").isVisible());
  await b.setViewportSize({ width: 1440, height: 900 });
  flow.push(["the sheet shows all seven days on a laptop, and a narrower one says that it scrolls (A28-1)", fits.every(Boolean) && told]);
  await b.pdf({ path: `${OUT}/print-nurse.pdf`, preferCSSPageSize: true });
  const ward = await b.locator("main:visible [data-print=a4]").innerText();
  flow.push(["the nurses' paper holds the nurses only", ward.includes(nurse1) && !ward.includes("dr. ") && ward.includes("Tidak bertugas")]);
  await bCtx.close();

  // JDW-14: the nurse reads her own month.
  const nCtx = await ctxOf("203.0.113.95");
  const nu = await nCtx.newPage();
  current = nu;
  nu.on("console", onConsole);
  await signIn(nu, seed.people.b_nurse.email, false);
  await nu.goto(`${BASE}/saya/jadwal`);
  await nu.getByRole("link", { name: "Lihat Sampai Akhir Bulan Depan" }).click();
  await nu.getByRole("heading", { name: "Setelah 14 hari ini" }).waitFor();
  flow.push(["a nurse reads her own shifts to the end of next month, and until when they are filled", /Jadwal Anda terisi sampai/.test(await main(nu)) && !(await main(nu)).includes(nurse2)]);
  // A28-14, 15: the way to the month stands at the top too and leads there; every one of the 14 days has its line.
  await nu.setViewportSize({ width: 390, height: 844 });
  await nu.goto(`${BASE}/saya/jadwal`);
  const days14 = nu.locator("main:visible ol[aria-label^='Jadwal Minggu'] > li, main:visible ol[aria-label^='Jadwal '] > li");
  await nu.getByText("Hari ini", { exact: true }).first().waitFor();
  const [n14, words] = [await days14.count(), await main(nu)];
  await nu.getByRole("link", { name: /^(Sampai )?Bulan Depan$/ }).click();
  await nu.getByRole("heading", { name: "Setelah 14 hari ini" }).waitFor();
  await nu.waitForTimeout(800);
  const arrived = await nu.locator("#bulan-depan").evaluate((e: Element) => { const y = e.getBoundingClientRect().top; return y >= 50 && y < 300; });
  flow.push(["Jadwal Saya: 14 days with their days off, the branch once, and Bulan Depan leads to the days after them (A28-14, 15)", n14 === 14 && words.includes("Libur") && !words.includes("Jam praktik") && arrived]);
  await layouts(nu, "/saya/jadwal?sampai=bulan-depan", "mine");
  await nCtx.close();

  // The Owner switches branch; Makassar shows its own (empty) week.
  const oCtx = await ctxOf("203.0.113.92");
  const o = await oCtx.newPage();
  current = o;
  o.on("console", onConsole);
  await signIn(o, seed.people.owner.email);
  await o.goto(`${BASE}/jadwal-staf?cabang=${seed.kemang}&minggu=${next}`);
  await o.locator("main:visible [data-slot=branch-select]").click();
  await o.getByRole("menuitem", { name: "Cabang Makassar", exact: true }).click();
  await o.waitForURL(new RegExp(`cabang=${seed.makassar}`));
  await o.getByText("Belum ada staf yang ditugaskan di cabang ini.").waitFor();
  flow.push(["the Owner switches to another branch, which shows its own week (no staff assigned there)", (await main(o)).includes("Jam buka & libur Cabang Makassar")]);
  await o.goto(`${BASE}/jadwal-staf?cabang=${seed.kemang}&minggu=${next}`);
  await cell(doc2, tue).waitFor();
  const ownerSees = await held(doc2, tue);
  flow.push(["the Owner sees the week the Manager saved", ownerSees === "13.00–24.00"]);
  // The picked day belongs to this branch and this visit.
  const oDays = o.locator("main:visible").getByRole("group", { name: "Pilih hari" });
  const oDay = async () => ((await oDays.getByRole("button", { pressed: true }).getAttribute("aria-label")) ?? "");
  const thursday = label(addDays(next, 3));
  const swap = async (name: string, id: string) => {
    await o.getByRole("menu").waitFor({ state: "detached" }); // a press while the last menu still fades out is lost
    await o.locator("main:visible [data-slot=branch-select]").click();
    await o.getByRole("menuitem", { name, exact: true }).click();
    await o.waitForURL(new RegExp(`cabang=${id}`));
    await o.getByText(`Jam buka & libur ${name}`).waitFor();
  };
  await o.setViewportSize({ width: 820, height: 1180 });
  await check("another branch starts at its first day, and so does the first one on the way back", async () => {
    await o.goto(`${BASE}/jadwal-staf?cabang=${seed.kemang}&minggu=${next}`);
    await oDays.getByRole("button", { name: thursday }).click();
    const chosen = (await oDay()).startsWith(thursday);
    await swap("Cabang Bintaro", seed.bintaro);
    const there = (await oDay()).startsWith(label(next));
    await swap("Cabang Kemang", seed.kemang);
    return chosen && there && (await oDay()).startsWith(label(next));
  });
  await check("a phone forgets the day also when the other branch, or the other week, has nobody in that role", async () => {
    await o.setViewportSize({ width: 390, height: 844 });
    const open = async () => { await o.goto(`${BASE}/jadwal-staf?cabang=${seed.bintaro}&minggu=${next}&peran=therapist`); await oDays.getByRole("button", { name: thursday }).click(); return (await oDay()).startsWith(thursday); };
    const nobody = () => o.locator("main:visible").getByText("Tidak ada staf dengan peran Terapis di cabang ini.").waitFor();
    const one = await open();
    await swap("Cabang Kemang", seed.kemang);
    await nobody();
    await swap("Cabang Bintaro", seed.bintaro);
    const back = (await oDay()).startsWith(label(next));
    await o.setViewportSize({ width: 820, height: 1180 });
    return one && back;
  });
  await check("who leaves the page and comes back starts at the first day", async () => {
    await o.goto(`${BASE}/jadwal-staf?cabang=${seed.kemang}&minggu=${next}`);
    await oDays.getByRole("button", { name: thursday }).click();
    await o.locator("main:visible").getByRole("link", { name: "Cetak Jadwal" }).click();
    await o.waitForURL(/jadwal-staf\/cetak/);
    await o.getByRole("region", { name: "Tabel jadwal praktik dokter" }).waitFor();
    await o.locator("main:visible").getByRole("link", { name: "Jadwal Praktik" }).first().click();
    await o.waitForURL(/jadwal-staf\?/);
    await o.waitForTimeout(500);
    return (await oDay()).startsWith(label(next));
  });
  await o.setViewportSize({ width: 1440, height: 900 });
  await oCtx.close();

  // The FO has no Jadwal Staf.
  const fCtx = await ctxOf("203.0.113.93");
  const f = await fCtx.newPage();
  current = f;
  f.on("console", onConsole);
  await signIn(f, seed.people.fo.email, false); // FO/cashier is not a TOTP role (policy TOTP_ROLES)
  await f.goto(`${BASE}/jadwal-staf`);
  await f.getByRole("heading", { name: "Jadwal Praktik", exact: true }).waitFor(); await loaded(f);
  flow.push(["the FO sees the permission state and no week form", (await main(f)).includes("Anda tidak memiliki akses ke jadwal staf") && (await form(f, "Jadwal minggu ini").count()) === 0]);
  await fCtx.close();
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
