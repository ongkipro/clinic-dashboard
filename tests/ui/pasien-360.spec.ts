// HYG-AUDIT-34 browser evidence (PR-49, UX-29, NEEDS-REVIEW #3): the Profil Pasien 360° tabs for the doctor, FO/cashier and owner at
// 390 (touch), 820, 1180 and 1440 (mouse), each also at 200 % text (HYG-AUDIT-39, REVIEW-Q6 M2: no horizontal scroll). Done when: every tab shows rows or a truthful empty line (no "belum ditampilkan" placeholder); the
// doctor gets Rekam Medis and Resep but no Tagihan or Komunikasi; FO and owner get Tagihan and Komunikasi but no Rekam Medis, Resep
// or any clinical label (Asesmen, ICD-10, Rencana); one prominent (filled) action at most; no horizontal scroll; at 390 touch every
// control in <main> is at least 44 px tall (inline links in running text exempt, WCAG 2.5.8); no console error.
// The sections sit in tabs (?bagian=): every tab of the role is opened and the worst value counts; the package link shows at most once.
// HYG-AUDIT-57/59 (wave 17, seed pasien-w17: NIK_* and LATE_APPROVAL_ID in the env; skipped without them): Koreksi NIK — FO inside
// 2x24 h is refused a NIK another patient holds (clear copy), then corrects (masked confirmation and notice; the typed NIKs never in
// the page source or the URL, the field empty after each answer); FO after 2x24 h is refused, the records officer and the facility
// head correct; the open form at 390/820/1180/1440 and 200 %. Persetujuan: the records officer sees the old late-correction count line,
// the detail offers Tolak only (no Setujui), and Tolak closes it (the line goes).
// HYG-AUDIT-28 (wave 18, seed pasien-w18: NIK_PENDING_ID / NIK_COMPLETE; skipped without them): Lengkapi NIK — Central CS opens an online-booking
// patient (Identitas "Belum lengkap"), a second tab keeps the form open, the first records the NIK (masked
// question and notice), the stale tab is refused with the identity_changed copy; the profile then reads "NIK (KTP/KK) tercatat" with
// Koreksi NIK; the typed NIKs never in the page source or the URL; the open form at 390/820/1180/1440 and 200 % (tests/ui/support/layout.ts).
// Runs on request against a running build with the demo accounts (synthetic data only):
//   RUN_UI=1 BASE_URL=... DEMO_CREDENTIALS_FILE=... [PATIENT_ID=<uuid>] [TRUSTED_IP_HEADER=x-real-ip] PLAYWRIGHT_CORE=... node tests/ui/pasien-360.spec.ts out-dir
// Without PATIENT_ID the first /pasien/<id> link the owner sees on Daftar Pasien is used.
// Seed: tests/ui/seeds/pasien-360.seed.ts — run: pnpm ui:run tests/ui/pasien-360.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { targets } from "./support/layout.ts";

if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("browser evidence (RUN_UI=1)", () => {});
} else {
  await run();
}

type Page = {
  goto(u: string, o?: object): Promise<unknown>; waitForURL(u: RegExp | ((u: URL) => boolean), o?: object): Promise<void>; waitForTimeout(ms: number): Promise<void>; addStyleTag(o: { content: string }): Promise<unknown>;
  url(): string; fill(s: string, v: string): Promise<void>; click(s: string): Promise<void>; waitForLoadState(s: string): Promise<void>;
  waitForSelector(s: string, o?: object): Promise<unknown>; content(): Promise<string>;
  evaluate<T, A>(f: (a: A) => T, a: A): Promise<T>; screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>;
  on(e: "console", f: (m: { type(): string; text(): string }) => void): void;
};

