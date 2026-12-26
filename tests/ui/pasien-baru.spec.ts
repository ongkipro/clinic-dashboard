// T-037 browser evidence (UX-4, PR-5) at 390/820/1180/1440 and 200 % text. Done when: scenario PR-5 in the
// browser and the NIK never shown back. FO searches first (nothing), registers an adult with a NIK (MRN
// shown); registers a minor without a guardian (refused with its copy), then with a guardian; registers
// another person with the same phone (UX-4 copy "Sudah ada pasien dengan nomor HP ini, atau dengan nama dan tanggal lahir yang sama.",
// both listed with masked phones; the NIK field shows only a mask there; Buat Baru
// registers); a duplicate NIK is refused with the existing record offered and no Buat Baru; the search by
// phone lists both; the doctor gets no registration page; central CS on Semua Cabang picks a branch.
// No page or response contains a NIK. No console error.
// Seed: tests/ui/seeds/pasien-baru.seed.ts — run: pnpm ui:run tests/ui/pasien-baru.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pickOption } from "./_select.ts";
import { targetBad, targets } from "./support/layout.ts";
import { loaded } from "./support/loaded.ts";

// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/pasien-baru.spec.ts out-dir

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
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; people: Record<string, { email: string }>; kemang: string; makassar: string };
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
  first(): Locator; filter(o: object): Locator; locator(s: string): Locator; getByRole(r: string, o?: object): Locator; getByLabel(t: string, o?: { exact?: boolean }): Locator; getAttribute(n: string): Promise<string | null>; evaluate<T>(f: (e: Element) => T): Promise<T>;
  waitFor(): Promise<void>; click(): Promise<void>; fill(v: string): Promise<void>; innerText(): Promise<string>; textContent(): Promise<string | null>; count(): Promise<number>;
  check(): Promise<void>; selectOption(v: string): Promise<unknown>; allInnerTexts(): Promise<string[]>; getByText(t: string, o?: { exact?: boolean }): Locator;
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
const NIK_1 = "3171010101900001";
const NIK_2 = "3171010101850002";
const NIK_CHILD = "3171010101150003";
try {
  const ctxOf = (ip: string) => browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": ip } });
  const main = (p: Page) => p.locator("main:visible").innerText();
  const html = (p: Page) => p.evaluate(() => document.documentElement.outerHTML);
  const noNik = async (p: Page) => { const h = await html(p); return ![NIK_1, NIK_2, NIK_CHILD].some((n) => h.includes(n)); };
  const reg = (p: Page) => p.locator("main:visible form[aria-label='Pasien baru']");
  const shown = (p: Page) => reg(p).evaluate((e: Element) => e.getClientRects().length > 0);
  // Step 2 (the form) opens from step 1 (the search); a press before hydration does nothing, so it is pressed until the form shows.
  const step2 = async (p: Page) => {
    const next = p.getByRole("button", { name: "Isi Data Pasien Baru" });
    await next.waitFor();
    for (let i = 0; i < 40 && !(await shown(p)); i++) { await next.click(); await p.waitForTimeout(250); }
    await reg(p).getByLabel("Nama lengkap", { exact: true }).waitFor();
  };
  async function fill(p: Page, f: Record<string, string>) {
    const form = reg(p);
    for (const [label, value] of Object.entries(f)) {
      const el = form.getByLabel(label, { exact: true });
      const kind = await el.evaluate((e: Element) => (e.tagName === "SELECT" || e.getAttribute("role") === "combobox" ? "select" : "input"));
      if (kind === "select") await pickOption(el, value);
      else await el.fill(value);
    }
  }
  const adult = { "Nama lengkap": "Sinta Dewi", "Tanggal lahir": "1990-01-01", "Jenis kelamin": "female", "Nomor HP (WhatsApp)": "0812-1111-2222", "NIK (16 angka)": NIK_1,
    "Agama": "islam", "Pekerjaan": "Karyawan", "Pendidikan": "s1", "Status perkawinan": "kawin" };

  const fCtx = await ctxOf("203.0.113.71");
  const f = await fCtx.newPage();
  current = f;
  f.on("console", onConsole);
  await signIn(f, seed.people.fo.email, false);
  await layouts(f, "/pasien/baru", "baru");
  await f.goto(`${BASE}/pasien/baru`);
  await f.getByRole("heading", { name: "Pendaftaran Pasien" }).waitFor();
  // Cari dulu: nothing yet.
  await f.locator("main:visible form[aria-label='Cari pasien dulu']").getByLabel("Kata pencarian").fill("081211112222");
  await f.getByRole("button", { name: "Cari Dulu" }).click();
  await f.getByText("Belum ada pasien yang cocok").waitFor();
  flow.push(["Cari dulu by phone finds nothing on an empty clinic", true]);
  flow.push(["the searched text stays in its field", (await f.getByLabel("Kata pencarian").evaluate((e: Element) => (e as HTMLInputElement).value)) !== ""]);
  flow.push(["step 1 shows the search only", !(await shown(f))]);
  await step2(f);
  flow.push(["step 2 shows the form only, with what is required and its legal source behind Kenapa wajib?",
    (await f.locator("main:visible form[aria-label='Cari pasien dulu']").evaluate((e: Element) => e.getClientRects().length)) === 0
    && (await main(f)).includes("Semua isian wajib, kecuali yang bertanda (opsional).") && !(await main(f)).includes("Permenkes")]);
  flow.push(["the number that was searched stands in the form",
    (await reg(f).getByLabel("Nomor HP (WhatsApp)", { exact: true }).evaluate((e: Element) => (e as HTMLInputElement).value)) === "081211112222"]);
  await reg(f).getByLabel("Nama lengkap", { exact: true }).fill("Tetap Ada");
  await f.getByRole("button", { name: "Kembali ke Pencarian" }).click();
  await step2(f);
  flow.push(["going back to the search keeps the typed fields",
    (await reg(f).getByLabel("Nama lengkap", { exact: true }).evaluate((e: Element) => (e as HTMLInputElement).value)) === "Tetap Ada"]);
  for (const w of [390, 820, 1180, 1440]) { await f.setViewportSize({ width: w, height: 900 }); await measure(f, `langkah-2-${w}`, `langkah-2-${w}`); }
  // UX4D-10: two missing social fields: both marked, listed as links in the refusal, and the first one focused; a link focuses its field.
  await fill(f, Object.fromEntries(Object.entries(adult).filter(([k]) => k !== "Jenis kelamin" && k !== "Agama")));
  await reg(f).getByRole("button", { name: "Daftarkan" }).click();
  await reg(f).locator("[data-slot=form-error]").waitFor();
  const focusLabel = () => f.evaluate(() => document.querySelector(`label[for="${document.activeElement?.id || "-"}"]`)?.textContent ?? "");
  const first = await focusLabel();
  const marked = await f.evaluate(() => [...document.querySelectorAll("form[aria-label='Pasien baru'] [aria-invalid=true]")].map((e) => document.querySelector(`label[for="${e.id}"]`)?.textContent).join(","));
  await f.setViewportSize({ width: 390, height: 900 });
  await f.waitForTimeout(150);
  await measure(f, "fields-refused-390", "fields-refused-390");
  await f.setViewportSize({ width: 1440, height: 900 });
  await f.waitForTimeout(150);
  await measure(f, "fields-refused-1440", "fields-refused-1440");
  await reg(f).locator("[data-slot=form-error]").getByRole("link", { name: "Pilih agama." }).click();
  flow.push(["UX4D-10: two missing fields are both marked, the first is focused, and a link in the refusal focuses its field",
    marked === "Jenis kelamin,Agama" && first === "Jenis kelamin" && (await focusLabel()) === "Agama"]);
  await f.goto(`${BASE}/pasien/baru`);
  await step2(f);
  // An adult with a NIK.
  await fill(f, adult);
  let posts = 0;
  const post = (r: { method(): string }) => { if (r.method() === "POST") posts++; };
  f.on("request", post);
  await reg(f).getByRole("button", { name: "Daftarkan" }).evaluate((b: Element) => { (b as HTMLElement).click(); (b as HTMLElement).click(); });
  await f.getByText("Pasien terdaftar").waitFor();
  await f.waitForTimeout(500);
  f.off("request", post);
  flow.push(["A10-07: two presses in the same moment send one registration, and Pasien terdaftar stands", posts === 1 && (await main(f)).includes("Pasien terdaftar")]);
  const done1 = await main(f);
  flow.push(["an adult with a NIK registers and the MRN is shown, never the NIK", /RM-0{5}1/.test(done1) && (await noNik(f))]);
  await f.screenshot({ path: `${OUT}/registered-1440.png`, fullPage: true });
  await f.getByRole("button", { name: "Daftarkan Pasien Lain" }).click();
  await f.getByRole("button", { name: "Cari Dulu" }).waitFor();
  flow.push(["Daftarkan Pasien Lain starts again at step 1, empty", !(await main(f)).includes("Pasien terdaftar") && !(await shown(f))
    && (await reg(f).getByLabel("Nama lengkap", { exact: true }).evaluate((e: Element) => (e as HTMLInputElement).value)) === ""]);
  // A minor without a guardian is refused, then registered with one.
  await f.goto(`${BASE}/pasien/baru`);
  await step2(f);
  const minorBirth = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(Date.now() - 10 * 365 * 86_400_000));
  await fill(f, { ...adult, "Nama lengkap": "Adik Kecil", "Tanggal lahir": minorBirth, "Nomor HP (WhatsApp)": "0812-3333-4444", "NIK (16 angka)": NIK_CHILD, "Pendidikan": "sd", "Status perkawinan": "belum_kawin", "Pekerjaan": "Pelajar" });
  flow.push(["the guardian section appears for a minor", (await reg(f).getByLabel("Nama wali").count()) === 1]);
  let sent = 0;
  const count = (r: { method(): string }) => { if (r.method() === "POST") sent++; };
  f.on("request", count);
  await reg(f).getByRole("button", { name: "Daftarkan" }).click();
  await reg(f).locator("p[role=alert]").waitFor();
  await f.waitForTimeout(300);
  f.off("request", count);
  const minorErr = await reg(f).locator("p[role=alert]").innerText();
  const kept = await reg(f).getByLabel("Nama lengkap", { exact: true }).evaluate((e: Element) => (e as HTMLInputElement).value);
  const nikAfter = await reg(f).getByLabel("NIK (16 angka)", { exact: true }).evaluate((e: Element) => (e as HTMLInputElement).value);
  // the form itself says it before anything is sent (pasien/baru/fields.ts), so the NIK stays as typed and never leaves the browser
  flow.push(["a minor without a guardian is refused with its copy, before anything is sent; the fields and the typed NIK are kept", minorErr.includes("Isi nama wali") && sent === 0 && kept === "Adik Kecil" && nikAfter === NIK_CHILD && (await noNik(f))]);
  // A10-10: the field says the same sentence, so the eye reads it once; the panel stays for a screen reader.
  flow.push(["one refused field: its sentence is seen once", await reg(f).locator("[data-slot=form-error]").evaluate((e: Element) => e.getBoundingClientRect().width <= 1) && (await reg(f).getByLabel("Nama wali").getAttribute("aria-invalid")) === "true"]);
  await fill(f, { "NIK (16 angka)": NIK_CHILD, "Nama wali": "Ibu Adik" });
  // a press at the same place within 450 ms belongs to the one before, and what an answer puts there rests 1.6 s (components/ui/layer-press.ts)
  await f.waitForTimeout(500); await f.locator("[data-rest]").first().waitFor({ state: "detached" });
  await reg(f).getByRole("button", { name: "Daftarkan" }).click();
  await f.getByText("Pasien terdaftar").waitFor();
  flow.push(["with a guardian the minor registers", (await main(f)).includes("Adik Kecil")]);
  // The same phone as Sinta, a different person: the explicit decision (PR-5, UX-4).
  await f.goto(`${BASE}/pasien/baru`);
  await step2(f);
  await fill(f, { ...adult, "Nama lengkap": "Rudi Suami", "Tanggal lahir": "1985-01-01", "Jenis kelamin": "male", "NIK (16 angka)": NIK_2 });
  await reg(f).getByRole("button", { name: "Daftarkan" }).click();
  await f.getByText("Sudah ada pasien dengan nomor HP ini, atau dengan nama dan tanggal lahir yang sama.").waitFor();
  flow.push(["the duplicate step takes the focus, so it is in view", await reg(f).locator("div[role=alert]").evaluate((e: Element) => e === document.activeElement)]);
  const pauseText = await main(f);
  const masked = await reg(f).getByLabel("Nomor identitas", { exact: true }).evaluate((e: Element) => (e as HTMLInputElement).value);
  flow.push(["the same phone pauses with the UX-4 copy, lists Sinta with a masked phone, shows the NIK masked and never in the page", pauseText.includes("Sinta Dewi") && /\+62•+2222/.test(pauseText) && masked.endsWith("0002") && masked.startsWith("•") && (await noNik(f))]);
  await f.screenshot({ path: `${OUT}/duplicate-1440.png`, fullPage: true });
  await f.setViewportSize({ width: 390, height: 900 });
  await measure(f, "duplicate-390", "duplicate-390");
  await f.addStyleTag({ content: "html { font-size: 200% !important; }" });
  await measure(f, "duplicate-390@200%", "duplicate-390-200");
  await f.setViewportSize({ width: 1440, height: 900 });
  await reg(f).getByRole("button", { name: "Buat Baru" }).click();
  await f.getByText("Pasien terdaftar").waitFor();
  flow.push(["Buat Baru registers the second person with the sealed NIK", (await main(f)).includes("Rudi Suami")]);
  // The answer is lost after the server has saved: the page sends the same form again by itself (next.config.ts useOffline) and shows that patient.
  // A baby has no number, so only the key of the form can tell that it is the same sending.
  await f.goto(`${BASE}/pasien/baru`);
  await step2(f);
  await fill(f, { "Jenis identitas": "newborn_via_guardian" });
  await fill(f, { ...Object.fromEntries(Object.entries(adult).filter(([k]) => k !== "NIK (16 angka)")), "Nama lengkap": "Bayi Sinta", "Tanggal lahir": minorBirth, "Nomor HP (WhatsApp)": "0813-1234-5678",
    "Pekerjaan": "Belum bekerja", "Pendidikan": "tidak_sekolah", "Status perkawinan": "belum_kawin", "Alasan tanpa NIK": "baru lahir", "Nama wali": "Sinta Dewi" });
  f.off("console", onConsole); // the browser itself writes the lost answer there
  let lost = 0;
  await f.route("**/pasien/baru*", async (r: { request(): { method(): string }; fetch(): Promise<unknown>; abort(): Promise<void>; continue(): Promise<void> }) => {
    if (r.request().method() !== "POST" || lost++) return r.continue();
    await r.fetch(); await r.abort();
  });
  await reg(f).getByRole("button", { name: "Daftarkan" }).click();
  await f.getByText(/Pasien terdaftar|Sudah ada pasien/).waitFor();
  const again = await main(f);
  await f.unroute("**/pasien/baru*");
  f.on("console", onConsole);
  await f.goto(`${BASE}/pasien/baru`);
  await f.locator("main:visible form[aria-label='Cari pasien dulu']").getByLabel("Kata pencarian").fill("0813 1234 5678");
  await f.getByRole("button", { name: "Cari Dulu" }).click();
  await f.getByRole("list", { name: "Hasil pencarian" }).waitFor();
  flow.push(["a registration whose answer was lost shows the patient it made, and there is one of them", lost > 1 && again.includes("Pasien terdaftar") && again.includes("Bayi Sinta")
    && (await f.getByRole("list", { name: "Hasil pencarian" }).getByRole("listitem").count()) === 1]);
  // A duplicate NIK: refused, the existing record offered, no Buat Baru.
  await f.goto(`${BASE}/pasien/baru`);
  await step2(f);
  await fill(f, { ...adult, "Nama lengkap": "Orang Lain", "Nomor HP (WhatsApp)": "0812-5555-6666" });
  // While the answer is held, the button is sending (aria-busy, solid fill), never the empty dashed look of one that cannot be used.
  let release = () => {};
  const held = new Promise<void>((ok) => { release = ok; });
  await f.route("**/pasien/baru*", async (r: { request(): { method(): string }; continue(): Promise<void> }) => { if (r.request().method() === "POST") await held; await r.continue(); });
  await reg(f).getByRole("button", { name: "Daftarkan" }).click();
  await reg(f).locator("button[aria-busy='true']").waitFor();
  flow.push(["a sending Daftarkan keeps a solid fill", await reg(f).locator("button[type=submit][aria-busy='true']").evaluate((e: Element) => { // it reads "Menyimpan…" meanwhile
    const c = getComputedStyle(e);
    return e.getAttribute("aria-busy") === "true" && c.borderStyle === "solid" && c.backgroundColor !== "rgba(0, 0, 0, 0)";
  })]);
  release();
  await f.getByText("Nomor identitas ini sudah terdaftar").waitFor();
  flow.push(["a duplicate NIK is refused with the existing record and no Buat Baru", (await main(f)).includes("Sinta Dewi") && (await reg(f).getByRole("button", { name: "Buat Baru" }).count()) === 0 && (await noNik(f))]);
  flow.push(["A10-07: the typed NIK is still in its field after the duplicate answer, and in no HTML", (await reg(f).getByLabel("NIK (16 angka)", { exact: true }).evaluate((e: Element) => (e as HTMLInputElement).value)) === NIK_1 && (await noNik(f))]);
  // Scenario PR-5: the search by that phone lists both.
  await f.goto(`${BASE}/pasien/baru`);
  await f.locator("main:visible form[aria-label='Cari pasien dulu']").getByLabel("Kata pencarian").fill("0812 1111 2222");
  await f.getByRole("button", { name: "Cari Dulu" }).click();
  await f.getByRole("list", { name: "Hasil pencarian" }).waitFor();
  const results = await f.getByRole("list", { name: "Hasil pencarian" }).innerText();
  flow.push(["scenario PR-5: the search by the shared phone lists both people for a choice", results.includes("Sinta Dewi") && results.includes("Rudi Suami") && !results.includes("Jakarta") && (await noNik(f))]);
  await f.screenshot({ path: `${OUT}/search-1440.png`, fullPage: true });
  await fCtx.close();

  // The doctor reads patients elsewhere but does not register.
  const dCtx = await ctxOf("203.0.113.72");
  const d = await dCtx.newPage();
  current = d;
  d.on("console", onConsole);
  await signIn(d, seed.people.doc.email);
  await d.goto(`${BASE}/pasien/baru`);
  await d.getByRole("heading", { level: 1 }).waitFor(); await loaded(d);
  flow.push(["the doctor gets the permission state on Pendaftaran Pasien (title, no form)", (await reg(d).count()) === 0 && (await main(d)).includes("tidak memiliki akses")]);
  await dCtx.close();

  // Central CS on Semua Cabang chooses the branch.
  const cCtx = await ctxOf("203.0.113.73");
  const c = await cCtx.newPage();
  current = c;
  c.on("console", onConsole);
  await signIn(c, seed.people.cs.email);
  const LEAD = "01a00000-0000-7000-8000-00000000000a"; // the id only travels through the address into the link back
  await c.goto(`${BASE}/pasien/baru?lead=${LEAD}`);
  await step2(c);
  await reg(c).getByLabel("Cabang pendaftaran", { exact: true }).waitFor();
  await fill(c, { ...adult, "Cabang pendaftaran": seed.makassar, "Nama lengkap": "Pasien Makassar", "Nomor HP (WhatsApp)": "0813-7777-8888", "NIK (16 angka)": "3171010101800004" });
  await reg(c).getByRole("button", { name: "Daftarkan" }).click();
  await c.getByText("Pasien terdaftar").waitFor();
  flow.push(["central CS on Semua Cabang picks a branch and registers", (await main(c)).includes("Pasien Makassar")]);
  const back = await c.getByRole("link", { name: "Lanjutkan Janji dari Lead" }).getAttribute("href");
  flow.push(["registering from a lead leads back to its booking with the new patient", new RegExp(`^/lead/${LEAD}/janji\\?pasien=[0-9a-f-]{36}$`).test(back ?? "")]);
  await c.screenshot({ path: `${OUT}/cs-1440.png`, fullPage: true });
  await cCtx.close();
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
