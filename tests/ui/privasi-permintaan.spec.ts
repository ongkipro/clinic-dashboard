// T-121 browser evidence (UX-30 ▸ Permintaan, PR-50) at 390/820/1180/1440 and 200% text:
// - Owner opens /privasi and navigates via the shared tab bar to /privasi/permintaan (empty state)
// - Logs an access request on its own page (patient found by No. RM) -> verifies identity -> no evidence can be linked before the
//   hand-over is confirmed (the SQL refusal of an unconfirmed copy: tests/privacy/requests.test.ts) -> picks the PDF, whose SHA-256 the
//   browser computes without sending the file -> links the confirmed copy -> closes as fulfilled after choosing result and reason
// - Checks the filtered-empty state
// - Non-officer (Admin Pusat without data_protection duty) sees PermissionState on /privasi/permintaan
// - Admin Pusat with the duty (neither page is in its menu) crosses from Privasi to the requests and on to Kebocoran by the section bar
// - Verifies zero patient full name or clinical sentinel leakage, zero horizontal overflow,
//   targets >= 44px, zero unnamed controls, zero console/hydration errors.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/privasi-permintaan.spec.ts out-dir
// Seed: tests/ui/seeds/privasi-permintaan.seed.ts — run: pnpm ui:run tests/ui/privasi-permintaan.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { createHash, createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { loaded } from "./support/loaded.ts";
import { pickOption } from "./_select.ts";
import { targetBad, targets } from "./support/layout.ts";

if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("browser evidence (RUN_UI=1)", () => {});
} else {
  await run();
}

function nowWibSeconds(): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jakarta",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
}

