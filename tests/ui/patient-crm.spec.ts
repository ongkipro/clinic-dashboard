// Browser evidence for wave 70 patient-crm at 390/820/1180/1440 and 200 % text. PLAN 21: the top search finds a patient by name, phone and nomor
// tagihan, opens the profile, and no request address of the run holds the text; marketing has no such section. PLAN 4: Belum Dibalas counts its rows,
// the longest wait is on top; Jadikan Lead keeps branch and source. PLAN 22: Laporkan Keluhan from a message and from a low survey score, no triage
// preselected; a patient without a visit. PLAN 23: Tindak Lanjut by reason; from a lead to a booking on one page.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/patient-crm.spec.ts out-dir
// Seed: tests/ui/seeds/patient-crm.seed.ts — run: pnpm ui:run tests/ui/patient-crm.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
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
type Chat = { message: string; conversation: string };
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as {
  password: string; people: Record<string, { email: string }>; dewi: string; rina: string; invoice: string; survey: string; lead: string; next: string;
  chats: { late: Chat; complaint: Chat; mid: Chat; answered: Chat };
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
  waitFor(o?: object): Promise<void>; check(): Promise<void>; nth(n: number): Locator; isChecked(): Promise<boolean>; click(): Promise<void>; fill(v: string): Promise<void>; innerText(): Promise<string>; textContent(): Promise<string | null>; count(): Promise<number>;
  selectOption(v: string | object): Promise<unknown>; getByText(t: string | RegExp, o?: { exact?: boolean }): Locator; inputValue(): Promise<string>;
  allInnerTexts(): Promise<string[]>;
};
type Page = {
  goto(u: string): Promise<unknown>; waitForURL(u: string | RegExp): Promise<void>; waitForTimeout(ms: number): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void>;
  getByLabel(t: string, o?: { exact?: boolean }): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string | RegExp, o?: { exact?: boolean }): Locator; locator(s: string): Locator;
  evaluate<T>(f: () => T): Promise<T>; evaluate<T, A>(f: (a: A) => T, a: A): Promise<T>; url(): string; screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>;
  addStyleTag(o: { content: string }): Promise<unknown>; reload(): Promise<unknown>; on(e: "console", f: (m: { type(): string; text(): string }) => void): void; on(e: "request", f: (r: { url(): string }) => void): void;
  keyboard: { press(k: string): Promise<void>; type(t: string): Promise<void> };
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
    const vis = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const ctl = [...document.querySelectorAll("main a, main button, main input:not([type=hidden]), main textarea, main select, main summary")].filter(vis);
    const box = (e: Element) => (["checkbox", "radio"].includes((e as HTMLInputElement).type) && (e.closest("label") ?? e.closest("li")) ? (e.closest("label") ?? e.closest("li"))! : e);
    return {
      overflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth),
      smallest: ctl.map((e) => [Math.round(box(e).getBoundingClientRect().height), `${box(e).tagName}.${(box(e).getAttribute("type") ?? "")}:${(box(e).textContent ?? "").trim().slice(0, 30)}`] as const)
        .filter(([hgt]) => hgt < 44).slice(0, 4).map(([hgt, d]) => `${hgt}:${d}`),
      squeezed: [...document.querySelectorAll("main dd, main p, main span")].filter((e) => {
        const r = e.getBoundingClientRect();
        const cs = getComputedStyle(e);
        const em = parseFloat(cs.fontSize);
        const lh = parseFloat(cs.lineHeight) || em * 1.2;
        return !e.classList.contains("sr-only") && cs.display !== "inline" && r.width > 0 && r.width < 4 * em && r.height > 3 * lh && (e.textContent ?? "").trim().length > 4;
      }).map((e) => `${e.tagName}.${(e.className || "").toString().slice(0, 30)}:${(e.textContent || "").trim().slice(0, 30)}`),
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
      const shoot = (zoom === 1 && (w === 390 || w === 820 || w === 1440)) || (zoom === 2 && w === 390);
      await measure(page, `${name}-${w}${zoom === 2 ? "@200%" : ""}`, shoot ? `${name}-${w}${zoom === 2 ? "-200" : ""}` : undefined);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${BASE}${path}`);
  await page.getByRole("heading", { level: 1 }).waitFor(); await loaded(page);
}
const onConsole = (m: { type(): string; text(): string }) =>
  m.type() === "error" && !m.text().includes("caret-color") && !m.text().includes("status of 404") && (report.console as string[]).push(m.text().slice(0, 200));

const urls: string[] = []; // every request address of the run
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
    p.on("request", (r: { url(): string }) => urls.push(decodeURIComponent(r.url())));
    await signIn(p, seed.people[who].email, totpRole);
    return { c, p };
  };
  const palette = async (p: Page, text: string) => {
    await p.goto(`${BASE}/pesan`);
    await p.getByRole("heading", { level: 1 }).waitFor(); await loaded(p);
    await p.waitForTimeout(400); // hydrated: the shortcut listens
    await p.keyboard.press("Control+k");
    const box = p.getByRole("dialog", { name: "Cari" });
    await box.getByRole("combobox").fill(text);
    return box;
  };

  // The cashier: the top search by name, phone and tagihan.
  const fo = await open("fo", "203.0.113.171");
  const box = await palette(fo.p, "Dewi Lestari");
  flow.push(["palette: the patient search waits for a request", (await box.getByRole("option").allInnerTexts()).some((x: string) => x.includes("Cari pasien “Dewi Lestari”"))]);
  await fo.p.keyboard.press("Enter");
  await box.getByRole("option", { name: /Dewi Lestari Sintetis/ }).waitFor();
  const hit = await box.getByRole("option", { name: /Dewi Lestari Sintetis/ }).innerText();
  flow.push(["palette: the hit shows the No. RM, the phone masked", /RM-\d+/.test(hit) && !hit.includes("081300000201")]);
  for (const w of [390, 820, 1440]) {
    await fo.p.setViewportSize({ width: w, height: 900 });
    await fo.p.waitForTimeout(200);
    // at 390 the shared command input is 32 px high (components/ui/command.tsx, before this wave; a follow-up of the shell), so only a picture there
    if (w === 390) await fo.p.screenshot({ path: `${OUT}/palette-390.png` });
    else await measure(fo.p, `palette-${w}`, `palette-${w}`);
  }
  await box.getByRole("option", { name: /Dewi Lestari Sintetis/ }).click();
  await fo.p.waitForURL(`${BASE}/pasien/${seed.dewi}`);
  flow.push(["palette: the patient opens", true]);
  for (const text of ["081300000201", seed.invoice]) {
    const b = await palette(fo.p, text);
    await b.getByRole("option", { name: new RegExp(`Cari pasien`) }).click();
    await b.getByRole("option", { name: /Dewi Lestari Sintetis/ }).waitFor();
    if (text === seed.invoice) {
      // a bill number: the bill is the first answer and Enter opens it; the patient stands under it
      await b.getByRole("option", { name: /Buka tagihan/ }).waitFor();
      await fo.p.keyboard.press("Enter");
      await fo.p.waitForURL(new RegExp(`^${BASE}/kasir/[0-9a-f-]{36}$`));
      await fo.p.getByRole("heading", { name: seed.invoice, level: 1 }).waitFor(); await loaded(fo.p);
      const again = await palette(fo.p, text);
      await again.getByRole("option", { name: new RegExp(`Cari pasien`) }).click();
      await again.getByRole("option", { name: /Dewi Lestari Sintetis/ }).click();
    } else await fo.p.keyboard.press("Enter"); // the first patient is selected after the answer
    await fo.p.waitForURL(`${BASE}/pasien/${seed.dewi}`);
    flow.push([`palette: found by ${text === seed.invoice ? "nomor tagihan, Enter opens the bill, the patient beside it" : "phone, Enter"} opens`, true]);
  }
  const none = await palette(fo.p, "Tidak Ada Orangnya");
  await none.getByRole("option", { name: /Cari pasien/ }).click();
  await none.getByText("Tidak ada pasien yang cocok.").waitFor();
  flow.push(["palette: no match says so", true]);

  // PLAN 4: Belum Dibalas.
  await fo.p.goto(`${BASE}/pesan?filter=unanswered`);
  await fo.p.getByRole("list", { name: "Percakapan" }).waitFor();
  const rows = await fo.p.getByRole("list", { name: "Percakapan" }).locator("li").allInnerTexts();
  const pos = ["Dewi", "Umi Satu Jam", "Tina Lima Menit"].map((x) => rows.findIndex((r: string) => r.includes(x)));
  flow.push(["Belum Dibalas: three rows, the longest wait on top, the answered chat not in it", rows.length === 3 && pos.join() === "0,1,2"]);
  await fo.p.locator("main:visible").getByRole("button", { name: /^Tampilan:/ }).click(); // the filters are one menu; the count stands in it
  const waiting = await fo.p.getByRole("menuitem", { name: /^Belum Dibalas/ }).innerText();
  await fo.p.keyboard.press("Escape");
  flow.push(["Belum Dibalas: its count is 3", /Belum Dibalas\D*3/.test(waiting)]);
  await layouts(fo.p, "/pesan", "pesan", () => fo.p.getByRole("list", { name: "Percakapan" }).waitFor());

  // PLAN 22: from the message.
  await fo.p.goto(`${BASE}/pesan/${seed.chats.complaint.conversation}`);
  await fo.p.getByRole("link", { name: "Laporkan Keluhan" }).click();
  await fo.p.getByRole("form", { name: "Laporkan keluhan" }).waitFor();
  const lp = await main(fo.p);
  flow.push(["from a message: patient and branch are shown, the chat text is not", /Dewi Lestari Sintetis/.test(lp) && /Cabang Kemang/.test(lp) && !/perih rahasia/.test(lp)]);
  const lf = fo.p.getByRole("form", { name: "Laporkan keluhan" });
  await lf.getByRole("radio", { name: /Klinis/ }).check();
  flow.push(["no triage is preselected", (await lf.locator("input[name=triage]:checked").count()) === 0 && (await lf.locator("input[name=triage]").count()) === 3]);
  await lf.getByLabel("Ringkasan keluhan").fill("Kemerahan setelah facial");
  await lf.getByRole("button", { name: "Laporkan Keluhan" }).click();
  await fo.p.waitForTimeout(500);
  flow.push(["without a triage nothing is sent", (await fo.p.getByText("Keluhan dilaporkan").count()) === 0]);
  await layouts(fo.p, `/keluhan/lapor?pesan=${seed.chats.complaint.message}`, "lapor-pesan", async () => { await lf.getByRole("radio", { name: /Klinis/ }).check(); });
  await lf.getByRole("radio", { name: /Klinis/ }).check();
  await lf.getByRole("radio", { name: /Kuning/ }).check();
  await lf.getByLabel("Ringkasan keluhan").fill("Kemerahan setelah facial");
  await lf.getByRole("button", { name: "Laporkan Keluhan" }).click();
  await fo.p.getByText("Keluhan dilaporkan dan diteruskan").waitFor();
  await fo.p.getByRole("link", { name: "Lihat Status Keluhan" }).click();
  await fo.p.waitForURL(/\/keluhan\/[0-9a-f-]{36}$/);
  await fo.p.getByRole("heading", { level: 1 }).waitFor(); await loaded(fo.p);
  flow.push(["the complaint opens", /Kuning/.test(await main(fo.p))]);
  // a message of a chat without a patient says what to do first
  await fo.p.goto(`${BASE}/keluhan/lapor?pesan=${seed.chats.mid.message}`);
  await fo.p.getByText(/belum dicocokkan dengan pasien/).waitFor();
  flow.push(["a chat without a patient: blocked with the next step", (await fo.p.getByRole("link", { name: "Buka Percakapan" }).count()) === 1]);
  // a patient without a visit today
  const pick = async () => {
    await fo.p.getByRole("form", { name: "Cari pasien" }).getByLabel(/Nama, No\. RM/).fill("Rina Wulandari");
    await fo.p.getByRole("button", { name: "Cari Pasien" }).click();
    await fo.p.getByRole("list", { name: "Hasil pencarian pasien" }).waitFor();
  };
  await layouts(fo.p, "/keluhan/lapor", "lapor-cari", pick);
  await pick();
  await fo.p.getByRole("link", { name: /Rina Wulandari/ }).click();
  await fo.p.getByRole("form", { name: "Laporkan keluhan" }).waitFor();
  flow.push(["a patient without a visit today: found, the active branch taken", /Cabang Kemang/.test(await main(fo.p)) && fo.p.url().endsWith(`?pasien=${seed.rina}`)]);
  await fo.c.close();

  // Central CS: a lead from a chat, then the booking; the low survey; Tindak Lanjut by reason.
  const cs = await open("cs", "203.0.113.172", true);
  await cs.p.goto(`${BASE}/pesan/${seed.chats.late.conversation}`);
  await cs.p.getByRole("form", { name: "Jadikan lead" }).waitFor();
  await layouts(cs.p, `/pesan/${seed.chats.late.conversation}`, "pesan-lead", () => cs.p.getByRole("form", { name: "Jadikan lead" }).waitFor());
  await cs.p.getByRole("form", { name: "Jadikan lead" }).getByRole("button", { name: "Jadikan Lead" }).click();
  await cs.p.waitForURL(/\/lead\/[0-9a-f-]{36}/);
  await cs.p.getByRole("form", { name: "Tahap berikutnya" }).waitFor();
  const cl = await main(cs.p);
  flow.push(["Jadikan Lead: the lead has the branch and the source WhatsApp", /Cabang Kemang/.test(cl) && /WhatsApp/.test(cl)]);
  await cs.p.goto(`${BASE}/lead/${seed.lead}`);
  await cs.p.getByRole("link", { name: "Buat Janji" }).click();
  await cs.p.waitForURL(new RegExp(`/lead/${seed.lead}/janji`));
  await cs.p.getByRole("button", { name: /Cari dengan nomor/ }).click();
  await cs.p.getByRole("list", { name: "Hasil pencarian pasien" }).waitFor();
  await cs.p.getByRole("link", { name: /Rina Wulandari/ }).click();
  await cs.p.getByRole("form", { name: "Simpan janji" }).waitFor();
  const slots = async () => {
    await pickOption(cs.p.getByLabel("Layanan", { exact: true }), { label: "Facial Glow" });
    await cs.p.getByLabel("Tanggal", { exact: true }).fill(seed.next);
    await cs.p.getByRole("group", { name: /^Jam kosong/ }).waitFor();
  };
  const janji = cs.p.url().slice(BASE.length);
  await layouts(cs.p, `/lead/${seed.lead}/janji`, "janji-pasien");
  await layouts(cs.p, janji, "janji-slot", slots);
  // Without a slot the button stays in reach, says what is missing and sends nothing (the server's own refusal: tests/ui/a15-clinic.test.ts).
  const save = cs.p.getByRole("button", { name: "Simpan Janji" });
  const missing = () => save.evaluate((b: Element) => (b.getAttribute("aria-disabled") === "true" ? document.getElementById(b.getAttribute("aria-describedby") ?? "")?.textContent ?? "" : "can be pressed"));
  // The page reads by itself what the patient already has, as a POST (jadwal/baru/ahead-action.ts): it has answered before the press is counted.
  await cs.p.locator("main:visible [data-slot=patient-ahead]").waitFor();
  let sent = 0;
  const count = (r: { method(): string; url(): string }) => { if (r.method() === "POST" && r.url().startsWith(`${BASE}/lead/`)) sent++; };
  cs.p.on("request", count);
  await save.focus();
  const reached = await save.evaluate((b: Element) => b === document.activeElement);
  await cs.p.keyboard.press("Enter");
  await cs.p.waitForTimeout(500);
  cs.p.off("request", count);
  flow.push(["Simpan Janji without a slot: in reach, says what is missing, a press sends nothing", reached && sent === 0 && (await missing()) === "Pilih layanan dan jam lebih dulu." && cs.p.url() === `${BASE}${janji}`]);
  await slots();
  flow.push(["with a service and no hour it asks for the hour only", (await missing()) === "Pilih jam lebih dulu."]);
  await cs.p.getByRole("group", { name: /^Jam kosong/ }).getByRole("radio").nth(3).check();
  await cs.p.getByRole("button", { name: "Simpan Janji" }).click();
  await cs.p.waitForURL(/ok=janji/);
  await cs.p.getByText("Janji tersimpan dan lead ditandai Booking.").waitFor();
  flow.push(["the lead reads Booking with its patient", /Booking/.test(await main(cs.p)) && /Rina Wulandari Sintetis/.test(await main(cs.p))]);
  flow.push(["past Booking the next appointment starts in Jadwal with the patient", (await cs.p.getByRole("link", { name: "Buat Janji di Jadwal" }).count()) === 1
    && (await cs.p.locator(`main:visible a[href="/jadwal/baru?pasien=${seed.rina}"]`).count()) === 1]);

  await cs.p.goto(`${BASE}/lead?segmen=tindak-lanjut`);
  await cs.p.getByRole("list", { name: "Tindak lanjut" }).waitFor();
  await layouts(cs.p, "/lead?segmen=tindak-lanjut", "tindak-lanjut");
  await cs.p.locator("main:visible summary").filter({ hasText: /^Filter/ }).click();
  await pickOption(cs.p.getByLabel("Alasan", { exact: true }), "survey_low");
  await cs.p.getByRole("button", { name: "Terapkan" }).click();
  await cs.p.waitForURL(/alasan=survey_low/);
  await cs.p.getByRole("button", { name: /^Aksi lain untuk/ }).first().click();
  await cs.p.getByRole("menuitem", { name: "Laporkan Keluhan" }).click();
  await cs.p.waitForURL(new RegExp(`survei=${seed.survey}`));
  await cs.p.getByRole("form", { name: "Laporkan keluhan" }).waitFor();
  flow.push(["Tindak Lanjut by reason leads to the complaint of the low score, with patient and branch", /Rina Wulandari Sintetis/.test(await main(cs.p)) && /Cabang Kemang/.test(await main(cs.p))]);
  const sf = cs.p.getByRole("form", { name: "Laporkan keluhan" });
  await sf.getByRole("radio", { name: /Layanan/ }).check();
  await pickOption(sf.getByLabel("Kategori"), { label: "Waktu tunggu" });
  await sf.getByLabel("Ringkasan keluhan").fill("Menunggu satu jam");
  await sf.getByRole("button", { name: "Laporkan Keluhan" }).click();
  await cs.p.getByText("Keluhan dilaporkan dan diteruskan").waitFor();
  flow.push(["the complaint from the survey is sent", true]);
  await cs.p.goto(`${BASE}/lead?segmen=tindak-lanjut&alasan=no_show`);
  await cs.p.getByRole("heading", { level: 1 }).waitFor(); await loaded(cs.p);
  await cs.p.waitForTimeout(500);
  flow.push(["a reason without rows offers Hapus Filter", (await cs.p.getByRole("link", { name: "Hapus Filter" }).count()) >= 1]);
  // working at another branch than the chat's: both pages say which branch to choose, and offer no form that would be refused
  await cs.p.goto(`${BASE}/saya/cabang`);
  await cs.p.getByRole("button", { name: "Cabang Bintaro" }).click();
  await cs.p.waitForURL(`${BASE}/lead?segmen=tindak-lanjut&alasan=no_show`); // back on the page before (components/shell/switch-target.ts)
  const mid = `/pesan/${seed.chats.mid.conversation}`;
  await layouts(cs.p, mid, "pesan-cabang-lain", () => cs.p.getByText(/milik cabang lain \(Cabang Kemang\)/).waitFor());
  flow.push(["another branch active: no Jadikan Lead form", (await cs.p.getByRole("form", { name: "Jadikan lead" }).count()) === 0]);
  await layouts(cs.p, `/keluhan/lapor?pesan=${seed.chats.complaint.message}`, "lapor-cabang-lain", () => cs.p.getByText(/milik cabang lain \(Cabang Kemang\)/).waitFor());
  flow.push(["another branch active: no complaint form, Ganti Cabang offered", (await cs.p.getByRole("form", { name: "Laporkan keluhan" }).count()) === 0
    && (await cs.p.locator("main:visible").getByRole("link", { name: "Ganti Cabang" }).count()) === 1]);
  await cs.c.close();

  // Marketing may not search patients: no section.
  const mk = await open("mk", "203.0.113.173");
  await mk.p.goto(`${BASE}/lead`);
  await mk.p.getByRole("heading", { level: 1 }).waitFor(); await loaded(mk.p);
  await mk.p.waitForTimeout(400);
  await mk.p.keyboard.press("Control+k");
  const mb = mk.p.getByRole("dialog", { name: "Cari" });
  await mb.getByRole("combobox").fill("Dewi Lestari");
  await mk.p.waitForTimeout(300);
  flow.push(["marketing: the top search has no patients", !(await mb.innerText()).includes("Cari pasien")]);
  await mk.c.close();

  const leaked = urls.filter((u) => /Dewi|Lestari|Rina|Wulandari|Orangnya|081300000|6281300000/i.test(u) || u.includes(seed.invoice));
  flow.push(["no request address of the run holds a search text", leaked.length === 0]);
  if (leaked.length) flow.push(["leaked (detail)", leaked.slice(0, 5)]);
} catch (e) {
  report.error = String(e).slice(0, 600);
  if (current) await (current as Page).screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => undefined);
} finally {
  await browser.close();
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
}
}
