// The photo of a staff member and of a product (0636) at 1440 and 820. The cashier opens the sheet on Saya with the keyboard, is told why a PDF, damaged files and an empty form
// are refused, and saves a photo: it stands in the header, the initials box keeps its size. The owner sees it in Staf and on the person's page, sets a product's photo in the
// catalogue and sees it in the list, in stock and at the cashier; taken away again, the initials and the neutral box come back.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/foto-staf-produk.spec.ts out-dir
// Seed: tests/ui/seeds/kasir.seed.ts — run: pnpm ui:run tests/ui/foto-staf-produk.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pngOf } from "../support/whole-png.ts";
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
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; people: Record<string, { email: string; staffId: string }>; branches: Record<string, string>; visit: string };
mkdirSync(OUT, { recursive: true });
const report: { layout: Record<string, unknown>; flow: [string, unknown][]; console: string[]; error?: string } = { layout: {}, flow: [], console: [] };
const check = (name: string, ok: unknown, detail?: unknown) => report.flow.push([name, ok ? true : { ok: false, detail }]);
function totp(secret: string): string {
  const a = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret.toUpperCase()].map((c) => a.indexOf(c).toString(2).padStart(5, "0")).join("");
  const ctr = Buffer.alloc(8);
  ctr.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const m = createHmac("sha1", Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)))).update(ctr).digest();
  const o = m[m.length - 1] & 15;
  return String((((m[o] & 0x7f) << 24) | (m[o + 1] << 16) | (m[o + 2] << 8) | m[o + 3]) % 1e6).padStart(6, "0");
}
type File = { name: string; mimeType: string; buffer: Buffer };
type Locator = {
  first(): Locator; filter(o: object): Locator; locator(s: string): Locator; getByRole(r: string, o?: object): Locator; getByLabel(t: string | RegExp, o?: object): Locator; getByText(t: string | RegExp): Locator;
  waitFor(o?: object): Promise<void>; click(): Promise<void>; fill(v: string): Promise<void>; focus(): Promise<void>; innerText(): Promise<string>; textContent(): Promise<string | null>; count(): Promise<number>;
  getAttribute(n: string): Promise<string | null>; setInputFiles(f: File): Promise<void>; evaluate<T>(f: (e: Element) => T): Promise<T>; boundingBox(): Promise<{ width: number; height: number } | null>;
};
type Page = {
  goto(u: string): Promise<unknown>; waitForURL(u: string | RegExp): Promise<void>; waitForTimeout(ms: number): Promise<void>; setViewportSize(s: object): Promise<void>; url(): string;
  getByLabel(t: string | RegExp, o?: object): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string | RegExp): Locator; locator(s: string): Locator; keyboard: { press(k: string): Promise<void> };
  evaluate<T>(f: () => T): Promise<T>; screenshot(o: object): Promise<unknown>; on(e: "console", f: (m: { type(): string; text(): string }) => void): void;
};
const picture = (c: [number, number, number]): File => ({ name: "foto.png", mimeType: "image/png", buffer: pngOf(900, 1200, c) });
const browser = await chromium.launch();
let current: Page | null = null;

async function open(who: string, ip: string, width: number): Promise<Page> {
  const page = (await (await browser.newContext({ viewport: { width, height: 900 }, extraHTTPHeaders: { "x-real-ip": ip } })).newPage()) as Page;
  current = page;
  page.on("console", (m) => m.type() === "error" && !/caret-color|status of 404/.test(m.text()) && report.console.push(m.text().slice(0, 200)));
  await page.goto(`${BASE}/masuk`);
  await page.getByLabel("Email").fill(seed.people[who].email);
  await page.getByLabel("Kata sandi").fill(seed.password);
  await page.getByRole("button", { name: "Masuk" }).click();
  await page.waitForURL(new RegExp(`^${BASE}/(?!masuk)[^?#]`));
  if (who !== "own") return page;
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
  return page;
}
async function go(page: Page, path: string) {
  await page.goto(`${BASE}${path}`);
  await page.getByRole("heading", { level: 1 }).first().waitFor();
  await loaded(page);
  await hydrated(page, "main button, main a[href]");
}
/** How many photos inside `scope` are drawn (loaded, not only named). */
const drawn = async (page: Page, scope = "body") => {
  for (let i = 0; i < 25; i++) {
    const n = await page.locator(scope).first().evaluate((e) => [...e.querySelectorAll<HTMLImageElement>('img[src^="/saya/foto/"]')].filter((x) => x.checkVisibility() && x.complete && x.naturalWidth > 0).length);
    if (n > 0) return n;
    await page.waitForTimeout(200);
  }
  return 0;
};
async function shot(page: Page, name: string) {
  report.layout[name] = await page.evaluate(() => ({ overflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth) }));
  Object.assign(report.layout[name] as object, await targets(page));
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: false });
}
const sheet = (page: Page) => page.locator('[data-slot="drawer-content"]');
async function save(page: Page, file: File) {
  await sheet(page).locator('input[type="file"]').setInputFiles(file);
  await sheet(page).getByRole("img", { name: /^Pratinjau foto/ }).waitFor();
  await sheet(page).getByRole("button", { name: "Simpan Foto" }).click();
  await page.getByRole("status").filter({ hasText: "Foto disimpan." }).first().waitFor();
}

