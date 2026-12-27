// T-102 increment 3 browser evidence (SATUSEHAT, UX-23, 17:62 / :174, 07:63) at 390/820/1180/1440 and 200 % text. States: success (?ok
// notices after each action), error (a credential whose organization does not match the branch is refused), blocked ("Kredensial cabang
// belum aktif" on the branch without credentials), empty (no exceptions after Kirim Ulang), permission (the nurse). Roles: the records
// officer (monitor codes only, identity queue with Tinjau, no record link, no practitioner / code lists); the facility head (the record link
// and the provider answer, identity resolve, reporting room, practitioner IHS by hand, ICD-9 CM map, Kirim Ulang by keyboard); the owner
// (branch picker, credentials without the secret, the blocked branch, the error); the manager (codes read-only); Admin Pusat (counts and
// credentials only); a doctor (the sentence only while nothing is sent); the nurse (no access). No secret and no NIK on any page.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/satusehat.spec.ts out-dir
// Seed: tests/ui/seeds/satusehat.seed.ts — run: pnpm ui:run tests/ui/satusehat.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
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
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as {
  password: string; people: Record<string, { email: string; staffId: string }>; branches: { b1: string; b2: string };
  visits: { rejected: string; review: string; noRoom: string; confirmed: string };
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
  first(): Locator; filter(o: object): Locator; locator(s: string): Locator; getByRole(r: string, o?: object): Locator; getByLabel(t: string | RegExp, o?: { exact?: boolean }): Locator;
  waitFor(o?: object): Promise<void>; click(): Promise<void>; fill(v: string): Promise<void>; innerText(): Promise<string>; textContent(): Promise<string | null>; count(): Promise<number>;
  selectOption(v: string | object): Promise<unknown>; focus(): Promise<void>; getAttribute(n: string): Promise<string | null>; getByText(t: string | RegExp, o?: { exact?: boolean }): Locator;
  inputValue(): Promise<string>; evaluate<A>(f: (e: HTMLInputElement, a: A) => void, a: A): Promise<void>;
  check(): Promise<void>;
};
type Page = {
  goto(u: string): Promise<unknown>; waitForURL(u: string | RegExp): Promise<void>; waitForTimeout(ms: number): Promise<void>; waitForFunction(f: () => boolean): Promise<unknown>; setViewportSize(s: { width: number; height: number }): Promise<void>;
  getByLabel(t: string, o?: { exact?: boolean }): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string | RegExp, o?: { exact?: boolean }): Locator; locator(s: string): Locator;
  evaluate<T>(f: () => T): Promise<T>; url(): string; screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>; content(): Promise<string>;
  addStyleTag(o: { content: string }): Promise<unknown>; keyboard: { press(k: string): Promise<void> }; on(e: "console", f: (m: { type(): string; text(): string }) => void): void;
};
async function signIn(page: Page, email: string, totpRole: boolean) {
  await page.goto(`${BASE}/masuk`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Kata sandi").fill(seed.password);
  await page.getByRole("button", { name: "Masuk" }).click();
  await page.waitForURL(new RegExp(`^${BASE}/(?!masuk)[^?#]`)); // the landing page, past "/" (its streamed redirect must not overtake the next goto; HYG-AUDIT-70)
  if (!totpRole) return;
  await page.goto(`${BASE}/satusehat`);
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
      squeezed: [...document.querySelectorAll("main dd, main dt, main p, main span")].filter((e) => {
        const r = e.getBoundingClientRect();
        const cs = getComputedStyle(e);
        const em = parseFloat(cs.fontSize);
        const lh = parseFloat(cs.lineHeight) || em * 1.2;
        return !e.classList.contains("sr-only") && cs.display !== "inline" && r.width > 0 && r.width < 4 * em && r.height > 3 * lh && (e.textContent ?? "").trim().length > 4;
      }).map((e) => `${e.tagName}.${(e.className || "").toString().slice(0, 30)}:${(e.textContent || "").trim().slice(0, 30)}`),
      wide: [...document.querySelectorAll("main *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 3)
        .map((e) => `${e.tagName}.${(e.className || "").toString().slice(0, 40)}:${(e.textContent || "").slice(0, 30)}@${e.getBoundingClientRect().right.toFixed(1)}`),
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
// nothing secret or identifying beyond the page's purpose: the client secret, any NIK, the provider body outside its page
const leak = (html: string) => /rahasia-sintetis|3174\d{12}|OperationOutcome/.test(html);

const browser = await chromium.launch();
let current: Page | null = null;
try {
  const ctxOf = (ip: string) => browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": ip } });
  const main = (p: Page) => p.locator("main:visible").innerText();
  // While nothing is sent the lists are closed under Persiapan (AU-clinical-11); after a save the page opens it by itself.
  // Opened again when the page replaces itself or that part of it meanwhile (a slow runner, 27 Dec): done when it stands open twice in a row.
  const prep = async (p: Page) => {
    for (let i = 0, stood = 0; stood < 2; i++) {
      if (i > 60) throw new Error("Persiapan does not stay open");
      await loaded(p); await hydrated(p); await p.locator("main:visible details > summary").filter({ hasText: "Persiapan" }).waitFor();
      const open = await p.evaluate(() => {
        const own = [...document.querySelectorAll<HTMLDetailsElement>("main details")].filter((d) => d.querySelector("summary")?.textContent?.trim() === "Persiapan");
        const was = own.length > 0 && own.every((d) => d.open);
        for (const d of own) d.open = true;
        return was;
      }).catch(() => false); // the document was replaced under the question
      stood = open ? stood + 1 : 0;
      await p.waitForTimeout(200);
    }
  };
  const open = async (who: string, ip: string, totpRole = true) => {
    const c = await ctxOf(ip);
    const p = await c.newPage();
    current = p;
    p.on("console", onConsole);
    await signIn(p, seed.people[who].email, totpRole);
    return { c, p };
  };
  const list = (p: Page, name: string) => p.getByRole("list", { name });
  // Tenaga kesehatan and Layanan are tables (their labelled list shows only where the box is narrow); a form of a row opens in a sheet
  const table = (p: Page, name: string) => p.getByRole("region", { name });
  const rowOf = (p: Page, name: string, text: string) => table(p, name).getByRole("row").filter({ hasText: text });
  // no page names a visit by its id: the facility head reads the patient and the time, every other monitor role the time only
  const ids = (t: string) => Object.values(seed.visits).some((id) => t.includes(id.slice(-8)));

  // Records officer: codes only, identity queue with Tinjau, no record link, no practitioner / code lists.
  const ro = await open("ro", "203.0.113.231");
  await ro.p.goto(`${BASE}/satusehat`);
  await ro.p.getByRole("heading", { level: 1 }).waitFor(); await loaded(ro.p);
  flow.push(["records officer: one sentence, the preparation closed", /belum aktif/.test(await main(ro.p)) && !/Perlu Ditangani|Ringkasan/.test(await main(ro.p))]);
  await prep(ro.p);
  await list(ro.p, "Data yang perlu ditangani").waitFor();
  const r0 = await main(ro.p);
  flow.push(["records officer: the rejected Encounter with code and path, no record link and no provider answer",
    /Kunjungan · \d[\s\S]*Ditolak[\s\S]*Waktu kunjungan: Isinya tidak sesuai[\s\S]*Kode SATUSEHAT: invalid, Encounter\.period/.test(r0) && !/Siti Rahma/.test(r0) && !ids(r0)
      && (await ro.p.getByRole("link", { name: "Buka Profil Pasien" }).count()) === 0 && (await ro.p.getByRole("link", { name: "Lihat Jawaban SATUSEHAT" }).count()) === 0]);
  flow.push(["records officer: the identity queue (Bayi Sintetis, pasien tanpa NIK) with Tinjau; no practitioner or ICD-9 CM section; nothing secret",
    /Bayi Sintetis[\s\S]*Perlu ditinjau/.test(r0) && /pasien tanpa NIK/.test(await list(ro.p, "Identitas perlu ditinjau").innerText()) && (await ro.p.getByText("Tinjau", { exact: true }).count()) === 1
      && !/Nomor IHS Tenaga Kesehatan|Kode Tindakan ICD-9 CM|Kredensial Cabang/.test(r0) && !leak(await ro.p.content())]);
  const held = list(ro.p, "Kunjungan ditahan");
  flow.push(["held for no room / identity: no Kirim Ulang, the way to the fix named instead",
    (await held.getByRole("button", { name: "Kirim Ulang" }).count()) === 0 && /Pilih ruang periksa di bagian/.test(await held.innerText()) && /Tinjau identitas pasien di bagian/.test(await held.innerText())]);
  await layouts(ro.p, "/satusehat", "records-officer", () => prep(ro.p));
  await ro.c.close();

  // A doctor: the sentence alone while nothing is sent (his own visits come back with the sender: tests/integrations/satusehat/page-view.test.ts).
  const doc = await open("doc", "203.0.113.236");
  await doc.p.goto(`${BASE}/satusehat`);
  await doc.p.getByText(/Kirim data ke SATUSEHAT belum aktif/).first().waitFor();
  const d0 = await main(doc.p);
  flow.push(["doctor: the one sentence, no list, no preparation, no menu item", !/Kunjungan Saya|Persiapan|Ringkasan|Perlu Ditangani|Siti Rahma/.test(d0) && (await doc.p.getByRole("link", { name: "SATUSEHAT" }).count()) === 0 && !leak(await doc.p.content())]);
  await layouts(doc.p, "/satusehat", "dokter");
  await doc.c.close();

  // Facility head: the record link and the provider answer; identity, room, practitioner, code map; Kirim Ulang by keyboard.
  const fh = await open("fh", "203.0.113.232");
  await fh.p.goto(`${BASE}/satusehat`);
  await prep(fh.p);
  await list(fh.p, "Data yang perlu ditangani").waitFor();
  const rej = list(fh.p, "Data yang perlu ditangani").locator("li").filter({ hasText: "Siti Rahma" });
  flow.push(["facility head: the rejected item opens the patient profile", ((await rej.getByRole("link", { name: "Buka Profil Pasien" }).getAttribute("href")) ?? "").startsWith("/pasien/")]);
  flow.push(["facility head: the visit by patient and time with Buka Kunjungan, never by its id",
    (await rej.getByRole("link", { name: "Buka Kunjungan" }).getAttribute("href")) === `/pemeriksaan/${seed.visits.rejected}` && !ids(await main(fh.p))]);
  await rej.getByRole("link", { name: "Lihat Jawaban SATUSEHAT" }).click();
  await fh.p.waitForURL(/\/satusehat\/galat\//);
  await fh.p.getByRole("heading", { name: "Jawaban SATUSEHAT" }).waitFor(); await loaded(fh.p);
  const j0 = await main(fh.p);
  flow.push(["facility head: the answer in plain words (visit, data type, part, cause, what to do) with Buka Kunjungan and Kirim Ulang; the provider's JSON closed",
    /Siti Rahma[\s\S]*Waktu kunjungan[\s\S]*Isinya tidak sesuai/.test(j0) && !/OperationOutcome|Encounter/.test(j0) && (await fh.p.getByRole("link", { name: "Buka Kunjungan" }).count()) === 1
      && (await fh.p.getByRole("button", { name: "Kirim Ulang" }).count()) === 1]);
  await fh.p.getByText("Detail teknis").click();
  flow.push(["facility head: Detail teknis opens the OperationOutcome as text", /OperationOutcome/.test(await main(fh.p))]);
  await layouts(fh.p, fh.p.url().replace(BASE, ""), "jawaban");
  await fh.p.goto(`${BASE}/satusehat`);
  await prep(fh.p);
  await list(fh.p, "Identitas perlu ditinjau").waitFor();
  await fh.p.getByText("Tinjau", { exact: true }).click();
  const idf = fh.p.getByRole("form", { name: "Tinjau identitas Bayi Sintetis" });
  await idf.getByLabel("Nomor IHS pasien").fill("P10000002");
  await idf.getByLabel("Dasar keputusan").fill("Dicek di portal SATUSEHAT");
  await idf.getByRole("button", { name: "Simpan Keputusan" }).click();
  await fh.p.waitForURL(/\/satusehat\?ok=identitas/);
  await fh.p.getByText("Identitas pasien disimpan.").first().waitFor();
  flow.push(["success: identity resolved by hand; the queue is empty", /Tidak ada identitas yang perlu ditinjau/.test(await main(fh.p))]);
  const rf = fh.p.getByRole("form", { name: "Ruang periksa" });
  await pickOption(rf.getByLabel(/ · \d/).first(), { label: "Ruang Periksa 1" });
  await rf.getByRole("button", { name: "Simpan Semua Ruang" }).click();
  await fh.p.waitForURL(/\/satusehat\?ok=ruang/);
  await fh.p.getByText("Ruang periksa disimpan.").first().waitFor();
  flow.push(["success: the reporting room set; the no-room section is gone", !/Ruang Periksa Belum Dipilih/.test(await main(fh.p))]);
  const nur = rowOf(fh.p, "Tenaga kesehatan", "Ners Dita");
  // Nothing sends to SATUSEHAT yet (src/lib/sending.ts), so no NIK is taken for a lookup that would never run (TD-31); the form's own
  // contract stays in tests/integrations/satusehat/lookup-unit.test.ts. Wiring the sender brings the browser flow back here.
  flow.push(["the nurse without an IHS number shows Belum diisi; the section offers manual entry and says when the NIK lookup opens",
    /Belum diisi/.test(await nur.innerText()) && /tersedia setelah kirim data ke SATUSEHAT aktif/.test(await main(fh.p)) && (await nur.getByText("Cari lewat NIK").count()) === 0]);
  flow.push(["the page says sending is not active, without claiming a failure", /Kirim data ke SATUSEHAT belum aktif/.test(await main(fh.p))]);
  // the recorded outcome of an earlier lookup (seeded through the worker with the mock port): not found → the words, no IHS
  const rina = rowOf(fh.p, "Tenaga kesehatan", "Terapis Rina");
  flow.push(["TD-31 status: a finished lookup shows its outcome words (NIK tidak ditemukan di SATUSEHAT) and the row stays Belum diisi",
    /NIK tidak ditemukan di SATUSEHAT/.test(await rina.innerText()) && /Belum diisi/.test(await rina.innerText())]);
  await fh.p.getByText(/^Isi nomor IHS \(/).click();
  const pf = fh.p.getByRole("form", { name: "Nomor IHS tenaga kesehatan" });
  await pf.getByRole("button", { name: "Simpan Nomor IHS" }).click();
  await pf.getByText("Belum ada nomor yang diisi atau diubah.").waitFor();
  flow.push(["one save for all: with nothing changed it says so and stays open", true]);
  await pf.getByLabel("Ners Dita").fill("N10000009");
  await pf.getByRole("button", { name: "Simpan Nomor IHS" }).click();
  await fh.p.waitForURL(/\/satusehat\?ok=nakes/);
  await fh.p.getByText("Nomor IHS tenaga kesehatan disimpan.").first().waitFor();
  flow.push(["success: practitioner IHS entered by hand", /IHS N10000009/.test(await rowOf(fh.p, "Tenaga kesehatan", "Ners Dita").innerText())]);
  await rowOf(fh.p, "Layanan", "LSR-01").getByText("Isi kode").click();
  const svc = fh.p.getByRole("form", { name: /^Kode ICD-9 CM untuk/ });
  await svc.getByLabel("Kode ICD-9 CM", { exact: true }).fill("99.29");
  await svc.getByLabel("Nama tindakan ICD-9 CM", { exact: true }).fill("Injeksi terapi lain");
  await svc.getByRole("button", { name: "Simpan Kode" }).click();
  await fh.p.waitForURL(/\/satusehat\?ok=peta/);
  await fh.p.getByText("Kode ICD-9 CM disimpan.").first().waitFor();
  flow.push(["success: ICD-9 CM map saved, shown unvalidated", /99\.29 · belum divalidasi/.test(await table(fh.p, "Layanan").innerText())]);
  await layouts(fh.p, "/satusehat", "facility-head", () => prep(fh.p));
  await prep(fh.p);
  // keyboard: choose the reason with the arrow keys, Tab to Kirim Ulang, Enter submits
  const rs = list(fh.p, "Data yang perlu ditangani").locator("li").filter({ hasText: "Siti Rahma" });
  // a key before hydration is lost, so the trigger must be React's first
  await fh.p.waitForFunction(() => { const all = [...document.querySelectorAll("form[aria-label^='Kirim ulang'] [data-slot=select-trigger]")]; return all.length > 0 && all.every((b) => Object.keys(b).some((k) => k.startsWith("__reactProps"))); });
  await rs.getByLabel("Alasan kirim ulang").focus();
  await fh.p.keyboard.press("ArrowDown");
  await fh.p.getByRole("listbox").waitFor(); // the first key opens the list; the next ones move in it, only once it is there
  await fh.p.keyboard.press("ArrowDown");
  await fh.p.keyboard.press("ArrowDown");
  // The field is a FormSelect (listbox): ArrowDown opens and moves, Enter picks the option and closes the list, then Tab
  // reaches the button (a native <select> took the value on Tab; HYG-AUDIT-70 spec drift).
  await fh.p.keyboard.press("Enter");
  await fh.p.getByRole("listbox").waitFor({ state: "hidden" });
  // Radix hands focus back to the trigger after the list closes; Tab only once it has (a Tab before that starts from <body>).
  for (let i = 0; i < 40 && !(await fh.p.evaluate(() => document.activeElement?.getAttribute("data-slot") === "select-trigger")); i++) await fh.p.waitForTimeout(50);
  await fh.p.keyboard.press("Tab");
  const focused = await fh.p.evaluate(() => (document.activeElement?.textContent ?? "").trim());
  await fh.p.keyboard.press("Enter");
  await fh.p.waitForURL(/\/satusehat\?ok=dikirim-ulang/);
  await fh.p.getByText("Data masuk antrean kirim lagi.").first().waitFor();
  const after = list(fh.p, "Data yang perlu ditangani");
  flow.push(["keyboard: reason by arrow keys, Tab reaches Kirim Ulang, Enter re-queues; the rejected card leaves the list",
    focused === "Kirim Ulang" && (await after.locator("li").filter({ hasText: "Siti Rahma" }).count()) === 0]);
  // review r1 (Sol 13649c04): exceptions the command cannot repair carry guidance, never Kirim Ulang
  const dup = after.locator("li").filter({ hasText: "ditemukan ganda di SATUSEHAT" });
  const org = after.locator("li").filter({ hasText: "ID organisasi cabang berubah" });
  flow.push(["duplicate_remote and organization_changed: no Kirim Ulang, the manual-handling guidance instead",
    (await dup.count()) === 1 && (await org.count()) === 1 && (await after.getByRole("button", { name: "Kirim Ulang" }).count()) === 0
      && /Tidak bisa dikirim ulang dari sini/.test(await dup.innerText()) && /Tidak bisa dikirim ulang dari sini/.test(await org.innerText())]);
  await fh.c.close();

  // Owner: credentials without the secret; the blocked branch; the error on a mismatched organization.
  const own = await open("own", "203.0.113.233");
  await own.p.goto(`${BASE}/satusehat?cabang=${seed.branches.b1}`);
  await prep(own.p);
  await own.p.getByRole("heading", { name: "Kredensial Cabang" }).waitFor();
  const o0 = await main(own.p);
  flow.push(["owner: the active credential (organization, client id, Client secret tidak ditampilkan), never the secret; no identity form, no record link",
    /Organisasi 10000123[\s\S]*Aktif[\s\S]*Client ID client-kemang[\s\S]*Client secret tidak ditampilkan/.test(o0) && !leak(await own.p.content())
      && (await own.p.getByText("Tinjau", { exact: true }).count()) === 0 && (await own.p.getByRole("link", { name: "Buka Profil Pasien" }).count()) === 0]);
  await own.p.locator("[data-slot=branch-select]").click();
  await own.p.getByRole("menuitem", { name: "Cabang Bintaro" }).click();
  await own.p.waitForURL(new RegExp(`cabang=${seed.branches.b2}`));
  await prep(own.p);
  await own.p.getByText("Kredensial cabang belum aktif.").waitFor();
  const bl = await main(own.p);
  flow.push(["blocked: Bintaro shows Kredensial cabang belum aktif with the way out; with nothing held it names no Kirim Ulang", /Isi kredensial dari portal SATUSEHAT di bawah\. Data kunjungan belum bisa dikirim/.test(bl) && !/Kirim Ulang/.test(bl)]);
  flow.push(["empty: Bintaro has nothing rejected or held", /Tidak ada data yang ditolak atau ditahan/.test(await main(own.p))]);
  const cf = own.p.getByRole("form", { name: "Kredensial cabang" });
  await cf.getByLabel("ID organisasi").fill("99999999");
  await cf.getByLabel("Client ID").fill("client-bintaro");
  await cf.getByLabel("Client secret").fill("rahasia-sintetis-bintaro");
  await cf.getByRole("button", { name: "Simpan Kredensial" }).click();
  await cf.getByRole("alert").filter({ hasText: "Periksa kembali isian." }).waitFor();
  flow.push(["error: a credential whose organization does not match the branch is refused; still blocked; the secret field is not echoed",
    /Kredensial cabang belum aktif/.test(await main(own.p)) && (await own.p.getByRole("form", { name: "Kredensial cabang" }).getByLabel("Client secret").getAttribute("value")) === null]);
  await layouts(own.p, `/satusehat?cabang=${seed.branches.b2}`, "owner-blocked", () => prep(own.p));
  await own.c.close();

  // Manager: codes read-only, Kirim Ulang offered on held items.
  const mgr = await open("mgr", "203.0.113.234");
  await mgr.p.goto(`${BASE}/satusehat`);
  await prep(mgr.p);
  await table(mgr.p, "Layanan").waitFor();
  const m0 = await main(mgr.p);
  flow.push(["manager: the ICD-9 CM list read-only (no Isi / Ubah kode); no practitioner list, no credentials",
    /LSR-01/.test(m0) && (await mgr.p.getByText(/^(Isi|Ubah) kode$/).count()) === 0 && /Kode diisi Owner atau penanggung jawab klinik/.test(m0)
      && !/Nomor IHS Tenaga Kesehatan|Kredensial Cabang/.test(m0)]);
  await mgr.c.close();

  // Admin Pusat: counts and credentials only.
  const ap = await open("ap", "203.0.113.235");
  await ap.p.goto(`${BASE}/satusehat`);
  await prep(ap.p);
  await ap.p.getByRole("heading", { name: "Ringkasan" }).waitFor(); await loaded(ap.p);
  const a0 = await main(ap.p);
  flow.push(["Admin Pusat: counts and the credentials section only (no exceptions, identity, practitioners, codes)",
    /Kredensial Cabang/.test(a0) && !/Perlu Ditangani|Identitas Perlu Ditinjau|Nomor IHS Tenaga Kesehatan|Kode Tindakan/.test(a0) && !leak(await ap.p.content())]);
  await layouts(ap.p, "/satusehat", "admin-pusat", () => prep(ap.p));
  await ap.c.close();

  // The nurse: no access.
  const n = await open("nur", "203.0.113.237", false);
  await n.p.goto(`${BASE}/satusehat`);
  await n.p.getByRole("heading", { level: 1 }).waitFor(); await loaded(n.p);
  flow.push(["the nurse has no access: the title and the message only", /Anda tidak memiliki akses ke SATUSEHAT/.test(await main(n.p)) && (await n.p.getByRole("form").count()) === 0]);
  await layouts(n.p, "/satusehat", "tanpa-akses");
  await n.c.close();
} catch (e) {
  report.error = String(e).slice(0, 400);
  if (current) await (current as Page).screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => undefined);
} finally {
  await browser.close();
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
}
}
