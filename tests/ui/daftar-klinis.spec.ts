// PLAN.md ranks 7 to 10 in the browser, at 390/820/1180/1440 and 200 % text. Rank 7: Antrean Dokter shows the intake a BC sends in a second
// session within 35 s, ready patients first with the minutes waited and an allergy badge; a reason the doctor is typing in Permintaan Klinis stays
// while another session changes the list and while the network is down (no page reload); the nurse's next patient is one who checked in and can start, before
// others who came earlier; the booking is a separate line. Rank 8: 3 sessions left on Antrean Dokter, Lembar Pemeriksaan and Pasienku, and no package price in any of the three
// answers; the nurse sees no sessions (PLAN Q6). Rank 9: Persetujuan Tindakan shows birth date and allergies; signing from a room returns to that room; a foreign `dari` falls back to
// the list. Rank 10: yesterday's draft is under "Belum Ditandatangani" and leaves once the doctor signs it. No console error.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/daftar-klinis.spec.ts out-dir
// Seed: tests/ui/seeds/daftar-klinis.seed.ts — run: pnpm ui:run tests/ui/daftar-klinis.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; people: Record<string, { email: string }>; visits: Record<string, string>; requests: Record<string, string> };
mkdirSync(OUT, { recursive: true });
const report: Record<string, unknown> = { layout: {}, flow: [], console: [] };
const flow = report.flow as [string, unknown][];
const check = (name: string, pass: boolean, detail?: unknown) => {
  flow.push([name, pass]);
  if (!pass) flow.push([`${name} (detail)`, String(JSON.stringify(detail) ?? "").slice(0, 1200)]);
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
  first(): Locator; filter(o: object): Locator; locator(s: string): Locator; getByRole(r: string, o?: object): Locator; getByLabel(t: string | RegExp, o?: object): Locator; getByText(t: string | RegExp, o?: object): Locator;
  waitFor(o?: object): Promise<void>; click(): Promise<void>; fill(v: string): Promise<void>; innerText(): Promise<string>; textContent(): Promise<string | null>; count(): Promise<number>; inputValue(): Promise<string>;
  getAttribute(n: string): Promise<string | null>; allInnerTexts(): Promise<string[]>; boundingBox(): Promise<{ x: number; y: number; width: number; height: number } | null>; scrollIntoViewIfNeeded(): Promise<void>;
};
type Page = {
  goto(u: string): Promise<unknown>; url(): string; waitForURL(u: string | RegExp): Promise<void>; waitForTimeout(ms: number): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void>; content(): Promise<string>;
  getByLabel(t: string | RegExp, o?: object): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string | RegExp, o?: object): Locator; locator(s: string): Locator; evaluate<T>(f: (() => T) | string): Promise<T>;
  screenshot(o: object): Promise<unknown>; addStyleTag(o: { content: string }): Promise<unknown>; mouse: { move(x: number, y: number, o?: object): Promise<void>; down(): Promise<void>; up(): Promise<void> };
  on(e: "console", f: (m: { type(): string; text(): string }) => void): void; context(): { setOffline(b: boolean): Promise<void> };
};
let ip = 210;
let secretOfDoctor = "";
async function open(key: string, totpRole = false) {
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": `203.0.113.${ip++}` } });
  const p: Page = await c.newPage();
  shown.page = p;
  p.on("console", (m) => { if (m.type() === "error" && !m.text().includes("caret-color") && !(quietNetwork && /ERR_INTERNET_DISCONNECTED/.test(m.text()))) (report.console as string[]).push(`${key}: ${m.text().slice(0, 200)}`); });
  await p.goto(`${BASE}/masuk`);
  await p.getByLabel("Email").fill(seed.people[key].email);
  await p.getByLabel("Kata sandi").fill(seed.password);
  await p.getByRole("button", { name: "Masuk" }).click();
  await p.waitForURL(new RegExp(`^${BASE}/(?!masuk)[^?#]`));
  if (totpRole) {
    await p.goto(`${BASE}/staf`);
    await p.waitForURL(`${BASE}/aktifkan-2fa`);
    await p.getByLabel("Kata sandi").fill(seed.password);
    await p.getByRole("button", { name: "Lanjut" }).click();
    secretOfDoctor = (await p.getByLabel("Kunci autentikator").textContent())!.trim();
    await p.getByLabel("Masukkan kode 6 digit").fill(totp(secretOfDoctor));
    await p.getByRole("button", { name: "Aktifkan" }).click();
    await p.getByRole("checkbox", { name: "Kode sudah saya simpan" }).click(); // step 3 of the enrolment
    await p.getByRole("button", { name: "Selesai" }).click();
    await p.waitForURL(new RegExp(`^${BASE}/(?!masuk|aktifkan-2fa)[^?#]`));
  }
  return { c, p };
}
const main = (p: Page) => p.locator("main:visible").first().innerText();
async function layouts(page: Page, path: string, name: string) {
  for (const w of [390, 820, 1180, 1440]) {
    for (const zoom of [1, 2]) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.goto(`${BASE}${path}`);
      await page.getByRole("heading", { level: 1 }).waitFor(); await loaded(page);
      if (zoom === 2) await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
      await page.waitForTimeout(200);
      const key = `${name}-${w}${zoom === 2 ? "@200%" : ""}`;
      (report.layout as Record<string, unknown>)[key] = await page.evaluate(() => ({
        overflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth),
        squeezed: [...document.querySelectorAll("main dd, main p, main span")].filter((e) => {
          const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); const em = parseFloat(cs.fontSize); const lh = parseFloat(cs.lineHeight) || em * 1.2;
          return !e.classList.contains("sr-only") && cs.display !== "inline" && r.width > 0 && r.width < 4 * em && r.height > 3 * lh && (e.textContent ?? "").trim().length > 4;
        }).map((e) => (e.textContent || "").trim().slice(0, 30)),
      }));
      Object.assign((report.layout as Record<string, object>)[key], await targets(page as never));
      if (zoom === 1 || w === 390) await page.screenshot({ path: `${OUT}/${key.replace("@200%", "-200")}.png`, fullPage: true });
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${BASE}${path}`);
  await page.getByRole("heading", { level: 1 }).waitFor(); await loaded(page);
}
// The page is server-rendered first: a stroke before hydration draws nothing, so it draws again until the pad reports the signature.
async function draw(page: Page, on: Pick<Locator, "getByRole" | "getByText"> = page) {
  const pad = on.getByRole("img", { name: "Kotak tanda tangan pasien atau wali" });
  for (let i = 0; i < 6; i++) {
    await pad.scrollIntoViewIfNeeded();
    const x = (await pad.boundingBox())!;
    await page.mouse.move(x.x + 20, x.y + x.height / 2);
    await page.mouse.down();
    await page.mouse.move(x.x + x.width / 2, x.y + 30, { steps: 8 });
    await page.mouse.move(x.x + x.width - 20, x.y + x.height - 30, { steps: 8 });
    await page.mouse.up();
    if ((await on.getByText("Tanda tangan siap disimpan.").count()) > 0) return;
    await page.waitForTimeout(400);
  }
  throw new Error("the signature pad did not take a stroke");
}
// Seconds until `ok` holds, or null after `max`.
async function within(max: number, ok: () => Promise<boolean>): Promise<number | null> {
  const from = Date.now();
  while (Date.now() - from < max * 1000) {
    if (await ok()) return (Date.now() - from) / 1000;
    await new Promise((r) => setTimeout(r, 500));
  }
  return null;
}
// The package's price, what is left of it (3 of 5 sessions) or the price of one session, in any spelling, or a money field by name, anywhere in
// the document (the streamed data included). Pasienku shows the BC's own target and commission in rupiah, so "Rp" itself is judged per page.
const priced = (html: string) => /(?<!\d)(?:1[.,]?250|750|250)[.,]?000(?!\d)/.test(html) || /\\?"(?:normal_)?(?:price|balance|rupiah|paid|outstanding|unlocked)\w*\\?":/i.test(html);
const born = "1992-03-14"; // every seeded patient
const age = () => {
  const [y, m, d] = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date()).split("-").map(Number);
  const [by, bm, bd] = born.split("-").map(Number);
  return y - by - (m * 100 + d < bm * 100 + bd ? 1 : 0);
};

const browser = await chromium.launch();
const shown: { page: Page | null } = { page: null };
let quietNetwork = false;
try {
  const bc = await open("bc");
  const doc = await open("doc", true);
  const nur = await open("nur");
  // One part that throws is a failed check and does not hide the parts after it.
  const part = async (name: string, on: Page, fn: () => Promise<void>) => {
    shown.page = on;
    try {
      await fn();
    } catch (e) {
      check(`${name}: finished`, false, String((e as Error).message ?? e).slice(0, 900));
      await on.screenshot({ path: `${OUT}/error-${name}.png`, fullPage: true }).catch(() => undefined);
    }
  };

  await part("pasienku", bc.p, async () => { // Rank 8, Pasienku (BC)
  await bc.p.goto(`${BASE}/pasienku`);
  await bc.p.getByRole("heading", { level: 1 }).waitFor();
  await bc.p.getByText("Ayu Paket").first().waitFor();
  const pasienku = await main(bc.p);
  check("Pasienku: the package reminder and the patient waiting for the doctor both show 3 sessions and the expiry", /Sisa 3 sesi \(2 lagi sudah disiapkan untuk kunjungan\) · berlaku sampai \d/.test(pasienku) && /Paket Glow 5x: sisa 3 sesi \(2 lagi sudah disiapkan untuk kunjungan\), berlaku s\.d\. \d/.test(pasienku), pasienku);
  check("Pasienku: no package price in the answer", !priced(await bc.p.content()));
  await layouts(bc.p, "/pasienku", "pasienku");
  });

  await part("antrean-dokter", doc.p, async () => { // Rank 7 and 8, Antrean Dokter; rank 10 section
  // Two people may examine here, so the page opens on the doctor's own patients (0673); the whole queue is the tab Semua.
  await doc.p.goto(`${BASE}/pemeriksaan`);
  await doc.p.getByRole("heading", { level: 1 }).waitFor(); await loaded(doc.p);
  const own = await doc.p.getByRole("table", { name: "Pasien hari ini" }).locator("tbody tr").allInnerTexts();
  check("Antrean Dokter: Pasien Saya holds her own five; a patient without a doctor is counted in the tab beside it",
    own.length === 5 && !own.some((x) => /Ayu Paket|Eka Baru/.test(x)) && /Belum Ada Dokter\s*\(2\)/.test(await main(doc.p)), own);
  await doc.p.goto(`${BASE}/pemeriksaan?tampil=semua`);
  await doc.p.getByRole("heading", { level: 1 }).waitFor(); await loaded(doc.p);
  const list = doc.p.getByRole("table", { name: "Pasien hari ini" }); // a table from 672 px of its own width
  await list.waitFor();
  // the avatar's initials stand on the line before the name
  const names = (await list.locator("tbody tr").allInnerTexts()).map((x) => x.split("\n").map((l) => l.trim()).find((l) => l && !/^[A-Z]{2}$/.test(l)));
  const q0 = await main(doc.p);
  const row = async (name: string) => (await list.locator("tbody tr").filter({ hasText: name }).allInnerTexts()).join(" ");
  const ayu = await row("Ayu Paket");
  check("Antrean Dokter: the ready patient is first, then the one still with the BC who came earlier", names[0] === "Ayu Paket" && names.indexOf("Eka Baru") === 1, names);
  check("Antrean Dokter: minutes waited, allergy badge, 3 sessions and the expiry on the row", /menunggu \d+ menit/.test(ayu) && ayu.includes("1 catatan alergi") && /Paket Glow 5x: sisa 3 sesi .*berlaku s\.d\. \d/.test(ayu), ayu);
  const allergyTone = (name: string) => list.locator("tbody tr").filter({ hasText: name }).locator("[data-slot='status-badge']").filter({ hasText: /alergi/i, visible: true }).getAttribute("data-tone");
  check("Antrean Dokter: a recorded allergy is red", (await allergyTone("Ayu Paket")) === "danger");
  check("Antrean Dokter: no package price in the answer", !priced(await doc.p.content()) && !/Rp\s?\d/.test(await doc.p.content()));
  check("Belum Ditandatangani: yesterday's draft is listed, not in today's queue", /Belum Ditandatangani \(1\)[\s\S]*Citra Kemarin/.test(q0) && !names.includes("Citra Kemarin"), q0);
  await layouts(doc.p, "/pemeriksaan?tampil=semua", "antrean-dokter");

  // Rank 7: the BC sends Eka's intake in the other session; the doctor's list changes by itself
  await doc.p.evaluate("window.__same = 1");
  await bc.p.goto(`${BASE}/pendampingan/${seed.visits.eka}`);
  await bc.p.getByRole("form", { name: "Intake pasien" }).waitFor();
  await bc.p.waitForTimeout(500);
  for (const g of ["Alergi", "Obat yang sedang dipakai", "Kehamilan / menyusui"]) { // rule 126 (P20): each asked question needs an answer
    const no = bc.p.getByRole("group", { name: g, exact: true }).getByRole("radio", { name: "Tidak", exact: true });
    if ((await no.count()) && (await no.getAttribute("aria-checked")) !== "true") await no.click();
  }
  await bc.p.getByRole("button", { name: "Kirim ke Dokter" }).click();
  await bc.p.getByText("Terkunci", { exact: false }).first().waitFor();
  const seen = await within(35, async () => /Siap diperiksa/.test(await row("Eka Baru")));
  check("Antrean Dokter: the intake sent in a second session shows within 35 s without a reload", seen !== null && (await doc.p.evaluate("window.__same")) === 1, { seen });
  flow.push(["seconds until the second session's change showed", seen]);
  // plain words, no badge at all: a badge in this column is a recorded allergy
  check("Antrean Dokter: an allergy question answered with 'Tidak ada' is not red and says so", (await list.locator("tbody tr").filter({ hasText: "Eka Baru" }).locator("[data-slot='status-badge']").filter({ hasText: /alergi/i }).count()) === 0
    && (await row("Eka Baru")).includes("Tidak ada alergi yang tercatat"));
  });

  await part("lembar", doc.p, async () => { // Rank 8, Lembar Pemeriksaan
  await doc.p.goto(`${BASE}/pemeriksaan/${seed.visits.ayu}`);
  await doc.p.getByRole("heading", { name: "Ayu Paket", level: 1 }).waitFor();
  const sheet = await main(doc.p);
  check("Lembar Pemeriksaan: 3 sessions left and the expiry in the header", /Paket Glow 5x: sisa 3 sesi .*berlaku s\.d\. \d/.test(sheet), sheet.slice(0, 600));
  check("Lembar Pemeriksaan: no package price in the answer", !priced(await doc.p.content()) && !/Rp\s?\d/.test(await doc.p.content()));
  await layouts(doc.p, `/pemeriksaan/${seed.visits.ayu}`, "lembar");
  });

  await part("teks-tetap", doc.p, async () => { // Rank 7: typed text survives a change of the list and a lost connection
  const open = `${BASE}/permintaan/${seed.requests.rina}`; // the open request beside the list
  await doc.p.goto(open);
  const row = (name: string) => doc.p.locator(`main:visible a[href="/permintaan/${name}"]`).filter({ visible: true });
  await row(seed.requests.sari).first().waitFor();
  await doc.p.getByRole("heading", { name: "Rina Tunggu", level: 1 }).waitFor();
  const card = doc.p.locator("main:visible").getByRole("form", { name: /^Putuskan / });
  await card.waitFor();
  await doc.p.waitForTimeout(500);
  await card.getByRole("button", { name: "Tolak" }).click();
  await card.getByLabel("Alasan penolakan").fill("Kulit pasien masih iritasi");
  await doc.p.evaluate("window.__same = 1; window.__field = document.activeElement");
  const focused = async () => (await doc.p.evaluate("window.__field?.tagName !== 'BODY' && document.activeElement === window.__field")) === true;
  await nur.p.goto(`${BASE}/permintaan/${seed.requests.sari}`);
  await nur.p.waitForTimeout(500);
  await nur.p.getByRole("button", { name: "Batalkan Permintaan" }).click();
  await nur.p.getByRole("button", { name: "Ya, Batalkan Permintaan" }).click();
  await nur.p.getByRole("button", { name: "Ya, Batalkan Permintaan" }).waitFor({ state: "detached" });
  const gone = await within(35, async () => (await row(seed.requests.sari).count()) === 0 && (await row(seed.requests.rina).count()) >= 1);
  check("Permintaan Klinis: the request cancelled in a second session leaves within 35 s; the typed reason and the focus stay",
    gone !== null && (await focused()) && (await card.getByLabel("Alasan penolakan").inputValue()) === "Kulit pasien masih iritasi" && (await doc.p.evaluate("window.__same")) === 1, { gone });
  quietNetwork = true;
  try {
    await doc.p.context().setOffline(true);
    await doc.p.waitForTimeout(33_000);
    await doc.p.context().setOffline(false);
    await doc.p.waitForTimeout(1_000);
  } finally {
    quietNetwork = false;
  }
  check("no network for a whole round: the page is not reloaded; the typed reason and the focus stay",
    (await focused()) && (await doc.p.evaluate("window.__same")) === 1 && (await card.getByLabel("Alasan penolakan").inputValue()) === "Kulit pasien masih iritasi" && doc.p.url() === open, { url: doc.p.url() });
  // The mark of an unattended round (auth/policy.ts PASSIVE_COOKIE) ends with the first input, so the click itself counts as use.
  const marked = async () => (await doc.p.evaluate("document.cookie.includes('clinic_poll=1')")) === true;
  await doc.p.evaluate("document.cookie = 'clinic_poll=1; path=/; samesite=strict'");
  const before = await marked();
  await doc.p.mouse.move(700, 450);
  await doc.p.mouse.down();
  const after = await marked();
  await doc.p.mouse.up();
  check("the first input after an unattended round clears its mark", before && !after, { before, after });

  });

  await part("ruang-saya", nur.p, async () => { // Rank 7: the nurse's next patient
  await nur.p.goto(`${BASE}/ringkasan/peran`); // the old address
  await nur.p.waitForURL(/\/ruang$/);
  await nur.p.getByRole("heading", { name: "Ruang Tindakan", level: 1 }).waitFor(); await loaded(nur.p);
  const next = await nur.p.getByRole("region", { name: "Pasien berikutnya" }).innerText();
  const home = await main(nur.p);
  const inRoom = await nur.p.getByRole("list", { name: "Pasien di Ruang belum ditentukan" }).locator(":scope > li").allInnerTexts();
  check("Ruang: the one who can start is first although four others came earlier; the others say what they wait for, by arrival",
    ["Hana Siap", "Bunga Ruang", "Gita Ruang", "Rina Tunggu", "Sari Tambah"].every((n, i) => inRoom[i]?.includes(n)) && /Siap dimulai/.test(inRoom[0]) && /Belum siap: persetujuan/.test(inRoom[1]), inRoom);
  check("Ruang: the next patient is that one alone, with the minutes; the booking is said apart as not arrived",
    next.includes("Hana Siap") && !/Bunga|Gita|Rina|Sari/.test(next) && /menunggu \d+ menit/.test(inRoom[0]) && !next.includes("Ani Janji") && /\d{2}\.\d{2} WIB[\s\S]*Ani Janji · .*Belum datang\./.test(await nur.p.getByRole("region", { name: "Janji berikutnya" }).innerText()), { next, home });
  await layouts(nur.p, "/ruang", "ruang-perawat");
  const seesPackage = async () => /Paket Glow|[Ss]isa \d+ sesi/.test(await nur.p.content());
  const onHome = await seesPackage();
  await nur.p.goto(`${BASE}/ruang/${seed.visits.hana}`);
  await nur.p.getByRole("heading", { name: "Hana Siap", level: 1 }).waitFor();
  await loaded(nur.p);
  // RULEBOOK 174 (ACCESS-05): nurse and therapist see the sessions left on the room page of an open visit, never a price
  const roomPage = await nur.p.content();
  check("nurse: the package of the next patient (5 sessions) is not on the list; the room page says what is left, without a price", !onHome && /Paket Glow 5x: sisa 5 sesi/.test(await main(nur.p)) && !priced(roomPage) && !/Rp\s?\d/.test(roomPage));

  });

  await part("persetujuan", nur.p, async () => { // Rank 9: from the room and back
  const room = `${BASE}/ruang/${seed.visits.bunga}`;
  await nur.p.goto(room);
  await nur.p.getByRole("link", { name: "Buka Persetujuan Tindakan" }).first().click();
  const plan = nur.p.getByRole("region", { name: "Program Kulit" });
  await plan.getByRole("form", { name: "Tanda tangan persetujuan" }).waitFor();
  const from = `/persetujuan-tindakan/${seed.visits.bunga}?dari=/ruang/${seed.visits.bunga}`;
  check("the room's link carries that room as the way back", nur.p.url() === `${BASE}${from}` && (await nur.p.locator("main:visible").getByRole("link", { name: "Ruang Tindakan" }).getAttribute("href")) === `/ruang/${seed.visits.bunga}`, nur.p.url());
  const consent = await main(nur.p);
  check("Persetujuan Tindakan: birth date, age and allergy above the text; the way back is the room", consent.includes(`Lahir 14 Maret 1992 (${age()} tahun)`) && /Alergi tercatat\s+Lidokain \(belum diverifikasi\)/.test(consent) && consent.includes("Ruang Tindakan"), consent.slice(0, 700));
  await layouts(nur.p, from, "persetujuan");
  await plan.getByRole("form", { name: "Tanda tangan persetujuan" }).waitFor();
  await draw(nur.p, plan);
  await plan.getByRole("button", { name: "Tanda Tangani" }).click();
  await nur.p.waitForURL(room);
  await nur.p.getByRole("heading", { name: "Bunga Ruang", level: 1 }).waitFor();
  check("signing from the room returns to that room, also while the second plan has no consent yet", nur.p.url() === room && (await nur.p.getByRole("link", { name: "Buka Persetujuan Tindakan" }).count()) === 1, nur.p.url());
  for (const bad of ["//evil.example", "https://evil.example/", "/\\evil.example"]) {
    await nur.p.goto(`${BASE}/persetujuan-tindakan/${seed.visits.gita}?dari=${encodeURIComponent(bad)}`);
    const back = nur.p.locator("main:visible").getByRole("link", { name: "Persetujuan Tindakan" });
    await back.waitFor();
    check(`a foreign return address (${bad}) falls back to the list`, (await back.getAttribute("href")) === "/persetujuan-tindakan" && (await nur.p.locator("main:visible a[href*='evil']").count()) === 0);
  }
  await draw(nur.p);
  await nur.p.getByRole("button", { name: "Tanda Tangani" }).click();
  await nur.p.getByText(/^Persetujuan tercatat/).waitFor();
  await nur.p.waitForTimeout(500);
  check("signing with a foreign return address stays in the application, on the same page", nur.p.url().startsWith(`${BASE}/persetujuan-tindakan/${seed.visits.gita}`), nur.p.url());

  });

  await part("belum-ditandatangani", doc.p, async () => { // Rank 10: sign yesterday's draft
  await doc.p.goto(`${BASE}/pemeriksaan`);
  await doc.p.getByRole("table", { name: "Belum Ditandatangani" }).getByRole("link", { name: /Citra Kemarin/ }).first().click();
  await doc.p.waitForURL(`${BASE}/pemeriksaan/${seed.visits.citra}`);
  await doc.p.getByRole("tab", { name: /^Tanda Tangan/ }).click(); // the sheet opens on its first part
  const sign = doc.p.getByRole("form", { name: "Tanda tangani pemeriksaan" });
  await sign.waitFor();
  await doc.p.waitForTimeout(31_000); // a code used at sign-in is not accepted twice: the next time step
  await sign.getByLabel("Kode autentikator").fill(totp(secretOfDoctor));
  await sign.getByRole("button", { name: "Tanda Tangani", exact: true }).click();
  await sign.getByRole("button", { name: "Ya, Tanda Tangani" }).click(); // the draft has no plan item: the sheet asks first
  await doc.p.getByText(/Ditandatangani · versi 1/).filter({ visible: true }).first().waitFor();
  await doc.p.goto(`${BASE}/pemeriksaan`);
  await doc.p.getByRole("table", { name: "Pasien hari ini" }).waitFor();
  check("after signing, the draft of yesterday has left Belum Ditandatangani", !(await main(doc.p)).includes("Citra Kemarin"));
  });
} catch (e) {
  report.error = String((e as Error).stack ?? e).slice(0, 1500);
  await shown.page?.screenshot({ path: `${OUT}/error.png`, fullPage: true }).catch(() => undefined);
} finally {
  await browser.close();
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 1));
}
}