try {
  // The cashier, own photo, by keyboard.
  const fo = await open("fo", "203.0.113.61", 1440);
  await go(fo, "/saya");
  const face = '[aria-label="Akun aktif"] [data-slot="avatar"]';
  const before = await fo.locator(face).boundingBox();
  check("without a photo the initials stand", /RK/.test(await fo.locator(face).innerText()) && (await fo.locator('img[src^="/saya/foto/"]').count()) === 0);
  await shot(fo, "saya-kosong-1440");
  await fo.getByRole("button", { name: "Tambah foto Rina Kasir" }).focus();
  await fo.keyboard.press("Enter");
  await sheet(fo).getByRole("button", { name: "Simpan Foto" }).waitFor();
  await fo.waitForTimeout(500);
  let reached = false;
  for (let i = 0; i < 6 && !reached; i++) {
    reached = await fo.evaluate(() => document.activeElement instanceof HTMLInputElement && document.activeElement.type === "file");
    if (!reached) await fo.keyboard.press("Tab");
  }
  check("the file field is reached with Tab", reached);
  await shot(fo, "saya-lembar-1440");
  const input = sheet(fo).locator('input[type="file"]');
  const alert = async () => { await sheet(fo).getByRole("alert").first().waitFor(); return sheet(fo).getByRole("alert").first().innerText(); };
  await sheet(fo).getByRole("button", { name: "Simpan Foto" }).click();
  check("without a file: asks for one", /Pilih foto terlebih dahulu/.test(await alert()));
  await input.setInputFiles({ name: "surat.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
  await sheet(fo).getByText("Berkas ini bukan foto JPEG, PNG, atau WebP. Pilih foto lain.").waitFor();
  check("the refusal belongs to the field", (await input.getAttribute("aria-invalid")) === "true" && !!(await input.getAttribute("aria-describedby")));
  await shot(fo, "saya-ditolak-1440");
  await input.setInputFiles({ name: "rusak.png", mimeType: "image/png", buffer: pngOf(300, 300).subarray(0, 60) });
  await sheet(fo).getByText("Foto ini rusak atau tidak bisa dibaca. Pilih foto lain.").waitFor();
  check("a damaged file is refused with its reason", true);
  // As a phone writes it: a JPEG, behind its end a second picture (MPF) and a short film (motion photo).
  const jpeg = Buffer.from(await fo.evaluate(async () => {
    const c = Object.assign(document.createElement("canvas"), { width: 900, height: 1200 });
    const g = c.getContext("2d")!;
    g.fillStyle = "rgb(190,120,90)";
    g.fillRect(0, 0, 900, 1200);
    return c.toDataURL("image/jpeg").split(",")[1];
  }), "base64");
  await input.setInputFiles({ name: "separuh.jpg", mimeType: "image/jpeg", buffer: jpeg.subarray(0, jpeg.length - 400) });
  await sheet(fo).getByText("Foto ini rusak atau tidak bisa dibaca. Pilih foto lain.").waitFor();
  check("a JPEG that stops half way is refused", true);
  await save(fo, { name: "ponsel.jpg", mimeType: "image/jpeg", buffer: Buffer.concat([jpeg, jpeg, Buffer.from("MotionPhoto_Data\0\0\0\x18ftypmp42")]) });
  check("saved: the photo stands on Saya and in the header without a reload", (await drawn(fo, '[aria-label="Akun aktif"]')) === 1 && (await drawn(fo)) >= 2, await drawn(fo));
  const after = await fo.locator(face).boundingBox();
  check("the box keeps its size", before && after && before.width === after.width && before.height === after.height, { before, after });
  await shot(fo, "saya-foto-1440");
  await fo.setViewportSize({ width: 820, height: 900 });
  await go(fo, "/saya");
  await shot(fo, "saya-foto-820");
  check("the file goes out as a picture of now, only for this browser", await fo.evaluate(async () => {
    const r = await fetch(document.querySelector<HTMLImageElement>('img[src^="/saya/foto/"]')!.src);
    return r.status === 200 && r.headers.get("x-content-type-options") === "nosniff" && /private/.test(r.headers.get("cache-control") ?? "") && (await fetch(`/saya/foto/${"0".repeat(64)}.png`)).status === 404;
  }));

  // The owner: the staff list, the person's page, the product.
  const own = await open("own", "203.0.113.62", 820);
  for (const w of [820, 1440]) {
    await own.setViewportSize({ width: w, height: 900 });
    await go(own, "/staf");
    check(`staff list ${w}: the photo, and initials for the others`, (await drawn(own, "main:visible")) === 1 && /Doni Kasir/.test(await own.locator("main:visible").first().innerText()), await drawn(own, "main:visible"));
    await shot(own, `staf-${w}`);
    await go(own, `/staf/${seed.people.fo.staffId}`);
    check(`staff page ${w}: the photo and Ubah Foto`, (await drawn(own, "main")) >= 1 && (await own.getByRole("button", { name: "Ubah foto Rina Kasir" }).count()) === 1);
    await shot(own, `staf-rina-${w}`);
  }
  await go(own, "/katalog");
  const href = (await own.getByRole("link", { name: /^Serum Vitamin C/ }).first().getAttribute("href"))!;
  check("catalogue without a photo: neutral boxes", (await own.locator('main:visible [data-slot="product-picture"]').count()) >= 3 && (await own.locator('main:visible img[src^="/saya/foto/"]').count()) === 0);
  await shot(own, "katalog-kosong-1440");
  await own.setViewportSize({ width: 820, height: 900 });
  await go(own, href);
  await own.getByRole("button", { name: "Tambah foto Serum Vitamin C" }).click();
  await sheet(own).getByRole("button", { name: "Simpan Foto" }).waitFor();
  await own.waitForTimeout(500);
  await sheet(own).locator('input[type="file"]').setInputFiles(picture([90, 130, 200]));
  await sheet(own).getByRole("img", { name: /^Pratinjau foto/ }).waitFor();
  await shot(own, "katalog-lembar-820");
  await save(own, picture([90, 130, 200]));
  check("product page: its photo at the head", (await drawn(own, "main")) >= 1);
  for (const w of [820, 1440]) {
    await own.setViewportSize({ width: w, height: 900 });
    for (const [path, name] of [[href, "katalog-serum"], ["/katalog", "katalog"], [`/stok/item?cabang=${seed.branches.b1}`, "stok-item"]] as const) {
      await go(own, path);
      check(`${name} ${w}: one photo drawn`, (await drawn(own, "main")) >= 1);
      await shot(own, `${name}-${w}`);
    }
  }
  current = fo;
  for (const w of [820, 1440]) {
    await fo.setViewportSize({ width: w, height: 900 });
    await go(fo, "/kasir/jual-cepat");
    check(`cashier ${w}: the photo on the tile, the neutral box on the other`, (await drawn(fo, 'main:visible ul[aria-label="Produk"]')) === 1 && (await fo.locator('main:visible ul[aria-label="Produk"] [data-slot="product-picture"]').count()) >= 2);
    await shot(fo, `jual-cepat-${w}`);
  }

  // The bill of a visit: Tambah Produk finds the product with its photo.
  await go(fo, `/kasir/kunjungan/${seed.visit}`);
  await fo.getByRole("searchbox", { name: "Tambah produk" }).fill("Serum");
  await fo.keyboard.press("Enter");
  await fo.locator('ul[aria-label="Produk yang cocok"]').waitFor();
  check("Tambah Produk: the photo beside the hit", (await drawn(fo, 'ul[aria-label="Produk yang cocok"]')) === 1);
  await shot(fo, "tambah-produk-1440");
  // Pages that only name staff or products: the pictures stand there too.
  await go(own, `/stok/item?cabang=${seed.branches.b1}`);
  const stock = (await own.getByRole("link", { name: /^Serum Vitamin C/ }).first().getAttribute("href"))!;
  await go(own, stock);
  check("stock item page: the photo at its head", (await drawn(own, '[data-slot="page-header"]')) === 1);
  await shot(own, "stok-serum-1440");
  for (const [path, name] of [[`/jadwal-staf?cabang=${seed.branches.b1}`, "jadwal-staf"], ["/pengguna-akses", "pengguna-akses"], ["/audit", "audit"]] as const) {
    await go(own, path);
    report.flow.push([`${name}: photos drawn`, String(await own.locator('main:visible img[src^="/saya/foto/"]').count())]);
    await shot(own, `${name}-1440`);
  }
  report.flow.push(["cache-control of a photo", await fo.evaluate(async () => (await fetch(document.querySelector<HTMLImageElement>('img[src^="/saya/foto/"]')!.src)).headers.get("cache-control"))]);

  // Taken away: initials and the neutral box again.
  current = own;
  await go(own, `/staf/${seed.people.fo.staffId}`);
  await own.getByRole("button", { name: "Ubah foto Rina Kasir" }).click();
  await sheet(own).getByRole("button", { name: "Hapus Foto" }).waitFor();
  await own.waitForTimeout(500);
  await shot(own, "staf-ubah-1440");
  await sheet(own).getByRole("button", { name: "Hapus Foto" }).click();
  await own.waitForTimeout(400);
  await shot(own, "staf-hapus-1440");
  await own.getByRole("button", { name: /^Ya, Hapus Foto/ }).first().click();
  await own.getByRole("status").filter({ hasText: "Foto dihapus." }).first().waitFor();
  check("removed: initials again", (await own.locator('main:visible img[src^="/saya/foto/"]').count()) === 0 && /RK/.test(await own.locator('[data-slot="page-header"] [data-slot="avatar"]').first().innerText()));
} catch (e) {
  report.error = String(e).slice(0, 2500);
  if (current) await (current as Page).screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => undefined);
} finally {
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  await browser.close();
}
}