async function run() {
  const { chromium } = await import(`${process.env.PLAYWRIGHT_CORE}/index.mjs`);
  const BASE = process.env.BASE_URL!;
  const OUT = process.argv[2];
  mkdirSync(OUT, { recursive: true });
  const accounts = JSON.parse(readFileSync(process.env.DEMO_CREDENTIALS_FILE!, "utf8")).accounts as { role: string; email: string; password: string; totpSecret?: string }[];
  const report: Record<string, unknown> = { pages: {}, flow: [], console: [], layout: {} };
  const flow = report.flow as [string, unknown][];

  function totp(secret: string): string {
    const a = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    const bits = [...secret.replace(/=+$/, "").toUpperCase()].map((c) => a.indexOf(c).toString(2).padStart(5, "0")).join("");
    const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
    const ctr = Buffer.alloc(8);
    ctr.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
    const m = createHmac("sha1", key).update(ctr).digest();
    const o = m[m.length - 1] & 15;
    return String((((m[o] & 0x7f) << 24) | (m[o + 1] << 16) | (m[o + 2] << 8) | m[o + 3]) % 1e6).padStart(6, "0");
  }
  async function signIn(page: Page, role: string) {
    const acc = accounts.find((a) => a.role === role)!;
    await page.goto(`${BASE}/masuk`, { waitUntil: "load" });
    await page.fill("#email", acc.email);
    await page.fill("#password", acc.password);
    await Promise.all([page.waitForURL((u) => u.pathname !== "/" && !/^\/masuk/.test(u.pathname), { timeout: 20_000 }), page.click("button[type=submit]")]);
    for (let i = 0; i < 2 && /\/verifikasi$/.test(new URL(page.url()).pathname); i++) {
      const ms = Date.now() % 30_000;
      if (ms > 26_000) await page.waitForTimeout(30_500 - ms);
      await page.fill("#code", totp(acc.totpSecret!));
      await Promise.all([page.waitForURL((u) => u.pathname !== "/" && !/\/verifikasi$/.test(u.pathname), { timeout: 15_000 }).catch(() => {}), page.click("button[type=submit]")]);
    }
    // A clinical account without an authenticator (a seeded browser-check account, not a demo one) enrols here once; the secret is
    // kept so the next sign-in of that role goes through /verifikasi. The enrolment gate shows on the first staff page, not on "/".
    if (!acc.totpSecret && !/\/(masuk|verifikasi)$/.test(new URL(page.url()).pathname)) {
      await page.goto(`${BASE}/pasien`, { waitUntil: "load" });
      for (let i = 0; i < 20 && !/\/aktifkan-2fa$/.test(new URL(page.url()).pathname); i++) await page.waitForTimeout(250);
    }
    if (/\/aktifkan-2fa$/.test(new URL(page.url()).pathname) && !acc.totpSecret) {
      await page.fill("#password", acc.password);
      await page.click("button:has-text('Lanjut')");
      await page.waitForSelector("[aria-label='Kunci autentikator']");
      acc.totpSecret = (await page.evaluate(() => document.querySelector("[aria-label='Kunci autentikator']")!.textContent!, null)).replace(/\s/g, "");
      const ms = Date.now() % 30_000;
      if (ms > 26_000) await page.waitForTimeout(30_500 - ms);
      await page.fill("#code", totp(acc.totpSecret));
      await Promise.all([page.waitForSelector("role=checkbox[name=/Kode sudah saya simpan/]"), page.click("button:has-text('Aktifkan')")]);
      await page.click("role=checkbox[name=/Kode sudah saya simpan/]"); // step 3 of the enrolment
      await Promise.all([page.waitForURL((u) => u.pathname !== "/" && !/\/(masuk|aktifkan-2fa)$/.test(u.pathname), { timeout: 15_000 }), page.click('role=button[name="Selesai"]')]);
    }
    await page.waitForLoadState("load");
    return !/\/(masuk|verifikasi|aktifkan-2fa|terkunci)$/.test(new URL(page.url()).pathname);
  }
  const settle = async (page: Page) => {
    for (let i = 0; i < 40; i++) {
      if (await page.evaluate(() => !!document.querySelector("main h1") && !document.querySelector("[data-slot=skeleton], .animate-pulse"), null)) break;
      await page.waitForTimeout(250);
    }
    await page.waitForTimeout(300);
  };
  // What the profile shows: section headings, placeholder copy, clinical labels, filled buttons, overflow and small controls.
  const inspect = (page: Page) =>
    page.evaluate(() => {
      const main = document.querySelector("main")!;
      const text = main.innerText;
      const vis = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; };
      const small = [...main.querySelectorAll<HTMLElement>("a[href], button, input:not([type=hidden]), select, textarea, summary")].filter(vis).filter((e) => {
        const cs = getComputedStyle(e);
        if (e.tagName === "A" && cs.display === "inline" && (e.parentElement?.textContent ?? "").trim().length > (e.textContent ?? "").trim().length + 20) return false;
        return e.getBoundingClientRect().height < 44;
      }).map((e) => `${e.tagName.toLowerCase()} "${(e.textContent ?? "").trim().slice(0, 30)}" ${Math.round(e.getBoundingClientRect().height)}`);
      return {
        headings: [...main.querySelectorAll("h2")].filter(vis).map((h) => h.textContent!.trim()),
        placeholder: /belum ditampilkan/i.test(text),
        clinicalLabels: /\b(Asesmen|ICD-10)\b/.test(text),
        filled: [...main.querySelectorAll(".bg-primary")].filter(vis).length,
        packageLinks: [...main.querySelectorAll("a[href^='/kasir/paket-saldo/']")].filter(vis).length,
        overflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth),
        small,
      };
    }, null);

  // The profile shows one tab at a time: every tab of the role, opened by its own link and inspected; the worst value counts.
  const everyTab = async (page: Page, id: string, zoom: boolean, shot: (tab: string) => string | null) => {
    await page.goto(`${BASE}/pasien/${id}`, { waitUntil: "load" });
    await settle(page);
    const hrefs = await page.evaluate(() => [...document.querySelectorAll("nav[aria-label='Bagian profil'] a")].map((a) => a.getAttribute("href")!), null);
    const start = await page.evaluate(() => document.querySelector("nav[aria-label='Bagian profil'] a[aria-current]")?.textContent?.trim() ?? null, null); // the tab the profile opens with
    const all = [];
    for (const href of hrefs) {
      await page.goto(`${BASE}${href}`, { waitUntil: "load" });
      await settle(page);
      if (zoom) { await page.addStyleTag({ content: "html { font-size: 200% !important; }" }); await page.waitForTimeout(150); }
      all.push(await inspect(page));
      const file = shot(new URL(`${BASE}${href}`).searchParams.get("bagian") ?? "ringkasan");
      if (file) await page.screenshot({ path: file, fullPage: true });
    }
    return {
      tabs: hrefs.length, first: start, headings: all.flatMap((r) => r.headings), placeholder: all.some((r) => r.placeholder),
      clinicalLabels: all.some((r) => r.clinicalLabels), filled: Math.max(...all.map((r) => r.filled)), packageLinks: Math.max(...all.map((r) => r.packageLinks)),
      overflowX: Math.max(...all.map((r) => r.overflowX)), small: all.flatMap((r) => r.small),
    };
  };

  // ── Wave 17: Koreksi NIK and the old late corrections in Persetujuan ──────────────────────────────────────────────
  const STALE_NIK = "3171019700000041"; // W18: the NIK the stale tab types (synthetic, never stored)
  const NIKS = [...(process.env.NIK_ALL ?? "").split(",").filter(Boolean), STALE_NIK];
  const masked = (n: string) => `${"•".repeat(12)}${n.slice(-4)}`;
  // No synthetic NIK of the seed in the rendered page, its source or the URL.
  const noNik = async (page: Page) => { const html = await page.content(); return NIKS.every((n) => !html.includes(n) && !page.url().includes(n)); };
  const text = (page: Page) => page.evaluate(() => document.querySelector("main")!.innerText, null);
  async function openNik(page: Page, id: string) {
    await page.goto(`${BASE}/pasien/${id}?bagian=data-diri`, { waitUntil: "load" });
    await settle(page);
    await page.click('role=button[name="Koreksi NIK" s]');
    await page.waitForSelector('role=textbox[name="NIK yang benar (16 angka)"]');
  }
  // Fill and press Simpan, check the question (masked), confirm, and wait (up to 20 s) for the expected answer; returns main's text.
  async function submitNik(page: Page, nik: string, reason: string, tag: string, expect: string) {
    await page.fill('role=textbox[name="NIK yang benar (16 angka)"]', nik);
    await page.fill('role=textbox[name="Alasan koreksi"]', reason);
    // a press at the same place within 450 ms belongs to the one before, and what an answer puts there rests 1.6 s (components/ui/layer-press.ts)
    await page.waitForTimeout(500); await page.waitForSelector("[data-rest]", { state: "detached" });
    await page.click('role=button[name="Simpan Koreksi NIK" s]');
    await page.waitForSelector('role=button[name="Ya, Simpan Koreksi NIK" s]');
    const q = await text(page);
    flow.push([`${tag}: the question names only ${masked(nik)}`, q.includes(`Ganti NIK pasien ini menjadi ${masked(nik)}?`)]);
    await page.click('role=button[name="Ya, Simpan Koreksi NIK" s]');
    let t = "";
    for (let i = 0; i < 80 && !(t = await text(page)).includes(expect); i++) await page.waitForTimeout(250);
    return t;
  }
  async function w17(ctx: (role: string, width: number) => Promise<Page>, flow: [string, unknown][], report: Record<string, unknown>) {
    const fresh = process.env.NIK_FRESH_ID!, lateId = process.env.NIK_LATE_ID!;
    // FO inside 2x24 h: another patient's NIK is refused with clear copy; then the correction goes through.
    const fo = await ctx("fo_cashier", 390);
    await openNik(fo, fresh);
    let t = await submitNik(fo, process.env.NIK_TAKEN!, "Salah ketik NIK saat daftar", "FO duplicate", "NIK ini sudah tercatat untuk pasien lain");
    flow.push(["FO: a NIK of another patient is refused with clear copy", t.includes("NIK ini sudah tercatat untuk pasien lain. Bila orang yang sama, gabungkan datanya di Gabung Pasien.")]);
    flow.push(["FO duplicate: the NIK field is empty again", (await fo.evaluate(() => (document.querySelector("input[name=nik]") as HTMLInputElement | null)?.value ?? "", null)) === ""]);
    flow.push(["FO duplicate: no NIK in page source or URL", await noNik(fo)]);
    await fo.screenshot({ path: `${OUT}/w17-nik-duplicate-390.png`, fullPage: true });
    t = await submitNik(fo, process.env.NIK_FIXED!, "Salah ketik NIK saat daftar", "FO fix", "NIK dikoreksi menjadi");
    flow.push(["FO inside 2x24 h: corrected, masked notice", t.includes(`NIK dikoreksi menjadi ${masked(process.env.NIK_FIXED!)}.`)]);
    flow.push(["FO fix: no NIK in page source or URL", await noNik(fo)]);
    flow.push(["FO fix: profile still shows only \"NIK (KTP/KK) tercatat\"", t.includes("NIK (KTP/KK) tercatat")]);
    await fo.screenshot({ path: `${OUT}/w17-nik-fixed-390.png`, fullPage: true });
    await fo.goto(`${BASE}/pasien/${fresh}`, { waitUntil: "load" });
    await settle(fo);
    flow.push(["FO fix: no NIK in page source after reload", await noNik(fo)]);

    // The open form: layout at every width and 200 %.
    for (const width of [390, 820, 1180, 1440]) {
      const page = width === 390 ? fo : await ctx("fo_cashier", width);
      await openNik(page, fresh);
      const r = await inspect(page);
      (report.layout as Record<string, unknown>)[`nik-form@${width}`] = { overflowX: r.overflowX, minTarget: null, squeezed: width === 390 ? r.small : [] };
      flow.push([`NIK form @${width}: no horizontal scroll`, r.overflowX === 0]);
      flow.push([`NIK form @${width}: at most one prominent action`, r.filled <= 1]);
      if (width === 390) flow.push(["NIK form @390 touch: controls ≥ 44 px", r.small.length === 0]);
      await page.screenshot({ path: `${OUT}/w17-nik-form-${width}.png`, fullPage: true });
      await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
      await page.waitForTimeout(150);
      const z = await inspect(page);
      (report.layout as Record<string, unknown>)[`nik-form@${width}@200%`] = { overflowX: z.overflowX };
      flow.push([`NIK form @${width}@200%: no horizontal scroll`, z.overflowX === 0]);
      await page.screenshot({ path: `${OUT}/w17-nik-form-${width}-200.png`, fullPage: true });
    }

    // After 2x24 h: FO refused; the records officer and the facility head correct.
    const fo2 = await ctx("fo_cashier", 1440);
    await openNik(fo2, lateId);
    t = await submitNik(fo2, process.env.NIK_LATE_RO!, "Salah ketik NIK saat daftar", "FO late", "Koreksinya dilakukan petugas rekam medis");
    flow.push(["FO after 2x24 h: refused, Pasal 30 copy", t.includes("NIK ini dicatat lebih dari 2×24 jam lalu. Koreksinya dilakukan petugas rekam medis atau penanggung jawab klinik (Permenkes 24/2022 Pasal 30).")]);
    flow.push(["FO late: no NIK in page source or URL", await noNik(fo2)]);
    await fo2.screenshot({ path: `${OUT}/w17-nik-late-fo-1440.png`, fullPage: true });
    const ro = await ctx("records_officer", 1440);
    await openNik(ro, lateId);
    t = await submitNik(ro, process.env.NIK_LATE_RO!, "Koreksi salah ketik, disetujui PMIK", "RO late", "NIK dikoreksi menjadi");
    flow.push(["records officer after 2x24 h: corrected", t.includes(`NIK dikoreksi menjadi ${masked(process.env.NIK_LATE_RO!)}.`)]);
    flow.push(["RO late: no NIK in page source or URL", await noNik(ro)]);
    await ro.screenshot({ path: `${OUT}/w17-nik-late-ro-1440.png`, fullPage: true });
    const fh = await ctx("facility_head", 820);
    await openNik(fh, lateId);
    t = await submitNik(fh, process.env.NIK_LATE_FH!, "Koreksi salah ketik, disetujui penanggung jawab", "FH late", "NIK dikoreksi menjadi");
    flow.push(["facility head: corrected", t.includes(`NIK dikoreksi menjadi ${masked(process.env.NIK_LATE_FH!)}.`)]);
    flow.push(["FH: no NIK in page source or URL", await noNik(fh)]);
    await fh.screenshot({ path: `${OUT}/w17-nik-late-fh-820.png`, fullPage: true });

    // Persetujuan: the old late correction is counted, the detail offers Tolak only, Tolak closes it.
    const approval = process.env.LATE_APPROVAL_ID!;
    const LINE = "1 koreksi rekam medis lama masih menunggu.";
    let roWide: Page | null = null;
    for (const width of [390, 820, 1180, 1440]) {
      const page = width === 1440 ? ro : await ctx("records_officer", width);
      if (width === 1440) roWide = page;
      await page.goto(`${BASE}/persetujuan`, { waitUntil: "load" });
      await settle(page);
      flow.push([`Persetujuan @${width}: count line with the Tolak path`, (await text(page)).includes(`${LINE} Isi klinis yang lewat 2×24 jam tidak dapat dikoreksi (Permenkes 24/2022 Pasal 30): buka, lalu Tolak`)]);
      const l = await inspect(page);
      flow.push([`Persetujuan @${width}: no horizontal scroll`, l.overflowX === 0]);
      if (width === 390) flow.push(["Persetujuan @390 touch: controls ≥ 44 px", l.small.length === 0]);
      await page.screenshot({ path: `${OUT}/w17-persetujuan-${width}.png`, fullPage: true });
      await page.goto(`${BASE}/persetujuan/${approval}`, { waitUntil: "load" });
      await settle(page);
      const btn = await page.evaluate(() => [...document.querySelectorAll("main button")].map((b) => b.textContent!.trim()), null);
      flow.push([`Persetujuan detail @${width}: Tolak only, no Setujui`, btn.includes("Tolak") && !btn.some((b) => /Setujui/.test(b))]);
      flow.push([`Persetujuan detail @${width}: addendum copy`, (await text(page)).includes("Tolak permintaan ini; dokter menambahkan adendum bertanda tangan di Lembar Pemeriksaan.")]);
      const d = await inspect(page);
      flow.push([`Persetujuan detail @${width}: no horizontal scroll`, d.overflowX === 0]);
      if (width === 390) flow.push(["Persetujuan detail @390 touch: controls ≥ 44 px", d.small.length === 0]);
      (report.layout as Record<string, unknown>)[`persetujuan-detail@${width}`] = { overflowX: d.overflowX, squeezed: width === 390 ? d.small : [] };
      await page.screenshot({ path: `${OUT}/w17-persetujuan-detail-${width}.png`, fullPage: true });
      await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
      await page.waitForTimeout(150);
      const z = await inspect(page);
      flow.push([`Persetujuan detail @${width}@200%: no horizontal scroll`, z.overflowX === 0]);
      (report.layout as Record<string, unknown>)[`persetujuan-detail@${width}@200%`] = { overflowX: z.overflowX };
      await page.screenshot({ path: `${OUT}/w17-persetujuan-detail-${width}-200.png`, fullPage: true });
    }
    const p = roWide!;
    await p.goto(`${BASE}/persetujuan/${approval}`, { waitUntil: "load" });
    await settle(p);
    await p.fill("textarea[name=reason]", "Lewat 2x24 jam, dokter menambahkan adendum");
    await p.click('role=button[name="Tolak" s]');
    // The answer ("Ditolak.") or, after the revalidated render, the decided line ("Ditolak oleh …").
    let done = false;
    for (let i = 0; i < 80 && !(done = /Ditolak/.test(await text(p))); i++) await p.waitForTimeout(250);
    flow.push(["Persetujuan: Tolak closes the old late correction", done]);
    await p.goto(`${BASE}/persetujuan`, { waitUntil: "load" });
    await settle(p);
    flow.push(["Persetujuan: after Tolak the count line is gone", !(await text(p)).includes("koreksi rekam medis lama masih menunggu")]);
    await p.screenshot({ path: `${OUT}/w17-persetujuan-after-tolak-1440.png`, fullPage: true });
  }


  // ── Wave 18: Lengkapi NIK for an online-booking patient (HYG-AUDIT-28) ──────────────────────────────────────────────
  async function openComplete(page: Page, id: string) {
    await page.goto(`${BASE}/pasien/${id}?bagian=data-diri`, { waitUntil: "load" });
    await settle(page);
    await page.click('role=button[name="Lengkapi NIK" s]');
    await page.waitForSelector('role=textbox[name="NIK pasien (16 angka)"]');
  }
  async function fillComplete(page: Page, nik: string, tag: string) {
    await page.fill('role=textbox[name="NIK pasien (16 angka)"]', nik);
    await page.fill('role=textbox[name="Sumber NIK"]', "KTP ditunjukkan saat kunjungan");
    await page.click('role=button[name="Simpan NIK" s]');
    await page.waitForSelector('role=button[name="Ya, Simpan NIK" s]');
    flow.push([`${tag}: the question names only ${masked(nik)}`, (await text(page)).includes(`Catat NIK ${masked(nik)} untuk pasien ini?`)]);
    await page.click('role=button[name="Ya, Simpan NIK" s]');
  }
  const until = async (page: Page, expect: string) => {
    let t = "";
    for (let i = 0; i < 80 && !(t = await text(page)).includes(expect); i++) await page.waitForTimeout(250);
    return t;
  };
  async function w18(ctx: (role: string, width: number) => Promise<Page>) {
    const id = process.env.NIK_PENDING_ID!, nik = process.env.NIK_COMPLETE!;
    // The open form first (the patient is still pending): layout at every width and 200 %.
    for (const width of [390, 820, 1180, 1440]) {
      const page = await ctx("central_cs", width);
      await openComplete(page, id);
      const r = await inspect(page);
      const key = `nik-complete-form@${width}`;
      (report.layout as Record<string, unknown>)[key] = { overflowX: r.overflowX, ...(await targets(page)) };
      flow.push([`Lengkapi NIK form @${width}: no horizontal scroll`, r.overflowX === 0]);
      flow.push([`Lengkapi NIK form @${width}: at most one prominent action`, r.filled <= 1]);
      await page.screenshot({ path: `${OUT}/w18-nik-complete-form-${width}.png`, fullPage: true });
      await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
      await page.waitForTimeout(150);
      const z = await inspect(page);
      (report.layout as Record<string, unknown>)[`${key}@200%`] = { overflowX: z.overflowX };
      flow.push([`Lengkapi NIK form @${width}@200%: no horizontal scroll`, z.overflowX === 0]);
      if (width === 390) await page.screenshot({ path: `${OUT}/w18-nik-complete-form-390-200.png`, fullPage: true });
    }
    // Front office asks for everything that is missing in one form at the top of the profile (complete.tsx), the NIK included.
    const NIK_FIELD = 'role=textbox[name="NIK (16 angka, dari KTP atau KK)"]';
    let desk!: Page;
    for (const width of [1440, 1180, 820, 390]) {
      desk = await ctx("fo_cashier", width);
      await desk.goto(`${BASE}/pasien/${id}?bagian=data-diri`, { waitUntil: "load" });
      await settle(desk);
      await desk.waitForSelector(NIK_FIELD);
      const r = await inspect(desk);
      const key = `lengkapi-data@${width}`;
      (report.layout as Record<string, unknown>)[key] = { overflowX: r.overflowX, ...(await targets(desk)) };
      flow.push([`Lengkapi data form @${width}: at most one prominent action`, r.filled <= 1]);
      await desk.screenshot({ path: `${OUT}/w18-lengkapi-data-${width}.png`, fullPage: true });
      const zoom = await desk.addStyleTag({ content: "html { font-size: 200% !important; }" }) as { evaluate(f: (e: Element) => void): Promise<void> };
      await desk.waitForTimeout(150);
      (report.layout as Record<string, unknown>)[`${key}@200%`] = { overflowX: (await inspect(desk)).overflowX };
      await zoom.evaluate((e) => e.remove());
    }
    const deskText = await text(desk); // stays open at 390 while Central CS records the NIK below
    flow.push(["FO: Identitas reads \"Belum lengkap\", one form for all that is missing, no Lengkapi NIK or Koreksi NIK beside it",
      deskText.includes("Belum lengkap") && deskText.includes("Lengkapi data pasien") && !deskText.includes("Lengkapi NIK") && !deskText.includes("Koreksi NIK")]);
    const cs = await ctx("central_cs", 390);
    await cs.goto(`${BASE}/pasien/${id}?bagian=data-diri`, { waitUntil: "load" });
    await settle(cs);
    let t = await text(cs);
    flow.push(["CS: Identitas reads \"Belum lengkap\" with Lengkapi NIK, no Koreksi NIK",
      t.includes("Belum lengkap") && t.includes("Lengkapi NIK") && !t.includes("Koreksi NIK")]);
    // A second tab of the same session opens the form before the first tab records the NIK (a stale form).
    const stale = (await (cs as unknown as { context(): { newPage(): Promise<Page> } }).context().newPage());
    stale.on("console", (m) => { if (m.type() === "error") (report.console as string[]).push(`central_cs@390 stale: ${m.text().slice(0, 200)}`); });
    await openComplete(stale, id);
    await openComplete(cs, id);
    await fillComplete(cs, nik, "CS Lengkapi NIK");
    t = await until(cs, "NIK pasien dicatat");
    flow.push(["CS: NIK recorded, masked notice", t.includes(`NIK pasien dicatat: ${masked(nik)}.`)]);
    flow.push(["CS complete: no NIK in page source or URL", await noNik(cs)]);
    await cs.screenshot({ path: `${OUT}/w18-nik-completed-390.png`, fullPage: true });
    await fillComplete(stale, STALE_NIK, "stale tab");
    t = await until(stale, "sejak halaman dibuka");
    flow.push(["stale tab: refused with the identity_changed copy",
      t.includes("NIK pasien ini sudah tercatat atau berubah sejak halaman dibuka. Muat ulang halaman; bila NIK-nya salah, pakai Koreksi NIK.")]);
    flow.push(["stale tab: the NIK field is empty again", (await stale.evaluate(() => (document.querySelector("input[name=nik]") as HTMLInputElement | null)?.value ?? "", null)) === ""]);
    flow.push(["stale tab: no NIK in page source or URL", await noNik(stale)]);
    await stale.screenshot({ path: `${OUT}/w18-nik-stale-390.png`, fullPage: true });
    await desk.fill(NIK_FIELD, STALE_NIK);
    await desk.click('role=button[name="Simpan Data" s]');
    t = await until(desk, "sejak halaman dibuka");
    flow.push(["FO with an old form: refused with the identity_changed copy", t.includes("NIK pasien ini sudah tercatat atau berubah sejak halaman dibuka.")]);
    flow.push(["FO with an old form: the NIK field is empty again", (await desk.evaluate(() => (document.querySelector("input[name=nik]") as HTMLInputElement | null)?.value ?? "", null)) === ""]);
    flow.push(["FO with an old form: no NIK in page source or URL", await noNik(desk)]);
    await cs.goto(`${BASE}/pasien/${id}?bagian=data-diri`, { waitUntil: "load" });
    await settle(cs);
    t = await text(cs);
    flow.push(["after reload: Identitas \"NIK (KTP/KK) tercatat\", Koreksi NIK offered, Lengkapi NIK gone",
      t.includes("NIK (KTP/KK) tercatat") && t.includes("Koreksi NIK") && !t.includes("Lengkapi NIK")]);
    flow.push(["after reload: no NIK in page source or URL", await noNik(cs)]);
  }

  const browser = await chromium.launch();
  try {
    let ip = 40;
    const ctx = async (role: string, width: number) => {
      const touch = width < 768;
      const c = await browser.newContext({
        viewport: { width, height: touch ? 844 : 900 }, hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1,
        extraHTTPHeaders: { [process.env.TRUSTED_IP_HEADER ?? "x-real-ip"]: `198.51.100.${ip++}` },
      });
      const page: Page = await c.newPage();
      page.on("console", (m) => { if (m.type() === "error") (report.console as string[]).push(`${role}@${width}: ${m.text().slice(0, 200)}`); });
      flow.push([`${role}@${width} sign-in`, await signIn(page, role)]);
      return page;
    };

    const ownerWide = await ctx("owner", 1440);
    let id = process.env.PATIENT_ID ?? null;
    if (!id) {
      await ownerWide.goto(`${BASE}/pasien`, { waitUntil: "load" });
      await settle(ownerWide);
      id = await ownerWide.evaluate(() => [...document.querySelectorAll<HTMLAnchorElement>("main a[href^='/pasien/']")].map((a) => a.getAttribute("href")!)
        .map((h) => /^\/pasien\/([0-9a-f-]{36})$/.exec(h)?.[1]).find(Boolean) ?? null, null);
    }
    flow.push(["patient found", id ?? false]);
    if (!id) throw new Error("no patient: set PATIENT_ID");

    const want: Record<string, { has: string[]; not: string[]; clinical: boolean }> = {
      doctor: { has: ["Kunjungan", "Rekam Medis", "Resep", "Paket & Saldo"], not: ["Tagihan", "Komunikasi"], clinical: true },
      fo_cashier: { has: ["Kunjungan", "Paket & Saldo", "Tagihan", "Komunikasi"], not: ["Rekam Medis", "Resep", "Foto & Dokumen"], clinical: false },
      owner: { has: ["Kunjungan", "Paket & Saldo", "Tagihan", "Komunikasi"], not: ["Rekam Medis", "Resep", "Foto & Dokumen"], clinical: false },
    };
    for (const role of Object.keys(want)) {
      for (const width of [390, 820, 1180, 1440]) {
        const page = role === "owner" && width === 1440 ? ownerWide : await ctx(role, width);
        const r = await everyTab(page, id, false, (tab) => `${OUT}/pasien-360-${role}-${tab}-${width}.png`);
        (report.pages as Record<string, unknown>)[`${role}@${width}`] = { landed: new URL(page.url()).pathname, ...r };
        const w = want[role];
        flow.push([`${role}@${width}: tabs ${w.has.join(", ")}`, w.has.every((h) => r.headings.includes(h))]);
        flow.push([`${role}@${width}: no ${w.not.join(", ")}`, w.not.every((h) => !r.headings.includes(h))]);
        flow.push([`${role}@${width}: several tabs, the overview first`, r.tabs > 1 && r.first === "Ringkasan"]);
        // Actions that find no room beside the name stand together under "Lainnya".
        let links = r.packageLinks;
        if (links === 0 && role !== "doctor") {
          await page.goto(`${BASE}/pasien/${id}`, { waitUntil: "load" });
          await settle(page);
          await page.click('role=button[name="Lainnya"]');
          await page.waitForSelector("[role=menu]");
          links = await page.evaluate(() => document.querySelectorAll("[role=menu] a[href^='/kasir/paket-saldo/']").length, null);
        }
        flow.push([`${role}@${width}: the package link at most once`, links === (role === "doctor" ? 0 : 1)]);
        flow.push([`${role}@${width}: no "belum ditampilkan"`, !r.placeholder]);
        if (!w.clinical) flow.push([`${role}@${width}: no clinical labels`, !r.clinicalLabels]);
        flow.push([`${role}@${width}: at most one prominent action`, r.filled <= 1]);
        flow.push([`${role}@${width}: no horizontal scroll`, r.overflowX === 0]);
        if (width === 390) flow.push([`${role}@390 touch: controls ≥ 44 px`, r.small.length === 0]);
        const z = await everyTab(page, id, true, (tab) => (width === 390 || width === 820 ? `${OUT}/pasien-360-${role}-${tab}-${width}-200.png` : null));
        (report.pages as Record<string, unknown>)[`${role}@${width}@200%`] = { overflowX: z.overflowX };
        flow.push([`${role}@${width}@200%: no horizontal scroll`, z.overflowX === 0]);
      }
    }

    if (process.env.NIK_FRESH_ID) await w17(ctx, flow, report);
    if (process.env.NIK_PENDING_ID) await w18(ctx);
  } catch (e) {
    report.error = String((e as Error).message).split("\n")[0].slice(0, 300);
  } finally {
    await browser.close();
    writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  }
  const bad = flow.filter(([, v]) => v === false || v === null);
  console.log(JSON.stringify({ flows: flow.length, bad, error: report.error ?? null, console: (report.console as string[]).length }));
  if (bad.length || report.error) process.exitCode = 1;
}
