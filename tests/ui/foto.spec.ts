// HYG-AUDIT-43 browser evidence (Foto & Bandingkan, PR-32, CLIN-015, 19:86–88, DEC-153) at 390/820/1180/1440 and 200 % text.
// The BC on Pendampingan uploads a real JPEG the spec builds (a canvas image with an EXIF APP1: Orientation = 6 and a GPS IFD): the stored
// bytes are WebP or JPEG, carry no "Exif" marker and are portrait (the rotation applied in the browser); after the upload the next angle is
// preselected; a second Depan photo makes a compare pair. Grid images are lazy with width/height. A patient without the clinical_photo
// consent gets the refusal and no file input. The doctor's sheet shows Bandingkan with plain warnings (no score) and eager full images;
// the patient profile's Foto & Dokumen tab lists them. No horizontal overflow at any width or at 200 % text. No console error.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/foto.spec.ts out-dir
// (seed: tests/ui/seeds/foto.seed.ts).
// Seed: tests/ui/seeds/foto.seed.ts — run: pnpm ui:run tests/ui/foto.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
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
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as {
  password: string; people: Record<string, { email: string; staffId: string }>; patients: { consent: string; none: string }; visits: { consent: string; none: string };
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
  first(): Locator; locator(s: string): Locator; getByRole(r: string, o?: object): Locator; getByLabel(t: string | RegExp, o?: { exact?: boolean }): Locator;
  getByText(t: string | RegExp, o?: { exact?: boolean }): Locator; getAttribute(n: string): Promise<string | null>; waitFor(o?: object): Promise<void>;
  click(): Promise<void>; count(): Promise<number>; innerText(): Promise<string>; textContent(): Promise<string | null>; fill(v: string): Promise<void>;
  setInputFiles(f: { name: string; mimeType: string; buffer: Buffer }): Promise<void>; evaluateAll<T>(f: (e: Element[]) => T): Promise<T>;
};
type Route = { request(): { method(): string; headers(): Record<string, string>; postDataBuffer(): Buffer | null }; continue(o?: object): Promise<void> };
type Page = {
  goto(u: string): Promise<unknown>; waitForURL(u: string | RegExp): Promise<void>; waitForTimeout(ms: number): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void>;
  getByLabel(t: string, o?: { exact?: boolean }): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string | RegExp, o?: { exact?: boolean }): Locator; locator(s: string): Locator;
  evaluate<T, A = unknown>(f: (a: A) => T, a?: A): Promise<T>; screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>; addStyleTag(o: { content: string }): Promise<unknown>;
  on(e: "console", f: (m: { type(): string; text(): string }) => void): void;
  on(e: "response", f: (r: { url(): string }) => void): void;
  route(u: string, h: (r: Route) => Promise<void>): Promise<void>; unroute(u: string): Promise<void>;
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
      // Photos keep their stored size (no layout shift): every grid image carries width and height attributes.
      imgsWithoutSize: [...document.querySelectorAll("main img[src^='/pasien/foto/']")].filter((i) => !i.getAttribute("width") || !i.getAttribute("height")).length,
      wide: [...document.querySelectorAll("main *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 3).map((e) => `${e.tagName}.${(e.className || "").toString().slice(0, 40)}@${Math.round(e.getBoundingClientRect().right)}/${innerWidth}`),
    };
  });
  // Targets are judged on the photo panel this spec owns; the host page's controls are covered by the host pages' specs
  // (shared rule: tests/ui/support/layout.ts).
  Object.assign((report.layout as Record<string, object>)[key], await targets(page, "main [data-slot=foto-panel]"));
  if (shot) await page.screenshot({ path: `${OUT}/${shot}.png`, fullPage: true });
}
// RATE-4 (ACCESS-29): 60 photos a minute for one person. A page asks for at most 14 (12 thumbnails and the pair), so nobody at work meets it;
// this walk opens the same photos some 25 times in a row, so it waits until the oldest loads are a minute old.
const loads: number[] = [];
const onPhoto = (r: { url(): string }) => { if (new URL(r.url()).pathname.startsWith("/pasien/foto/")) loads.push(Date.now()); };
async function underTheLimit(page: Page) {
  for (;;) {
    const recent = loads.filter((t) => t > Date.now() - 61_000);
    if (recent.length <= 46) return;
    await page.waitForTimeout(recent[0] + 61_000 - Date.now());
  }
}
async function layouts(page: Page, path: string, name: string) {
  for (const w of [390, 820, 1180, 1440]) {
    for (const zoom of [1, 2]) {
      await page.setViewportSize({ width: w, height: 900 });
      await underTheLimit(page);
      await page.goto(`${BASE}${path}`);
      await page.getByRole("heading", { level: 1 }).waitFor();
      // The panel streams under its own Suspense (and the profile's fallback also has an h1): measure once it is in.
      await page.locator("main:visible [data-slot=foto-panel]").first().waitFor();
      if (zoom === 2) await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
      await page.waitForTimeout(200);
      const shoot = (zoom === 1 && (w === 390 || w === 1440)) || (zoom === 2 && w === 390);
      await measure(page, `${name}-${w}${zoom === 2 ? "@200%" : ""}`, shoot ? `${name}-${w}${zoom === 2 ? "-200" : ""}` : undefined);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await underTheLimit(page);
  await page.goto(`${BASE}${path}`); // drop the injected 200 % style before the next step
  await page.getByRole("heading", { level: 1 }).waitFor(); await loaded(page);
}
const onConsole = (m: { type(): string; text(): string }) =>
  m.type() === "error" && !m.text().includes("caret-color") && (report.console as string[]).push(m.text().slice(0, 200));

// An EXIF APP1 (big-endian TIFF): IFD0 with Orientation = 6 (rotate 90° clockwise to display) and a GPS IFD pointer; the GPS IFD holds
// GPSVersionID 2.2.0.0 and GPSLatitudeRef "S". Inserted after the JFIF APP0 of a canvas JPEG.
function exifApp1(): Buffer {
  const tiff = Buffer.alloc(8 + 30 + 30);
  tiff.write("MM", 0, "latin1"); tiff.writeUInt16BE(42, 2); tiff.writeUInt32BE(8, 4);
  let o = 8;
  tiff.writeUInt16BE(2, o); o += 2;
  tiff.writeUInt16BE(0x0112, o); tiff.writeUInt16BE(3, o + 2); tiff.writeUInt32BE(1, o + 4); tiff.writeUInt16BE(6, o + 8); o += 12;
  tiff.writeUInt16BE(0x8825, o); tiff.writeUInt16BE(4, o + 2); tiff.writeUInt32BE(1, o + 4); tiff.writeUInt32BE(38, o + 8); o += 12;
  tiff.writeUInt32BE(0, o); o += 4;
  tiff.writeUInt16BE(2, o); o += 2; // GPS IFD at 38
  tiff.writeUInt16BE(0x0000, o); tiff.writeUInt16BE(1, o + 2); tiff.writeUInt32BE(4, o + 4); tiff.set([2, 2, 0, 0], o + 8); o += 12;
  tiff.writeUInt16BE(0x0001, o); tiff.writeUInt16BE(2, o + 2); tiff.writeUInt32BE(2, o + 4); tiff.write("S\0", o + 8, "latin1"); o += 12;
  tiff.writeUInt32BE(0, o);
  const body = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
}
// A landscape 640 x 320 canvas JPEG (a colour per call, so two uploads differ) with the EXIF above: displayed portrait (320 x 640).
async function exifJpeg(page: Page, hue: number): Promise<Buffer> {
  const b64 = await page.evaluate(async (h: number) => {
    const c = document.createElement("canvas");
    c.width = 640; c.height = 320;
    const g = c.getContext("2d")!;
    g.fillStyle = `hsl(${h} 60% 70%)`; g.fillRect(0, 0, 640, 320);
    g.fillStyle = "#333"; g.fillRect(0, 0, 160, 320); // a dark band on the left: after rotation it is on top
    const blob: Blob = await new Promise((ok) => c.toBlob((x) => ok(x!), "image/jpeg", 0.9));
    const u8 = new Uint8Array(await blob.arrayBuffer());
    let s = "";
    for (const x of u8) s += String.fromCharCode(x);
    return btoa(s);
  }, hue);
  const jpeg = Buffer.from(b64, "base64");
  const at = jpeg[2] === 0xff && jpeg[3] === 0xe0 ? 4 + jpeg.readUInt16BE(4) : 2;
  return Buffer.concat([jpeg.subarray(0, at), exifApp1(), jpeg.subarray(at)]);
}

const browser = await chromium.launch();
let current: Page | null = null;
try {
  const ctxOf = (ip: string) => browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": ip } });
  const main = (p: Page) => p.locator("main:visible").innerText();

  // ── BC: Ambil Foto on Pendampingan ──
  const bCtx = await ctxOf("203.0.113.191");
  const b = await bCtx.newPage();
  current = b;
  b.on("console", onConsole);
  b.on("response", onPhoto);
  await signIn(b, seed.people.bc.email, false);
  await b.goto(`${BASE}/pendampingan/${seed.visits.consent}`);
  await b.getByRole("heading", { name: "Sinta Foto", level: 1 }).waitFor();
  const form = b.getByRole("form", { name: "Ambil foto klinis" });
  await form.waitFor();
  // 0271: BC take face photos only (until the facility head opens body photos), and are told so instead of being asked.
  flow.push(["bc: face photos only, no area choice", (await form.innerText()).includes("foto wajah saja") && (await form.getByRole("radio", { name: "Area pribadi" }).count()) === 0]);
  flow.push(["bc: empty state before any photo", (await main(b)).includes("Belum ada foto klinis")]);
  const input = form.locator("input[type=file]");
  flow.push(["bc: camera input accepts JPEG/PNG and asks for the back camera",
    (await input.getAttribute("accept")) === "image/jpeg,image/png" && (await input.getAttribute("capture")) === "environment"]);
  const shown = () => b.locator("main:visible img[src^='/pasien/foto/']").count();
  const upload = async (hue: number) => {
    const before = await shown();
    await input.setInputFiles({ name: "IMG_0001.jpg", mimeType: "image/jpeg", buffer: Buffer.concat([await exifJpeg(b, hue), Buffer.from("MotionPhoto_Data\0\0\0\x18ftypmp42")]) }); // a phone leaves a short film behind the end
    await form.getByRole("img", { name: /^Pratinjau foto/ }).waitFor();
    await form.getByRole("button", { name: "Simpan Foto" }).click();
    await b.getByText("Foto tersimpan.").waitFor();
    // The notice of the previous upload may still be on screen: wait for the grid to show one more photo.
    for (let i = 0; i < 100 && (await shown()) <= before; i++) await b.waitForTimeout(100);
  };
  // A half photo: refused in the browser when the file itself stops half way, by the server when it was lost on the way. Then the photo is still in the form.
  const whole = await exifJpeg(b, 20);
  await input.setInputFiles({ name: "IMG_0000.jpg", mimeType: "image/jpeg", buffer: whole.subarray(0, whole.length - 400) });
  await form.getByText("Foto ini tidak utuh atau tidak bisa dibaca. Ambil ulang fotonya.").waitFor();
  flow.push(["bc: a file that stops half way is refused before it is sent", (await form.getByRole("img", { name: /^Pratinjau foto/ }).count()) === 0]);
  await b.screenshot({ path: `${OUT}/bc-foto-tidak-utuh-1440.png`, fullPage: true });
  await b.route("**/pendampingan/**", async (route: Route) => {
    const q = route.request();
    const body = q.postDataBuffer();
    const at = body?.indexOf('name="full"') ?? -1;
    const alt = body && at < 0 ? body.indexOf('_full"') : at;
    if (q.method() !== "POST" || !body || alt < 0) return route.continue();
    const mark = body.subarray(0, body.indexOf("\r\n"));
    const end = body.indexOf(Buffer.concat([Buffer.from("\r\n"), mark]), alt);
    await route.continue({ postData: Buffer.concat([body.subarray(0, end - 200), body.subarray(end)]) });
  });
  await input.setInputFiles({ name: "IMG_0000.jpg", mimeType: "image/jpeg", buffer: whole });
  await form.getByRole("img", { name: /^Pratinjau foto/ }).waitFor();
  await form.getByRole("button", { name: "Simpan Foto" }).click();
  await form.getByText(/^Foto tidak terkirim utuh, jadi belum disimpan\. Tekan Simpan Foto sekali lagi\./).waitFor();
  flow.push(["bc: lost on the way: nothing stored, the photo is still in the form", (await shown()) === 0 && (await form.getByRole("img", { name: /^Pratinjau foto/ }).count()) === 1]);
  await b.screenshot({ path: `${OUT}/bc-foto-terpotong-1440.png`, fullPage: true });
  await b.unroute("**/pendampingan/**");
  await form.getByRole("button", { name: "Simpan Foto" }).click();
  await b.getByText("Foto tersimpan.").waitFor();
  for (let i = 0; i < 100 && (await shown()) < 1; i++) await b.waitForTimeout(100);
  flow.push(["bc: the next press sends the same photo again and it is stored once", (await shown()) === 1]);
  const on = async () => (await form.locator("[data-state=on]").first().textContent())?.trim();
  flow.push(["bc: after the upload the next angle (Serong 45°) is preselected", (await on()) === "Serong 45°"]);
  // The stored bytes, through the route in this session: WebP or JPEG, no EXIF, portrait (rotation applied before encoding).
  await b.locator("main:visible a[href^='/pasien/foto/']").first().waitFor();
  const href = (await b.locator("main:visible a[href^='/pasien/foto/']").first().getAttribute("href"))!;
  const stored = await b.evaluate(async (u: string) => {
    const r = await fetch(u);
    const buf = new Uint8Array(await r.arrayBuffer());
    let head = "";
    for (const x of buf.subarray(0, 12)) head += String.fromCharCode(x);
    let all = "";
    for (const x of buf) all += String.fromCharCode(x);
    const bmp = await createImageBitmap(new Blob([buf]));
    return { status: r.status, type: r.headers.get("content-type"), cache: r.headers.get("cache-control"), webp: head.startsWith("RIFF") && head.slice(8) === "WEBP",
      jpeg: buf[0] === 0xff && buf[1] === 0xd8, exif: all.includes("Exif"), width: bmp.width, height: bmp.height };
  }, href);
  report.stored = stored;
  flow.push(["stored: WebP or JPEG bytes with the matching type, private no-store", stored.status === 200 && (stored.webp ? stored.type === "image/webp" : stored.jpeg && stored.type === "image/jpeg") && stored.cache === "private, no-store"]);
  flow.push(["stored: no Exif marker (GPS and device data stripped)", !stored.exif]);
  flow.push(["stored: portrait 320 x 640 (EXIF Orientation 6 applied in the browser)", stored.width === 320 && stored.height === 640]);
  // A second Depan photo for the compare pair.
  await form.getByRole("radio", { name: "Depan" }).click().catch(async () => form.getByText("Depan", { exact: true }).click());
  await upload(200);
  const grid = await b.evaluate(() => [...document.querySelectorAll("main img[src^='/pasien/foto/']")].map((i) => ({
    lazy: i.getAttribute("loading") === "lazy", w: i.getAttribute("width"), h: i.getAttribute("height"), thumb: (i.getAttribute("src") ?? "").includes("ukuran=kecil"), alt: i.getAttribute("alt") ?? "",
  })));
  report.grid = grid;
  flow.push(["grid: two lazy thumbnails with stored width/height and an alt naming angle and date", grid.length === 2 && grid.every((g: { lazy: boolean; w: string | null; h: string | null; thumb: boolean; alt: string }) => g.lazy && g.w === "240" && g.h === "480" && g.thumb && /^Foto Depan \d/.test(g.alt))]);
  flow.push(["grid: no token in the page", !/token|[A-Za-z0-9_-]{43}/.test(await b.evaluate(() => [...document.querySelectorAll("main img")].map((i) => i.getAttribute("src")).join(" ")))]);
  flow.push(["bc: no Bandingkan on Pendampingan (view and upload only)", (await b.getByRole("heading", { name: "Bandingkan", exact: true }).count()) === 0]);
  await layouts(b, `/pendampingan/${seed.visits.consent}`, "pendampingan-foto");
  // No consent: the refusal and no file input.
  await b.goto(`${BASE}/pendampingan/${seed.visits.none}`);
  await b.getByRole("heading", { name: "Dewi Tanpa Izin", level: 1 }).waitFor();
  // The heading renders before the streamed Foto panel (HYG-AUDIT-82): wait for the panel's refusal text.
  await b.getByText("Pasien belum memberi persetujuan foto klinis").filter({ visible: true }).waitFor();
  flow.push(["bc: without the clinical_photo consent, the refusal and no camera input",
    (await main(b)).includes("Pasien belum memberi persetujuan foto klinis") && (await b.locator("main:visible input[type=file]").count()) === 0]);
  await b.screenshot({ path: `${OUT}/tanpa-persetujuan-1440.png`, fullPage: true });
  await bCtx.close();

  // ── Doctor: the sheet's Foto & Bandingkan ──
  const dCtx = await ctxOf("203.0.113.192");
  const d = await dCtx.newPage();
  current = d;
  d.on("console", onConsole);
  loads.length = 0; // another person
  d.on("response", onPhoto);
  await signIn(d, seed.people.doc.email, true);
  await d.goto(`${BASE}/pemeriksaan/${seed.visits.consent}?bagian=peta-foto`); // the photos are a part of the sheet of their own
  await d.getByRole("heading", { name: "Sinta Foto", level: 1 }).waitFor();
  await d.getByRole("heading", { name: "Bandingkan", exact: true }).waitFor();
  const cmp = await d.locator("main:visible section:has(> h3:text-is('Bandingkan'))").innerText();
  flow.push(["doctor: Bandingkan opens on the Depan pair with plain warnings, never a score", cmp.includes("Jarak waktu terlalu dekat") && cmp.includes("Sebelum") && cmp.includes("Sesudah") && !/skor|%/i.test(cmp)]);
  const pair = await d.evaluate(() => [...document.querySelectorAll("main figure img")].map((i) => ({ eager: i.getAttribute("loading") === "eager", full: !(i.getAttribute("src") ?? "").includes("ukuran=kecil") })));
  flow.push(["doctor: the compare pair is two eager full images", pair.length === 2 && pair.every((p: { eager: boolean; full: boolean }) => p.eager && p.full)]);
  flow.push(["doctor: Ambil Foto on this open visit", (await d.getByRole("form", { name: "Ambil foto klinis" }).count()) === 1]);
  // 0271: the doctor names what the photo shows; an intimate one asks for the patient's agreement, no face and the companion.
  const take = d.getByRole("form", { name: "Ambil foto klinis" });
  flow.push(["doctor: the area is asked, nothing chosen beforehand", (await take.innerText()).includes("Pilih dulu")]);
  await take.getByRole("radio", { name: "Area pribadi" }).click();
  flow.push(["doctor: an intimate photo waits for its three answers", (await take.innerText()).includes("Lengkapi ketiganya") && (await take.getByRole("button", { name: "Simpan Foto" }).getAttribute("aria-disabled")) === "true"]);
  await layouts(d, `/pemeriksaan/${seed.visits.consent}?bagian=peta-foto`, "pemeriksaan-foto");
  await layouts(d, `/pasien/${seed.patients.consent}?bagian=foto`, "profil-foto");
  // layouts() ends on a fresh goto that waits only for the h1; the photo panel streams after it (HYG-AUDIT-82).
  await d.locator("main:visible img[src^='/pasien/foto/']").nth(1).waitFor({ state: "attached" });
  flow.push(["profile: Foto & Dokumen lists the photos", (await main(d)).includes("Foto & Dokumen") && (await d.locator("main:visible img[src^='/pasien/foto/']").count()) >= 2]);
  await dCtx.close();
} catch (e) {
  report.error = String(e).slice(0, 2500);
  if (current) await current.screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => undefined);
} finally {
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  await browser.close();
}
}
