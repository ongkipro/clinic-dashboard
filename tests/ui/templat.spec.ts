// T-058 browser evidence (Templat Dokumen UX-54, Surat 19:92, PR-74) at 390/820/1180/1440 and 200 % text. The admin
// pusat's template list by kind, a template page with preview, placeholder list and history; Simpan Versi on a used
// version publishes a new one; a template that names patient data is refused; the facility head sees the clinical
// kinds only; the doctor creates a letter from today's visit, edits the draft, signs with the TOTP step-up form
// (HYG-AUDIT-2), opens a signed letter (locked, versions), corrects it as a new version and downloads the PDF;
// the FO gets the permission state. No console error.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/templat.spec.ts out-dir
// Seed: tests/ui/seeds/templat.seed.ts — run: pnpm ui:run tests/ui/templat.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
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
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; people: Record<string, { email: string; staffId: string }>; branch: string; visits: Record<string, string>; letters: Record<string, string>; templates: Record<string, string> };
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
// Authenticator secrets by email: a correction past the 5-minute step-up window asks for a fresh code.
const secrets: Record<string, string> = {};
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
  secrets[email] = secret;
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

  // Admin pusat: Templat Dokumen by kind; a template page; Simpan Versi on a used version; patient data refused.
  const ap = await open("ap", true, "203.0.113.221");
  await ap.p.goto(`${BASE}/templat`);
  await ap.p.waitForURL(`${BASE}/templat/dokumen`);
  await ap.p.getByRole("heading", { name: "Templat Dokumen", level: 1 }).waitFor();
  flow.push(["index: /templat sends the admin pusat to Templat Dokumen", true]);
  const segs = ap.p.getByRole("group", { name: "Tampilan", exact: true });
  flow.push(["list: the two kinds in use as segments", (await segs.getByRole("link").allInnerTexts()).join("|") === "Struk|Surat"]);
  await layouts(ap.p, "/templat/dokumen?jenis=letter", "daftar");
  await ap.p.goto(`${BASE}/templat/dokumen/${seed.templates.letter}`);
  await ap.p.getByRole("heading", { name: "Surat Keterangan Istirahat", level: 1 }).waitFor();
  const tp = await main(ap.p);
  flow.push(["template: preview from samples, used notice, history", tp.includes("Pasien Contoh (RM-CONTOH)") && tp.includes("Versi ini sudah dipakai. Perubahan Anda disimpan sebagai versi baru") && tp.includes("Versi 1")]);
  await layouts(ap.p, `/templat/dokumen/${seed.templates.letter}`, "templat");
  const body = ap.p.getByLabel("Isi templat");
  await hydrated(ap.p, 'textarea[name="body"]');
  await body.fill(`${await body.inputValue()}\nBerlaku sejak {{tanggal}}.`);
  await ap.p.getByRole("button", { name: "Simpan Versi" }).click();
  await ap.p.getByText("Versi baru tersimpan dan kini berlaku.").waitFor();
  await ap.p.goto(`${BASE}/templat/dokumen/${seed.templates.letter}`);
  await ap.p.getByRole("heading", { name: "Surat Keterangan Istirahat", level: 1 }).waitFor();
  flow.push(["Simpan Versi: version 2 active, version 1 kept", /Versi 2 · berlaku sekarang[\s\S]*Versi 1 · lama · sudah dipakai/.test(await main(ap.p))]);
  const b2 = ap.p.getByLabel("Isi templat");
  await hydrated(ap.p, 'textarea[name="body"]');
  await b2.fill(`${await b2.inputValue()} Pasien RM-000777`);
  await ap.p.getByRole("button", { name: "Simpan Versi" }).click();
  await ap.p.getByText(/Templat tidak boleh memuat data pasien/).waitFor();
  flow.push(["patient data in a template is refused with the reason", true]);
  await ap.p.goto(`${BASE}/templat/dokumen/baru?jenis=letter`);
  await ap.p.getByRole("heading", { name: "Buat Templat", level: 1 }).waitFor();
  await layouts(ap.p, "/templat/dokumen/baru?jenis=letter", "baru");
  // P17: a template is made with the buttons alone. A refusal names what is missing and keeps what was typed; the last field completes it.
  await ap.p.getByLabel("Nama templat").fill("Surat Uji");
  const nb = ap.p.getByLabel("Isi templat");
  await hydrated(ap.p, 'textarea[name="body"]');
  await nb.fill("Surat");
  for (const name of ["Nama badan usaha klinik", "Tanggal dokumen", "Nama pasien", "Nomor rekam medis", "Nama dokter"]) await ap.p.getByRole("button", { name, exact: true }).click();
  await ap.p.getByRole("button", { name: "Simpan Templat" }).click();
  await ap.p.getByText("Isian wajib belum ada: Nomor SIP dokter di cabang.").waitFor();
  check("Buat Templat: field buttons write into the text; a refusal names the missing field and keeps the text and the name",
    (await nb.inputValue()) === "Surat {{klinik.nama}} {{tanggal}} {{pasien.nama}} {{pasien.no_rm}} {{dokter.nama}}" && (await ap.p.getByLabel("Nama templat").inputValue()) === "Surat Uji",
    { body: await nb.inputValue() });
  await ap.p.getByRole("button", { name: "Nomor SIP dokter di cabang", exact: true }).click();
  await ap.p.getByRole("button", { name: "Simpan Templat" }).click();
  await ap.p.getByRole("heading", { name: "Surat Uji", level: 1 }).waitFor();
  flow.push(["Buat Templat: saved, the new template's page opens", /\/templat\/dokumen\/[0-9a-f-]{36}$/.test(ap.p.url())]);
  await ap.c.close();

  // Facility head: letters only, so no segments; N12: a template from the starting text alone, a draft until someone has checked it.
  const fh = await open("fh", true, "203.0.113.222");
  await fh.p.goto(`${BASE}/templat/dokumen`);
  await fh.p.getByRole("heading", { name: "Templat Dokumen", level: 1 }).waitFor();
  flow.push(["facility head: letters only, and where the consent text is written",
    (await fh.p.getByRole("group", { name: "Tampilan", exact: true }).count()) === 0 && (await main(fh.p)).includes("Penjelasannya ditulis pada tiap layanan di Master Layanan.")]);
  await fh.p.goto(`${BASE}/templat/dokumen/baru?jenis=letter`);
  await pickOption(fh.p.getByLabel("Jenis surat"), { label: "Surat Rujukan" });
  await fh.p.getByLabel("Nama templat").fill("Zz Rujukan Teks Awal");
  await fh.p.getByRole("button", { name: "Pakai Teks Awal" }).click();
  await measure(fh.p, "teks-awal-1440", "teks-awal-1440"); // not layouts(): it reloads, and the text is not saved yet
  await fh.p.getByRole("button", { name: "Simpan Draf" }).click();
  await fh.p.getByRole("heading", { name: "Zz Rujukan Teks Awal", level: 1 }).waitFor();
  flow.push(["starting text: saved as a draft", (await main(fh.p)).includes("Draf, belum diperiksa")]);
  await fh.p.getByRole("button", { name: "Sudah Diperiksa, Hapus Tanda Draf" }).click();
  await fh.p.getByRole("button", { name: "Simpan Versi" }).click();
  await fh.p.getByText("Versi baru tersimpan dan kini berlaku.").waitFor();
  flow.push(["starting text: checked, the template is in use", !(await main(fh.p)).includes("Draf, belum diperiksa")]);
  await fh.c.close();

  // Doctor: Buat Surat from today's visit; draft; signing through the step-up form; a signed letter; correction; PDF.
  const doc = await open("doc", true, "203.0.113.223");
  await doc.p.goto(`${BASE}/templat/surat/baru?visit=${seed.visits.sari}`);
  await doc.p.getByRole("heading", { name: "Buat Surat", level: 1 }).waitFor();
  await layouts(doc.p, `/templat/surat/baru?visit=${seed.visits.sari}`, "buat");
  await pickOption(doc.p.getByLabel("Templat", { exact: true }), { label: "Surat Keterangan Istirahat (Surat Keterangan)" });
  await doc.p.getByRole("button", { name: "Buat Surat" }).click();
  await doc.p.getByRole("heading", { name: "Sari Surat", level: 1 }).waitFor();
  flow.push(["draft: filled from the patient and the doctor's SIP; signing uses the TOTP step-up form", (await doc.p.getByLabel("Isi surat", { exact: true }).inputValue()).includes("SIP SIP-AYU-2026")
    && (await doc.p.getByRole("form", { name: "Tanda tangani surat" }).getByLabel("Kode autentikator").count()) === 1]);
  const lb = doc.p.getByLabel("Isi surat", { exact: true });
  await hydrated(doc.p, 'textarea[name="body"]');
  await lb.fill(`${await lb.inputValue()}\nIstirahat dua hari.`);
  // HYG-AUDIT-86 (UIB-05): the letter's stored draft is what is signed, so typed text holds Tanda Tangani until it is saved; the
  // Simpan Draf beside the sign saves the draft and releases it.
  const lsf = doc.p.getByRole("form", { name: "Tanda tangani surat" });
  const lsign = lsf.getByRole("button", { name: "Tanda Tangani", exact: true });
  const held = (await lsf.getByText(/Ada perubahan yang belum disimpan/).count()) === 1 && (await lsign.getAttribute("aria-disabled")) === "true";
  await lsf.getByRole("button", { name: "Simpan Draf" }).click();
  await doc.p.getByText("Draf tersimpan.").waitFor();
  const released = (await lsf.getByText(/belum disimpan/).count()) === 0 && (await lsign.getAttribute("aria-disabled")) !== "true"
    && (await lb.inputValue()).includes("Istirahat dua hari.");
  check("HYG-AUDIT-86: a typed letter draft holds Tanda Tangani (reason named); Simpan Draf beside it saves and releases it", held && released, { held, released });
  flow.push(["draft: saved; the form keeps the result", true]);
  // HYG-AUDIT-90: a save from a second tab makes this page stale: Tanda Tangani is refused with the reason, and the draft stays.
  const tab = await doc.c.newPage();
  await tab.goto(doc.p.url());
  const tb = tab.getByLabel("Isi surat", { exact: true });
  await hydrated(tab, 'textarea[name="body"]');
  await tb.fill(`${await tb.inputValue()}\nKontrol dua minggu, dari tab lain.`);
  await tab.getByRole("form", { name: "Tanda tangani surat" }).getByRole("button", { name: "Simpan Draf" }).click();
  await tab.getByText("Draf tersimpan.").waitFor();
  await tab.close();
  await doc.p.waitForTimeout(31_000); // a new 30-second TOTP window (the enrolment code is not accepted twice)
  await lsf.getByLabel("Kode autentikator").fill(totp(secrets[seed.people.doc.email]));
  await lsign.click();
  await lsf.getByText("Isi berubah sejak halaman ini dibuka. Muat ulang untuk melihat versi terbaru.").waitFor();
  await doc.p.reload();
  await lsign.waitFor();
  const reloaded = (await lb.inputValue()).includes("dari tab lain.");
  await lsign.click(); // inside the 5-minute step-up window: no new code
  await doc.p.getByText(/Ditandatangani · versi 1/).first().waitFor();
  check("HYG-AUDIT-90: a letter made stale by a second tab cannot be signed; after a reload the newer text is shown and signs", reloaded, { reloaded });
  await layouts(doc.p, `/templat/surat/${seed.letters.draft}`, "draf");
  await doc.p.goto(`${BASE}/templat/surat/${seed.letters.signed}`);
  await doc.p.getByRole("heading", { name: "Dewi Tertanda", level: 1 }).waitFor();
  const sg = await main(doc.p);
  flow.push(["signed: locked badge, version 1, PDF link and print button", sg.includes("Ditandatangani · versi 1") && sg.includes("Versi 1 · asli") && (await doc.p.getByRole("link", { name: "Unduh PDF" }).count()) === 1 && (await doc.p.getByRole("button", { name: "Cetak Surat" }).count()) === 1]);
  await layouts(doc.p, `/templat/surat/${seed.letters.signed}`, "tertanda");
  const cb = doc.p.getByLabel("Isi surat yang dikoreksi");
  await hydrated(doc.p, 'textarea[name="body"]');
  await cb.fill((await cb.inputValue()).replace("memerlukan istirahat", "memerlukan istirahat tiga hari"));
  await doc.p.getByLabel("Alasan koreksi").fill("Lama istirahat belum ditulis");
  // HYG-AUDIT-86 review R2 (BTN-09): a refused correction (a wrong code) keeps the typed body and reason in the remounted form.
  await doc.p.getByLabel("Kode autentikator").fill("000000");
  await doc.p.getByRole("button", { name: "Simpan Koreksi" }).click();
  await doc.p.getByText("Masukkan kode autentikator 6 digit yang masih berlaku.").waitFor();
  flow.push(["HYG-AUDIT-86 review: a refused correction (wrong code) keeps the typed body and reason",
    (await cb.inputValue()).includes("memerlukan istirahat tiga hari") && (await doc.p.getByLabel("Alasan koreksi").inputValue()) === "Lama istirahat belum ditulis"]);
  // The layout passes above take longer than the 5-minute step-up window, so the correction asks for a code.
  await doc.p.getByLabel("Kode autentikator").fill(totp(secrets[seed.people.doc.email]));
  await doc.p.getByRole("button", { name: "Simpan Koreksi" }).click();
  await doc.p.getByText("Koreksi tersimpan sebagai versi baru.").waitFor();
  await doc.p.goto(`${BASE}/templat/surat/${seed.letters.signed}`);
  await doc.p.getByRole("heading", { name: "Dewi Tertanda", level: 1 }).waitFor();
  const afterCorrection = await main(doc.p);
  const currentBody = await doc.p.locator('main:visible #isi [data-print="a4"] [data-part="content"]').innerText();
  const threeDays = currentBody.match(/memerlukan istirahat tiga hari/g)?.length ?? 0;
  const oldSentence = /memerlukan istirahat\./.test(currentBody);
  flow.push(["correction: version 2 with its reason, version 1 kept", /Versi 2 · koreksi[\s\S]*Alasan: Lama istirahat belum ditulis[\s\S]*Versi 1 · asli/.test(afterCorrection)]);
  check("correction: version 2 holds the new sentence once without the old sentence beside it",
    threeDays === 1 && !oldSentence,
    { threeDays, oldSentence, currentBody: currentBody.slice(0, 300) });
  await doc.p.screenshot({ path: `${OUT}/koreksi-1440.png`, fullPage: true });
  const pdf = await doc.p.evaluate(async () => {
    const r = await fetch(location.pathname + "/pdf");
    return { status: r.status, type: r.headers.get("content-type"), head: new TextDecoder().decode((await r.arrayBuffer()).slice(0, 5)) };
  });
  flow.push(["PDF: an attachment that is a PDF", pdf.status === 200 && pdf.type === "application/pdf" && pdf.head === "%PDF-"]);
  await doc.p.goto(`${BASE}/templat/surat`);
  await doc.p.getByRole("heading", { name: "Surat", level: 1 }).waitFor(); await loaded(doc.p);
  flow.push(["Surat list: the doctor's letters with their state", (await doc.p.getByRole("row", { name: /Dewi Tertanda.*sudah dikoreksi.*Ditandatangani/ }).count()) > 0 && (await main(doc.p)).includes("Draf")]);
  await layouts(doc.p, "/templat/surat", "surat");
  await doc.c.close();

  // FO: no page.
  const fo = await open("fo", false, "203.0.113.224");
  await fo.p.goto(`${BASE}/templat/surat/${seed.letters.signed}`);
  await fo.p.getByRole("heading", { name: "Surat", level: 1 }).waitFor(); await loaded(fo.p);
  const ft = await main(fo.p);
  flow.push(["FO: permission state with the page's title, no letter content", ft.includes("Surat") && ft.includes("Halaman ini untuk peran") && !ft.includes("Dewi Tertanda") && !ft.includes("istirahat")]);
  await fo.c.close();
} catch (e) {
  report.error = String(e).slice(0, 2500);
  if (current) await (current as Page).screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => undefined);
} finally {
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  await browser.close();
}
}
