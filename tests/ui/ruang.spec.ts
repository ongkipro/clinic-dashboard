// T-064 browser evidence (Ruang Tindakan, UX-9, 17:133-138, 19:102-104, PR-14) at 390/820/1180/1440 and 200 % text.
// The nurse opens Ruang (visits grouped by room, the unsigned one listed as not ready), opens a ready visit: the
// "Sebelum mulai" checklist keeps Mulai disabled until identity is ticked, starts with the issued gel, moves a stage,
// pauses and resumes, asks for Bahan Tambahan, opens Selesai Tindakan (four outcomes), records completion with a
// gel deviation; then stops the second visit's facial for the patient and its filler as a clinic stop (the
// front-office blocker shows); the blocked visit shows its blockers. A doctor (TOTP) reads the room. No console error.
// HYG-AUDIT-96: the patient stop chosen on the second visit's facial survives the form reset after a material deviation refused
// before the database (an invalid gel quantity): the finish records the patient stop. Without the fix the radios fall back to
// their mount value: none on a first open (the resend is refused for a missing outcome), Selesai after a Batal and reopen.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/ruang.spec.ts out-dir
// Seed: tests/ui/seeds/ruang.seed.ts — run: pnpm ui:run tests/ui/ruang.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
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
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; people: Record<string, { email: string; staffId: string }>; visits: Record<string, string> };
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
  waitFor(o?: object): Promise<void>; click(): Promise<void>; press(k: string): Promise<void>; fill(v: string): Promise<void>; innerText(): Promise<string>; textContent(): Promise<string | null>; count(): Promise<number>;
  check(): Promise<void>; getAttribute(n: string): Promise<string | null>; selectOption(v: string | object): Promise<unknown>; getByText(t: string | RegExp, o?: { exact?: boolean }): Locator;
  isChecked(): Promise<boolean>; isVisible(): Promise<boolean>; focus(): Promise<void>; evaluate<T>(f: (e: Element) => T): Promise<T>;
};
type Page = {
  goto(u: string): Promise<unknown>; waitForURL(u: string | RegExp): Promise<void>; waitForTimeout(ms: number): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void>;
  getByLabel(t: string, o?: { exact?: boolean }): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string | RegExp): Locator; locator(s: string): Locator;
  evaluate<T>(f: () => T): Promise<T>; screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>; addStyleTag(o: { content: string }): Promise<unknown>; reload(): Promise<unknown>;
  on(e: "console", f: (m: { type(): string; text(): string }) => void): void;
  on(e: "request", f: (r: { method(): string; url(): string }) => void): void; off(e: "request", f: (r: { method(): string; url(): string }) => void): void;
  keyboard: { press(k: string): Promise<void> };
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
  const open = async (who: string, totpRole: boolean, ip: string) => {
    const c = await ctxOf(ip);
    const p = await c.newPage();
    current = p;
    p.on("console", onConsole);
    await signIn(p, seed.people[who].email, totpRole);
    return { c, p };
  };
  const ok = async (p: Page, text: string | RegExp) => p.getByRole("status").filter({ hasText: text }).first().waitFor();

  // Nurse: the room list.
  const nur = await open("nur", false, "203.0.113.164");
  await nur.p.goto(`${BASE}/ruang`);
  await nur.p.getByRole("heading", { name: "Ruang Tindakan", level: 1 }).waitFor(); await loaded(nur.p);
  const list = await main(nur.p);
  flow.push(["list: visits grouped (Belum ditentukan); the one who can start says so and comes before the unsigned visit, which says what is missing",
    /[Bb]elum ditentukan[\s\S]*Ayu Lestari\s+Riwayat alergi belum ditanyakan\.\s+Siap dimulai[\s\S]*Facial Hidrasi[\s\S]*Citra Dewi\s+Riwayat alergi belum ditanyakan\.\s+Belum siap: \S/.test(list)]);
  await layouts(nur.p, "/ruang", "ruang");

  // The blocked visit: its blockers, no Mulai.
  await nur.p.goto(`${BASE}/ruang/${seed.visits.c}`);
  await nur.p.getByRole("heading", { name: "Citra Dewi", level: 1 }).waitFor();
  const blk = await main(nur.p);
  flow.push(["blocked: unsigned exam and missing consent named; Belum siap", /Belum siap/.test(blk) && /Pemeriksaan belum ditandatangani dokter/.test(blk) && /Persetujuan tindakan belum ada/.test(blk)]);
  await layouts(nur.p, `/ruang/${seed.visits.c}`, "terblokir");

  // The ready visit: the checklist; Mulai disabled until identity is ticked.
  await nur.p.goto(`${BASE}/ruang/${seed.visits.a}`);
  await nur.p.getByRole("heading", { name: "Ayu Lestari", level: 1 }).waitFor();
  const start = nur.p.getByRole("form", { name: "Mulai Facial Hidrasi" });
  const mulai = start.getByRole("button", { name: /^Mulai/ });
  flow.push(["checklist: Mulai disabled before identity; materials issued shown", (await mulai.getAttribute("aria-disabled")) === "true" && /Bahan sudah dikeluarkan apoteker/.test(await start.innerText())]);
  await layouts(nur.p, `/ruang/${seed.visits.a}`, "ceklis");
  await pickOption(start.getByLabel("Pelaksana"), { label: "Ners Dita" });
  // aria-disabled stops the mouse only: with only the identity missing, a key press on the held Mulai must not post either (SubmitButton cancels it).
  await mulai.press("Enter");
  await nur.p.waitForTimeout(800);
  flow.push(["checklist: Enter on the held Mulai starts nothing and gets no refusal", (await start.count()) === 1 && (await start.locator("[data-slot=form-error]").count()) === 0]);
  await nur.p.getByLabel(/Identitas pasien sudah dicocokkan/).check();
  await start.getByRole("button", { name: /^Mulai/ }).click();
  await nur.p.getByRole("timer").waitFor();
  flow.push(["started: timer, stage Persiapan, room from the material depot", /Ruang Tindakan 1/.test(await main(nur.p)) && /Berjalan · Persiapan/.test(await main(nur.p))]);
  await nur.p.getByRole("button", { name: "Lanjut ke Anestesi Topikal" }).click();
  await ok(nur.p, "Tahap berpindah.");
  await nur.p.getByRole("button", { name: "Jeda" }).click();
  await ok(nur.p, "Tindakan dijeda.");
  await nur.p.reload();
  await nur.p.getByRole("button", { name: "Lanjutkan" }).waitFor();
  flow.push(["timer: stage moved; paused (timer frozen)", /Dijeda · Anestesi Topikal/.test(await main(nur.p)) && /dijeda/.test((await nur.p.getByRole("timer").getAttribute("aria-label")) ?? "")]);
  await nur.p.getByRole("button", { name: "Lanjutkan" }).click();
  await ok(nur.p, "Tindakan dilanjutkan.");
  await layouts(nur.p, `/ruang/${seed.visits.a}`, "berjalan");
  // Bahan Tambahan: a new request to the pharmacist.
  await nur.p.getByRole("button", { name: "Bahan Tambahan" }).click();
  const extra = nur.p.getByRole("form", { name: "Bahan tambahan" });
  await pickOption(extra.getByLabel("Bahan"), { label: "Gel Pendingin (ml)" });
  await extra.getByLabel("Jumlah").fill("5");
  await extra.getByRole("button", { name: "Kirim ke Apoteker" }).click();
  await ok(nur.p, "Permintaan bahan tambahan dikirim ke apoteker.");
  flow.push(["Bahan Tambahan: sent to the pharmacist", true]);
  // Selesai Tindakan refused while the extra request is not issued; the sheet shows four outcomes.
  await nur.p.reload();
  await nur.p.getByRole("button", { name: "Selesai Tindakan" }).click();
  const fin = nur.p.getByRole("form", { name: "Selesai tindakan" });
  const outcomes = await fin.getByRole("group", { name: "Hasil tindakan" }).getByRole("radio").count(); // the form may ask more, such as the next visit
  flow.push(["Selesai Tindakan: four outcomes as large options", outcomes === 4]);
  await measure(nur.p, "selesai-1440", "selesai-1440");
  await nur.p.setViewportSize({ width: 390, height: 900 });
  await measure(nur.p, "selesai-390", "selesai-390");
  await nur.p.setViewportSize({ width: 1440, height: 900 });
  await fin.getByLabel(/Selesai sesuai rencana/).check();
  // The button is off, in reach of the keyboard, says why and sends nothing. The refusal of the server itself: tests/treatment/treatment.test.ts ("an open request blocks the finish").
  const save = fin.getByRole("button", { name: "Simpan Hasil" });
  let sent = 0;
  const count = (r: { method(): string; url(): string }) => { if (r.method() === "POST" && r.url().includes("/ruang/")) sent++; };
  nur.p.on("request", count);
  await save.focus();
  const held = await save.evaluate((b: Element) => ({ off: b.getAttribute("aria-disabled") === "true", reached: b === document.activeElement, why: document.getElementById(b.getAttribute("aria-describedby") ?? "")?.textContent ?? "" }));
  await nur.p.keyboard.press("Enter");
  await nur.p.waitForTimeout(500);
  nur.p.off("request", count);
  const look = (name: RegExp) => nur.p.getByRole("button", { name }).first().evaluate((b: Element) => getComputedStyle(b).backgroundColor);
  flow.push(["finish waits while Bahan Tambahan is still open (P1-1): off, in reach, with its reason, nothing sent", held.off && held.reached && /Menunggu bahan dari apoteker/.test(held.why) && sent === 0 && await fin.isVisible()]);
  flow.push(["the step button is as quiet as Jeda while the form of the end is open", (await look(/^(Lanjut ke |Lanjutkan$)/)) === (await look(/^Bahan Tambahan$/))]);
  await nur.c.close();

  // Pharmacist issues the extra request (via the database-backed module is not in this UI: the T-062 queue has no page
  // yet) — the nurse instead cancels nothing; the second visit shows the stops.
  const nur2 = await open("nur", false, "203.0.113.165");
  await nur2.p.goto(`${BASE}/ruang/${seed.visits.b}`);
  await nur2.p.getByRole("heading", { name: "Bunga Citra", level: 1 }).waitFor();
  const facial = nur2.p.getByRole("form", { name: "Mulai Facial Hidrasi" });
  await nur2.p.getByLabel(/Identitas pasien sudah dicocokkan/).check();
  await pickOption(facial.getByLabel("Pelaksana"), { label: "Ners Dita" });
  await facial.getByRole("button", { name: /^Mulai/ }).click();
  await nur2.p.getByRole("timer").waitFor();
  await nur2.p.locator("[data-rest]").waitFor({ state: "detached" }); // what comes to the place of Mulai rests 1.6 s (ui/layer-press.ts)
  await nur2.p.getByRole("button", { name: "Selesai Tindakan" }).click();
  const fin2 = nur2.p.getByRole("form", { name: "Selesai tindakan" });
  await fin2.getByLabel(/Dihentikan atas pilihan pasien/).check();
  await fin2.getByLabel("Alasan penghentian").fill("Pasien memilih berhenti");
  await fin2.getByLabel("Catatan tindakan").fill("Pipi kanan, satu lapis"); // GAPS N04: kept with the finish, signed later
  // HYG-AUDIT-96 (form reset): an invalid gel quantity is refused before the database, so the form keeps n (not remounted) and React
  // resets it in place: the stop, its reason and the quantity must survive, or the resend goes out without them.
  await fin2.getByRole("button", { name: "Ada penyimpangan bahan" }).click();
  const gel = fin2.getByLabel(/Gel Pendingin \(dikeluarkan/);
  await gel.fill("1,2,3");
  await fin2.getByRole("button", { name: "Simpan Hasil" }).click();
  await fin2.getByRole("alert").filter({ hasText: "Jumlah bahan belum benar." }).waitFor();
  const stopKept = await fin2.getByLabel(/Dihentikan atas pilihan pasien/).isChecked() && !(await fin2.getByLabel(/Selesai sesuai rencana/).isChecked());
  const noteKept = (await fin2.getByLabel("Catatan tindakan").inputValue()) === "Pipi kanan, satu lapis";
  const typedKept = (await fin2.getByLabel("Alasan penghentian").inputValue()) === "Pasien memilih berhenti" && (await gel.inputValue()) === "1,2,3";
  await gel.fill("4");
  await fin2.getByRole("button", { name: "Simpan Hasil" }).click();
  // a recorded finish unmounts the form with its status line (the entry is finished); a refusal keeps it: wait for it to go,
  // then read the VisitTrack (the outcome badge and the stored reason; no option label is left on the page)
  await fin2.waitFor({ state: "detached" });
  await nur2.p.getByText("Dihentikan atas pilihan pasien", { exact: true }).first().waitFor();
  const stopped = await main(nur2.p);
  flow.push(["HYG-AUDIT-96: the patient stop survives the refused material deviation; the finish records Dihentikan atas pilihan pasien", {
    stopKept, typedKept, noteKept, recordedStop: /Dihentikan atas pilihan pasien/.test(stopped) && /Pasien memilih berhenti/.test(stopped) && !/Selesai sesuai rencana/.test(stopped),
  }]);
  flow.push(["N04: the finished treatment shows performer, material batch and the unsigned note, with a way to sign and to ask for a control visit",
    /Pelaksana\s*Ners Dita/.test(stopped) && /Gel Pendingin, 4 .*batch/.test(stopped) && /Pipi kanan, satu lapis[\s\S]*belum ditandatangani/.test(stopped)
    && await nur2.p.getByRole("link", { name: "Pasang Autentikator" }).count() === 1 // this nurse has no authenticator yet: the way to sign starts there
     && await nur2.p.getByRole("button", { name: /Minta jadwal kontrol/i }).count() === 1]);
  // 0280: the room asks for a control visit; the front office opens Janji Baru from the list with that request ticked.
  await nur2.p.getByRole("button", { name: /Minta jadwal kontrol/i }).click();
  const ask = nur2.p.getByRole("form", { name: /^Minta jadwal kontrol/ });
  await ask.getByLabel("Tanggal kontrol").fill(new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10));
  await ask.getByRole("button", { name: "Kirim ke Resepsionis" }).click();
  await ask.waitFor({ state: "detached" });
  const desk = await open("fo", false, "203.0.113.168");
  await desk.p.goto(`${BASE}/jadwal/kontrol`);
  await desk.p.locator("main:visible a:visible", { hasText: "Buat Janji" }).first().click();
  const tick = desk.p.locator("main:visible [data-slot=control-choices] input[type=checkbox]");
  await tick.first().waitFor();
  flow.push(["0280: Buat Janji of a control request opens Janji Baru with that request ticked", await tick.count() === 1 && await tick.first().isChecked()]);
  await desk.p.screenshot({ path: `${OUT}/janji-kontrol-1440.png`, fullPage: true });
  await desk.c.close();
  const filler = nur2.p.getByRole("form", { name: "Mulai Filler Bibir" });
  const nurOptions = await filler.getByLabel("Pelaksana").innerText();
  flow.push(["patient stop recorded (counted); the filler offers no nurse as performer (delegation)", /Dihentikan atas pilihan pasien/.test(await main(nur2.p)) && !/Ners Dita/.test(nurOptions)]);
  await nur2.p.getByLabel(/Identitas pasien sudah dicocokkan/).check();
  await pickOption(filler.getByLabel("Pelaksana"), { label: "dr. Bima" });
  await filler.getByRole("button", { name: /^Mulai/ }).click();
  await nur2.p.getByRole("timer").waitFor();
  await nur2.p.locator("[data-rest]").waitFor({ state: "detached" }); // what comes to the place of Mulai rests 1.6 s (ui/layer-press.ts)
  await nur2.p.getByRole("button", { name: "Selesai Tindakan" }).click();
  const fin3 = nur2.p.getByRole("form", { name: "Selesai tindakan" });
  await fin3.getByLabel(/Dihentikan karena kendala klinik/).check();
  await fin3.getByLabel("Alasan penghentian").fill("Alat laser rusak");
  await fin3.getByRole("button", { name: "Simpan Hasil" }).click();
  // the sheet's own option has the same words: wait for the visit blocker the finish writes
  await nur2.p.getByText("Dihentikan klinik — jadwalkan ulang atau saldo").first().waitFor();
  const done = await main(nur2.p);
  flow.push(["clinic stop: the outcome and the front-office blocker show on the VisitTrack", /Dihentikan karena kendala klinik/.test(done) && /Dihentikan klinik — jadwalkan ulang atau saldo/.test(done)]);
  await layouts(nur2.p, `/ruang/${seed.visits.b}`, "hasil");
  await nur2.c.close();

  // A doctor (TOTP) reads the room; the front office does not.
  const doc = await open("doc2", true, "203.0.113.166");
  await doc.p.goto(`${BASE}/ruang`);
  await doc.p.getByRole("heading", { name: "Ruang Tindakan", level: 1 }).waitFor(); await loaded(doc.p);
  flow.push(["doctor: reads the room list; the treated visit shows its outcomes", /Bunga Citra[\s\S]*Selesai/.test(await main(doc.p))]);
  await doc.c.close();
  const fo = await open("fo", false, "203.0.113.167");
  await fo.p.goto(`${BASE}/ruang`);
  await fo.p.getByText("Anda tidak memiliki akses ke ruang tindakan.").waitFor();
  flow.push(["front office: no access to the room", true]);
  await fo.c.close();
} catch (e) {
  report.error = String(e).slice(0, 2500);
  if (current) await (current as Page).screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => undefined);
} finally {
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  await browser.close();
}
}