async function run() {
  const { chromium } = await import(`${process.env.PLAYWRIGHT_CORE}/index.mjs`);
  const BASE = process.env.BASE_URL!;
  const OUT = process.argv[2];
  const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as {
    password: string;
    people: { owner: { email: string }; apPlain: { email: string }; officer: { email: string } };
    patient: { id: string; mrn: string; name: string };
    receivedWib: string;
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

  type BrowserPage = {
    goto(url: string): Promise<unknown>;
    waitForURL(url: string | RegExp): Promise<unknown>;
    getByLabel(text: string | RegExp): { fill(v: string): Promise<unknown>; check(): Promise<unknown>; selectOption(v: string): Promise<unknown>; textContent(): Promise<string | null> };
    getByRole(role: string, opts: { name: string; exact?: boolean }): { click(): Promise<unknown>; waitFor(): Promise<unknown> };
    getByText(text: string | RegExp): { waitFor(): Promise<unknown> };
    evaluate<T>(fn: () => T): Promise<T>;
    screenshot(opts: { path: string; fullPage: boolean }): Promise<unknown>;
    content(): Promise<string>;
  };

  async function signIn(page: BrowserPage, email: string, totpRole: boolean) {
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

  async function measure(page: BrowserPage, key: string, shot?: string) {
    (report.layout as Record<string, unknown>)[key] = await page.evaluate(() => {
      return {
        overflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth),
      };
    });
    Object.assign((report.layout as Record<string, object>)[key], await targets(page));
    if (shot) await page.screenshot({ path: `${OUT}/${shot}`, fullPage: true });
  }

  const browser = await chromium.launch();
  try {
    // 1. Owner full UX-30 flow including operator handoff confirmation -> link -> fulfilled closure
    const ctx1 = await browser.newContext({ extraHTTPHeaders: { "x-real-ip": "203.0.113.21" } });
    const page = await ctx1.newPage();
    page.on("console", (m: { type(): string; text(): string }) => {
      if (m.type() === "error") (report.console as string[]).push(m.text());
    });
    await page.setViewportSize({ width: 1180, height: 900 });
    await signIn(page, seed.people.owner.email, true);

    await page.goto(`${BASE}/privasi`);
    await page.getByRole("heading", { level: 1 }).waitFor(); await loaded(page);
    // the tabs of Privasi are links, or one button with the same links where they do not fit (components/ui/tab-row.tsx)
    const folded = page.locator("main:visible [data-slot='tab-fold'] button:visible");
    if (await folded.count()) { await folded.click(); await page.getByRole("menuitem", { name: /^Permintaan Data/ }).click(); }
    else await page.getByRole("navigation", { name: "Halaman terkait" }).getByRole("link", { name: /^Permintaan Data/ }).click();
    await page.waitForURL(`${BASE}/privasi/permintaan`);
    await page.getByText(/^Belum ada permintaan\. Permintaan pasien dicatat di sini\./).waitFor();
    flow.push(["empty_list", true]);

    for (const w of [390, 820, 1180, 1440]) {
      await page.setViewportSize({ width: w, height: 900 });
      await measure(page, `list_${w}`, w === 390 || w === 1440 ? `list-${w}.png` : undefined);
    }

    // Log a patient-bound access request
    await page.setViewportSize({ width: 1180, height: 900 });
    await page.getByRole("link", { name: "Catat Permintaan" }).click();
    await page.waitForURL(`${BASE}/privasi/permintaan/baru`);
    await page.getByLabel("Cari pasien").waitFor();
    for (const w of [390, 820, 1180, 1440]) {
      await page.setViewportSize({ width: w, height: 900 });
      await measure(page, `new_${w}`, w === 390 || w === 1440 ? `new-${w}.png` : undefined);
    }
    await page.setViewportSize({ width: 1180, height: 900 });
    await page.getByLabel("Waktu pertama diterima (WIB)").fill(seed.receivedWib);
    await page.getByLabel("Cari pasien").fill(seed.patient.mrn);
    await page.getByRole("button", { name: "Cari Pasien" }).click();
    await page.getByRole("button", { name: new RegExp(seed.patient.name) }).click();
    await page.getByRole("button", { name: "Ganti Pasien" }).waitFor();
    await page.getByLabel(/Saya mengonfirmasi waktu pertama/).check();
    await page.getByRole("button", { name: "Catat Permintaan" }).click();
    await page.getByRole("link", { name: "Buka Permintaan" }).waitFor();
    flow.push(["logged_access_request", true]);

    // Open detail page -> verify blocked unverified state + MRN-only projection (no patient name / clinical text)
    await page.getByRole("link", { name: "Buka Permintaan" }).click();
    await page.waitForURL(/\/privasi\/permintaan\/[0-9a-f-]+$/);
    await page.getByText("Identitas pemohon belum diverifikasi.").waitFor();
    const htmlBefore = await page.content();
    if (htmlBefore.includes(seed.patient.name) || htmlBefore.includes("SENTINEL_KLINIS_UI")) {
      throw new Error("Privacy leak: patient full name or clinical sentinel rendered on detail page");
    }
    flow.push(["blocked_unverified", true]);

    for (const w of [390, 820, 1180, 1440]) {
      await page.setViewportSize({ width: w, height: 900 });
      await measure(page, `detail_unverified_${w}`, w === 390 || w === 1440 ? `detail-${w}.png` : undefined);
    }

    // 200% text scaling check at 1180
    await page.setViewportSize({ width: 1180, height: 900 });
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    await measure(page, "detail_200pct", "detail-200pct.png");
    await page.reload();

    // Verify identity -> the hand-over is next; an unconfirmed copy cannot be linked, and a closing has no preset result
    await page.getByRole("button", { name: "Verifikasi Identitas" }).click();
    await page.getByRole("heading", { name: "Serah terima salinan rekam medis" }).waitFor();
    flow.push(["verified_identity", true]);

    // the evidence step comes after the hand-over: until then the page has no place to link anything
    await page.getByRole("button", { name: "Konfirmasi Serah Terima Salinan" }).waitFor();
    if (await page.getByRole("button", { name: "Tautkan Bukti" }).count()) throw new Error("an unconfirmed copy can be linked");
    flow.push(["unconfirmed_copy_not_offered", true]);

    // Wait 1.1s so WIB second-precision handoff timestamp is strictly >= identity_verified_at
    await new Promise((r) => setTimeout(r, 1100));
    const handoffTime = nowWibSeconds();
    const pdf = Buffer.from("%PDF-1.7\nSENTINEL_PDF_UI salinan sintetis");
    const sent: string[] = [];
    page.on("request", (r: { method(): string; postDataBuffer(): Buffer | null }) => {
      if (r.method() === "POST") sent.push(r.postDataBuffer()?.toString("latin1") ?? "");
    });
    await page.locator('input[type="file"]').setInputFiles({ name: "bukan.pdf", mimeType: "application/pdf", buffer: Buffer.from("bukan pdf") });
    await page.getByText("Berkas ini bukan PDF.").waitFor();
    await page.locator('input[type="file"]').setInputFiles({ name: "salinan.pdf", mimeType: "application/pdf", buffer: pdf });
    await page.getByText("Berkas sudah dibaca.").waitFor();
    await page.getByLabel("Waktu diserahkan (WIB)").fill(handoffTime);
    await page.getByLabel("Nomor tanda terima salinan").fill("SR-UI-2026-01");
    await measure(page, "handoff_1180", "handoff-1180.png");
    await page.getByRole("button", { name: "Konfirmasi Serah Terima Salinan" }).click();
    await page.getByText(/Serah terima salinan tercatat/).waitFor();
    if (!sent.some((b) => b.includes(createHash("sha256").update(pdf).digest("hex")))) throw new Error("the PDF's SHA-256 was not posted");
    if (sent.some((b) => b.includes("SENTINEL_PDF_UI"))) throw new Error("the PDF itself was sent");
    flow.push(["confirmed_copy_handoff", true]);

    // The one confirmed copy is selected in LinkEvidenceForm and carries its own receipt number
    await page.getByRole("button", { name: "Tautkan Bukti" }).click();
    await page.getByText("Milik pasien ini").waitFor();
    flow.push(["linked_confirmed_copy", true]);

    // Close as fulfilled with confirmed delivery; neither the result nor the reason is preset
    if (await page.getByLabel("Alasan").count()) throw new Error("a result is preset");
    await pickOption(page.getByLabel("Hasil", { exact: true }), "fulfilled");
    await pickOption(page.getByLabel("Alasan"), "fulfilled_delivered");
    await page.getByLabel("Waktu disampaikan (WIB)").fill(nowWibSeconds());
    await page.getByLabel("Nomor tanda terima hasil").fill("TT-UI-2026-01");
    await page.getByRole("button", { name: "Tutup Permintaan" }).click();
    await page.getByText("Salinan data telah diserahkan kepada pemohon terverifikasi").waitFor();
    flow.push(["closed_fulfilled", true]);

    // Measure verified/closed detail layout at 1180
    await measure(page, "detail_closed_1180");

    // Check filtered-empty state on list (?status=open now has 0 open while 1 closed exists)
    await page.goto(`${BASE}/privasi/permintaan?status=open`);
    await page.getByText("Tidak ada permintaan untuk filter ini.").waitFor();
    flow.push(["filtered_empty", true]);
    await ctx1.close();

    // 2. Non-officer sees PermissionState
    const ctx2 = await browser.newContext({ extraHTTPHeaders: { "x-real-ip": "203.0.113.22" } });
    const p2 = await ctx2.newPage();
    await p2.setViewportSize({ width: 1180, height: 900 });
    await signIn(p2, seed.people.apPlain.email, true);
    await p2.goto(`${BASE}/privasi/permintaan`);
    await p2.getByText("Anda tidak memiliki akses ke permintaan data.").waitFor();
    await measure(p2, "permission_1180");
    flow.push(["permission_state", true]);
    await ctx2.close();

    // 3. The data-protection officer: the section bar is the only link between the two pages
    const ctx3 = await browser.newContext({ extraHTTPHeaders: { "x-real-ip": "203.0.113.23" } });
    const p3 = await ctx3.newPage();
    p3.on("console", (m: { type(): string; text(): string }) => {
      if (m.type() === "error") (report.console as string[]).push(m.text());
    });
    await p3.setViewportSize({ width: 1180, height: 900 });
    await signIn(p3, seed.people.officer.email, true);
    await p3.goto(`${BASE}/privasi`);
    await p3.getByRole("navigation", { name: "Bagian" }).getByRole("link", { name: "Permintaan", exact: true }).click();
    await p3.waitForURL(`${BASE}/privasi/permintaan`);
    await p3.getByText("Tidak ada permintaan untuk filter ini.").waitFor();
    for (const w of [390, 820, 1180, 1440]) {
      await p3.setViewportSize({ width: w, height: 900 });
      await measure(p3, `officer_${w}`, w === 390 || w === 1440 ? `officer-${w}.png` : undefined);
    }
    await p3.getByRole("navigation", { name: "Bagian" }).getByRole("link", { name: "Kebocoran", exact: true }).click();
    await p3.waitForURL(`${BASE}/privasi?bagian=kebocoran`);
    flow.push(["officer_crosses_between_pages", true]);
    await ctx3.close();

    writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));

    const bad: string[] = [];
    if ((report.console as string[]).length > 0) bad.push(`console errors: ${(report.console as string[]).join("; ")}`);
    for (const [k, v] of Object.entries(report.layout as Record<string, { overflowX: number; minTarget: number | null; unnamed: number; under?: string[]; touch?: { under: string[] } }>)) {
      if (v.overflowX > 0) bad.push(`${k}: overflowX=${v.overflowX}`);
      if (targetBad(v)) bad.push(`${k}: under=${[...(v.under ?? []), ...(v.touch?.under ?? [])].join(" | ")}`);
      if (v.unnamed > 0) bad.push(`${k}: unnamed=${v.unnamed}`);
    }
    if (bad.length > 0) {
      throw new Error(`UI validation failed: ${bad.join(" | ")}`);
    }
    console.log(`UI VALIDATION PASSED: ${flow.length} flows, ${Object.keys(report.layout as object).length} layouts, 0 errors`);
  } finally {
    await browser.close();
  }
}
