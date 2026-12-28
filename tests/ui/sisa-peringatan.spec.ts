// Browser evidence for Sisa Bahan, Pengembalian Bahan, Peringatan Stok and Nilai Stok (PLAN rank 25 and 26, migration 0199) at 390/820/1180/1440
// and 200 % text. The nurse sees the treated visits with something left, not the one still in treatment; is told that a part of a vial cannot go
// back unopened (the form keeps what was chosen and typed); returns the whole vial and discards the gel in one submit, the serum left for later and
// returned after it; the pharmacist receives both returns into
// the main store, can only discard the opened tube, and the list is empty; the request reads issued = used + returned + discarded. The pharmacist,
// manager and owner read the stock alerts, the owner the value per branch and in total; the front office opens none of it. No console error.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/sisa-peringatan.spec.ts out-dir
// Seed: tests/ui/seeds/sisa-peringatan.seed.ts — run: pnpm ui:run tests/ui/sisa-peringatan.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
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
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; people: Record<string, { email: string; staffId: string }>; requests: Record<string, string>; branches: Record<string, string> };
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
  waitFor(o?: object): Promise<void>; click(): Promise<void>; fill(v: string): Promise<void>; innerText(): Promise<string>; inputValue(): Promise<string>; textContent(): Promise<string | null>; count(): Promise<number>;
  check(): Promise<void>; getAttribute(n: string): Promise<string | null>; selectOption(v: string | object): Promise<unknown>; getByText(t: string | RegExp, o?: { exact?: boolean }): Locator;
  isChecked(): Promise<boolean>; evaluateAll<T>(f: (es: { value: string }[]) => T): Promise<T>; allInnerTexts(): Promise<string[]>;
};
type Page = {
  goto(u: string): Promise<unknown>; waitForURL(u: string | RegExp): Promise<void>; waitForTimeout(ms: number): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void>;
  getByLabel(t: string, o?: { exact?: boolean }): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string | RegExp): Locator; locator(s: string): Locator;
  evaluate<T>(f: () => T): Promise<T>; screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>; addStyleTag(o: { content: string }): Promise<unknown>; reload(): Promise<unknown>;
  on(e: "console", f: (m: { type(): string; text(): string }) => void): void;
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
      const shoot = (zoom === 1 && w !== 1180) || (zoom === 2 && w === 390);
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

  // Nurse: the list, one request, a refusal that keeps the form, a return, a discard.
  const nur = await open("nur", false, "203.0.113.181");
  await nur.p.goto(`${BASE}/ruang`);
  await nur.p.getByRole("navigation", { name: "Halaman terkait" }).getByRole("link", { name: "Sisa Bahan" }).click();
  await nur.p.getByRole("heading", { name: "Sisa Bahan", level: 1 }).waitFor(); await loaded(nur.p);
  const list = await main(nur.p);
  flow.push(["leftovers of treated visits listed; the visit still in treatment is not", /Ayu Lestari[\s\S]*Perlu dicatat[\s\S]*Serum Vitamin C · 4 ml/.test(list) && /Bunga Citra[\s\S]*Menunggu apoteker/.test(list) && !/Citra Dewi/.test(list)]);
  await layouts(nur.p, "/ruang/sisa", "sisa");
  await layouts(nur.p, `/ruang/sisa/${seed.requests.first}`, "sisa-detail");
  const pickIn = (group: string, option: string) => nur.p.getByRole("radiogroup", { name: group, exact: true }).getByRole("radio", { name: option, exact: true });
  await layouts(nur.p, `/ruang/sisa/${seed.requests.first}`, "sisa-campur", async () => {
    await pickIn("Semua bahan diapakan", "Kembalikan").click();
    await pickIn("Kondisi semua yang dikembalikan", "Belum dibuka").click();
    await pickIn("Gel Pendingin diapakan", "Buang").click();
    await nur.p.getByLabel("Alasan dibuang").fill("Sisa di mangkuk");
  });
  await nur.p.goto(`${BASE}/ruang/sisa/${seed.requests.running}`);
  flow.push(["a request still in treatment offers no leftover form", await nur.p.getByText("Bahan ini masih untuk tindakan.").first().waitFor().then(() => true) && (await nur.p.getByRole("form", { name: "Catat sisa bahan" }).count()) === 0]);
  await nur.p.goto(`${BASE}/ruang/sisa/${seed.requests.disposed}`);
  await nur.p.getByText("Tidak ada sisa di ruang yang perlu dicatat.").first().waitFor();
  flow.push(["the rest of a vial waiting for its disposal is not offered again, and the page says why", !/Dewi Anggraini/.test(list) && /60 U sudah tidak ada di ruang atau sedang menunggu persetujuan/.test(await main(nur.p))]);
  await measure(nur.p, "sisa-dibuang-1440", "sisa-dibuang-1440");
  await nur.p.goto(`${BASE}/ruang/sisa/${seed.requests.first}`);
  const form = nur.p.getByRole("form", { name: "Catat sisa bahan" });
  flow.push(["nothing is chosen at first, and no amount is asked", (await pickIn("Semua bahan diapakan", "Belum").isChecked()) && (await form.getByLabel(/^Jumlah /).count()) === 0]);
  // Two presses set every material, as before; then one is discarded and one is left for later.
  await pickIn("Semua bahan diapakan", "Kembalikan").click();
  await pickIn("Kondisi semua yang dikembalikan", "Belum dibuka").click();
  await pickIn("Serum Vitamin C diapakan", "Belum").click();
  await pickIn("Gel Pendingin diapakan", "Buang").click();
  await form.getByLabel("Alasan dibuang").fill("Sisa di mangkuk");
  await form.getByLabel("Jumlah Gel Pendingin", { exact: true }).fill("15");
  const batchOf = () => form.getByRole("combobox", { name: "Batch Gel Pendingin" });
  await batchOf().click();
  await nur.p.getByRole("option", { name: /^Batch GEL-B/ }).click();
  await batchOf().filter({ hasText: "Batch GEL-B" }).waitFor();
  const batchIds = () => form.locator('input[type="hidden"][name^="b:"]').evaluateAll((es: { value: string }[]) => es.map((e) => e.value));
  const picked = await batchIds();
  await form.getByLabel("Jumlah Toksin Botulinum 100 U", { exact: true }).fill("40");
  await form.getByRole("button", { name: "Catat Sisa" }).click();
  await nur.p.getByRole("button", { name: "Ya, Catat Sisa" }).click();
  await nur.p.getByText("Jumlah itu hanya sebagian isi vial").first().waitFor();
  flow.push(["a part of a vial is refused as unopened, the discard with it; the choices, amounts, batch and reason stay", [
    await pickIn("Toksin Botulinum 100 U diapakan", "Kembalikan").isChecked(), await pickIn("Kondisi Toksin Botulinum 100 U", "Belum dibuka").isChecked(),
    await pickIn("Gel Pendingin diapakan", "Buang").isChecked(), await pickIn("Serum Vitamin C diapakan", "Belum").isChecked(),
    (await form.getByLabel("Jumlah Toksin Botulinum 100 U", { exact: true }).inputValue()) === "40", (await form.getByLabel("Jumlah Gel Pendingin", { exact: true }).inputValue()) === "15",
    (await form.getByLabel("Alasan dibuang").inputValue()) === "Sisa di mangkuk", /Batch GEL-B/.test(await batchOf().innerText()),
    picked.length > 0 && picked.every((x: string) => x !== "") && String(await batchIds()) === String(picked), !/Yang sudah dicatat/.test(await main(nur.p)),
  ]]);
  report.batches = { picked, after: await batchIds() };
  await measure(nur.p, "sisa-ditolak-1440", "sisa-ditolak-1440");
  await form.getByLabel("Jumlah Toksin Botulinum 100 U", { exact: true }).fill("100");
  await batchOf().click();
  await nur.p.getByRole("option", { name: /kedaluwarsa terdekat dulu/ }).click();
  await form.getByLabel("Jumlah Gel Pendingin", { exact: true }).fill("25");
  await form.getByRole("button", { name: "Catat Sisa" }).click();
  await nur.p.getByText(/Buang Gel Pendingin · 25 ml\?.*Dikembalikan ke apoteker: Toksin Botulinum 100 U · 100 U \(belum dibuka\)\./).first().waitFor();
  await nur.p.screenshot({ path: `${OUT}/sisa-konfirmasi.png` });
  await nur.p.getByRole("button", { name: "Ya, Catat Sisa" }).click();
  await ok(nur.p, "Sisa bahan dicatat: sebagian dikirim ke apoteker, sebagian dibuang.");
  // The serum was left for later: it is still there, alone, so nothing is offered for "all".
  await pickIn("Serum Vitamin C diapakan", "Belum").waitFor();
  flow.push(["the material left for later stays, nothing chosen", (await pickIn("Serum Vitamin C diapakan", "Belum").isChecked()) && (await form.getByRole("radiogroup", { name: "Semua bahan diapakan" }).count()) === 0 && (await form.getByRole("radiogroup", { name: "Gel Pendingin diapakan" }).count()) === 0]);
  await pickIn("Serum Vitamin C diapakan", "Kembalikan").click();
  await pickIn("Kondisi Serum Vitamin C", "Belum dibuka").click();
  await form.getByRole("button", { name: "Kirim ke Apoteker" }).click();
  await ok(nur.p, "Sisa bahan dikirim ke apoteker.");
  await nur.p.getByText("Semua sisa sudah dicatat. Pengembalian menunggu apoteker.").first().waitFor();
  await measure(nur.p, "sisa-selesai-1440", "sisa-selesai-1440");

  // Pharmacist: the waiting list; the opened tube can only be discarded; the unopened return goes back to the main store.
  const ph = await open("ph", false, "203.0.113.182");
  await ph.p.goto(`${BASE}/apotek/pengembalian`);
  await ph.p.getByRole("heading", { name: "Pengembalian Bahan", level: 1 }).waitFor(); await loaded(ph.p);
  await layouts(ph.p, "/apotek/pengembalian", "pengembalian");
  const opened = ph.p.getByRole("form", { name: "Keputusan Gel Pendingin · 8 ml" });
  flow.push(["an opened tube offers Buang only, with the reason", (await opened.getByRole("button").count()) === 1 && /Sudah dibuka, jadi tidak kembali ke stok/.test(await main(ph.p))]);
  // One row per material and batch: each is decided on its own.
  for (const name of [/Keputusan Serum Vitamin C · 4 ml batch SRM-A/, /Keputusan Toksin Botulinum 100 U · 100 U batch TOX-A/]) {
    const back = ph.p.getByRole("form", { name });
    await back.getByRole("button", { name: /Terima ke stok/i }).click();
    await back.waitFor({ state: "detached" });
    await ok(ph.p, "Bahan diterima ke stok.");
  }
  await opened.getByRole("button", { name: /Buang/ }).click();
  await ph.p.getByRole("button", { name: "Ya, Buang" }).click();
  await ok(ph.p, "Bahan dicatat dibuang.");
  await ph.p.getByText("Tidak ada bahan yang menunggu.").first().waitFor();
  await measure(ph.p, "pengembalian-kosong-1440", "pengembalian-kosong-1440");
  await nur.p.goto(`${BASE}/ruang/sisa/${seed.requests.first}`);
  await nur.p.getByText("Semua bahan sudah tercatat. Tidak ada sisa.").first().waitFor();
  const sums = await main(nur.p);
  flow.push(["issued = used + returned + discarded on the request", /Serum Vitamin C\s+Dikeluarkan\s+10 ml\s+Dipakai\s+6 ml\s+Kembali ke stok\s+4 ml\s+Dibuang\s+0 ml/.test(sums) && /Gel Pendingin\s+Dikeluarkan\s+30 ml\s+Dipakai\s+5 ml\s+Kembali ke stok\s+0 ml\s+Dibuang\s+25 ml/.test(sums) && /Toksin Botulinum 100 U\s+Dikeluarkan\s+100 U\s+Dipakai\s+0 U\s+Kembali ke stok\s+100 U/.test(sums)]);
  await measure(nur.p, "sisa-seimbang-1440", "sisa-seimbang-1440");
  await nur.c.close();

  // Stock alerts: the bell opens the page; the branch role reads its branch.
  await ph.p.goto(`${BASE}/stok/peringatan`);
  await ph.p.getByRole("heading", { name: "Peringatan Stok", level: 1 }).waitFor();
  const own1 = await main(ph.p);
  flow.push(["pharmacist: the low item, the near batch and the lapsed vial of the own branch", /Di bawah minimum \(1\)[\s\S]*Masker Kolagen Wajah[\s\S]*minimum 20 pcs/.test(own1) && /kedaluwarsa \(1\)[\s\S]*SRM-A/.test(own1) && /batas pakai \(1\)[\s\S]*Toksin/.test(own1) && !/SRM-Z/.test(own1)]);
  flow.push(["pharmacist reads no stock value", !/Nilai Stok/.test(own1)]);
  await layouts(ph.p, "/stok/peringatan", "peringatan");
  await ph.p.goto(`${BASE}/stok/nilai`);
  await ph.p.getByText(/Anda tidak memiliki akses/).first().waitFor();
  await ph.c.close();

  // Owner: every branch, one branch, value and expiry in total.
  const own = await open("own", true, "203.0.113.183");
  await own.p.goto(`${BASE}/stok/peringatan`);
  await own.p.getByRole("heading", { name: "Peringatan Stok", level: 1 }).waitFor();
  const all = await main(own.p);
  flow.push(["owner: every branch's alerts, each with its branch", /SRM-A/.test(all) && /SRM-Z/.test(all) && /GEL-Z/.test(all) && /Cabang Bandung/.test(all)]);
  await layouts(own.p, "/stok/peringatan", "peringatan-owner");
  await own.p.locator("[data-slot=branch-select]").click();
  await own.p.getByRole("menuitem", { name: "Cabang Bandung", exact: true }).click();
  await own.p.getByRole("button", { name: "Cabang: Cabang Bandung" }).waitFor();
  flow.push(["owner: one branch only", !/SRM-A/.test(await main(own.p))]);
  await own.p.goto(`${BASE}/stok/nilai`);
  await own.p.getByRole("heading", { name: "Nilai Stok", level: 1 }).waitFor();
  const value = await main(own.p);
  flow.push(["owner: value per branch and in total, the unpriced item named", /Nilai stok semua cabang/.test(value) && /Cabang Bandung/.test(value) && /belum ada harga/.test(value)]);
  await layouts(own.p, "/stok/nilai", "nilai");
  await own.c.close();

  const mgr = await open("mgr", true, "203.0.113.184");
  await mgr.p.goto(`${BASE}/stok/nilai`);
  await mgr.p.getByRole("heading", { name: "Nilai Stok", level: 1 }).waitFor();
  flow.push(["manager: the own branch only", !/Cabang Bandung/.test(await main(mgr.p))]);
  await measure(mgr.p, "nilai-cabang-1440", "nilai-cabang-1440");
  await mgr.c.close();

  const fo = await open("fo", false, "203.0.113.185");
  for (const path of ["/ruang/sisa", "/apotek/pengembalian", "/stok/peringatan", "/stok/nilai"]) {
    await fo.p.goto(`${BASE}${path}`);
    await fo.p.getByText(/Anda tidak memiliki akses/).first().waitFor();
  }
  flow.push(["front office: no access to the four screens", true]);
  await fo.c.close();
} catch (e) {
  report.error = String(e).slice(0, 2500);
  if (current) await (current as Page).screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => undefined);
} finally {
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  await browser.close();
}
}
