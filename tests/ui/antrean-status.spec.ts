// Antrean status browser evidence (GAP-14; UX-6 ▸ Antrean, PR-71, T-048): the board's queue states from check-in to treatment,
// by keyboard, at 390 and 1440 (and 390 at 200 % text). The FO/cashier (keyboard only):
// 1. lands on /antrean?aksi=datang with the search field focused, types a name, Enter searches, Enter on Daftarkan Kunjungan
//    checks the patient in: the new number is announced (role=status) and she is under Menunggu;
// 2. picks Ruang Tindakan 2 in the room select with the arrow keys and Enter, Enter on Panggil: her row keeps its place with the
//    result Dipanggil, stands under Dipanggil with the room and the call time after a reload (Panggil Ulang), and the board's live region (mounted before the call, the
//    same element after the refresh) says "Nomor <n> Sari Datang dipanggil ke Ruang Tindakan 2.";
// 3. the seed's in-treatment patient (treatment_start) is under Sedang dilayani with the time her care began, and on Hari Ini her Jalur Kunjungan shows
//    Tindakan in progress ("Tindakan, langkah 8 dari 10", the ten steps once opened); the step it marks current is recorded;
// 4. the closed patient is folded under "Selesai (1)"; Enter on the summary opens it.
// No console error.
// Seed: tests/ui/seeds/antrean-status.seed.ts — run: pnpm ui:run tests/ui/antrean-status.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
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
  password: string; email: string; sari: { name: string }; dewi: { name: string; number: string }; maya: { name: string; number: string };
};
mkdirSync(OUT, { recursive: true });
const report: Record<string, unknown> = { layout: {}, flow: [], console: [] };
const flow = report.flow as [string, unknown][];
type Locator = {
  first(): Locator; locator(s: string): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string | RegExp, o?: { exact?: boolean }): Locator;
  getAttribute(n: string): Promise<string | null>; waitFor(o?: { state?: "attached" | "detached" | "visible" | "hidden"; timeout?: number }): Promise<void>;
  focus(): Promise<void>; fill(v: string): Promise<void>; click(): Promise<void>; innerText(): Promise<string>; count(): Promise<number>;
  filter(o: { hasText: string }): Locator;
};
type Page = {
  goto(u: string): Promise<unknown>; waitForURL(u: string | RegExp): Promise<void>; waitForTimeout(ms: number): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void>;
  reload(): Promise<unknown>; keyboard: { press(k: string): Promise<void>; type(t: string): Promise<void> };
  getByLabel(t: string, o?: { exact?: boolean }): Locator; getByRole(r: string, o?: object): Locator; locator(s: string): Locator; url(): string;
  evaluate<T>(f: () => T): Promise<T>; screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>; addStyleTag(o: { content: string }): Promise<unknown>;
  on(e: "console", f: (m: { type(): string; text(): string }) => void): void;
};
const active = (p: Page) => p.evaluate(() => {
  const e = document.activeElement as HTMLElement | null;
  return e ? `${e.tagName.toLowerCase()}|${(e.getAttribute("aria-label") ?? e.textContent ?? "").trim().slice(0, 60)}|${e.getAttribute("name") ?? ""}` : "";
});
async function measure(page: Page, key: string, shot?: string) {
  (report.layout as Record<string, unknown>)[key] = await page.evaluate(() => ({ overflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth) }));
  Object.assign((report.layout as Record<string, object>)[key], await targets(page));
  if (shot) await page.screenshot({ path: `${OUT}/${shot}.png`, fullPage: true });
}
async function layouts(page: Page, path: string, h1: string, name: string) {
  for (const [w, zoom] of [[390, 1], [390, 2], [1440, 1]] as const) {
    await page.setViewportSize({ width: w, height: w === 390 ? 844 : 900 });
    await page.goto(`${BASE}${path}`);
    await page.getByRole("heading", { level: 1, name: h1 }).waitFor(); await loaded(page);
    if (zoom === 2) await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    await page.waitForTimeout(150);
    await measure(page, `${name}-${w}${zoom === 2 ? "@200%" : ""}`, `${name}-${w}${zoom === 2 ? "-200" : ""}`);
  }
}
const onConsole = (m: { type(): string; text(): string }) =>
  m.type() === "error" && !m.text().includes("caret-color") && !m.text().includes("status of 404") && (report.console as string[]).push(m.text().slice(0, 200));

const browser = await chromium.launch();
let page: Page | null = null;
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": "203.0.113.91" } });
  const p = (await ctx.newPage()) as Page;
  page = p;
  p.on("console", onConsole);
  await p.goto(`${BASE}/masuk`);
  await p.getByLabel("Email").fill(seed.email);
  await p.getByLabel("Kata sandi").fill(seed.password);
  await p.getByRole("button", { name: "Masuk" }).click();
  await p.waitForURL(new RegExp(`^${BASE}/(?!masuk)[^?#]`)); // the landing page, past "/" (its streamed redirect must not overtake the next goto; HYG-AUDIT-70)
  const main = () => p.locator("main:visible");
  const section = (id: string) => p.locator(`main:visible section#${id}`);

  // Initial board: Dewi called (in treatment), Maya folded under Selesai, nobody waiting.
  await p.goto(`${BASE}/antrean?aksi=datang`);
  await p.getByRole("heading", { level: 1, name: "Antrean" }).waitFor(); await loaded(p);
  flow.push(["called patient (in treatment) is under Sedang dilayani with the time her care began, not the room she was called to (GAPS N02)", (await section("dilayani").innerText()).includes(seed.dewi.name) && /Bersama petugas sejak \d{2}[.:]\d{2}/.test(await section("dilayani").innerText()) && !(await section("dilayani").innerText()).includes("Ruang Periksa 1")]);
  flow.push(["no Menunggu section before the check-in", (await section("menunggu").count()) === 0]);
  flow.push(["the closed visit is folded under Selesai (1)", (await p.locator("main:visible details#selesai summary").innerText()).trim() === "Selesai (1)"]);
  await layouts(p, "/antrean", "Antrean", "board-before");

  // 1. Check-in by keyboard: ?aksi=datang focuses the search field.
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.goto(`${BASE}/antrean?aksi=datang`);
  await p.getByRole("heading", { level: 1, name: "Antrean" }).waitFor(); await loaded(p);
  await p.waitForTimeout(200);
  flow.push(["?aksi=datang lands with the search field focused", (await active(p)).split("|")[2] === "q"]);
  await p.keyboard.type("Sari");
  await p.keyboard.press("Enter");
  const register = main().getByRole("button", { name: "Daftarkan Kunjungan" });
  await register.first().waitFor();
  flow.push(["Enter searches: one match, Sari Datang", (await p.locator("main:visible ul[aria-label='Hasil pencarian'] li").count()) === 1 && (await p.locator("main:visible ul[aria-label='Hasil pencarian']").innerText()).includes(seed.sari.name)]);
  await p.keyboard.press("Tab"); // Cari
  await p.keyboard.press("Tab"); // Keperluan (GAPS N02), optional
  flow.push(["Keperluan stands between the search and the matches, not filled in", (await main().getByText("Keperluan (boleh dikosongkan)").count()) === 1 && (await active(p)).startsWith("button|Tidak diisi")]);
  await p.keyboard.press("Tab"); // Daftarkan Kunjungan
  flow.push(["Tab reaches Daftarkan Kunjungan after Cari", (await active(p)).startsWith("button|Daftarkan Kunjungan")]);
  await p.keyboard.press("Enter");
  const issued = main().getByText(/^Nomor antrean \S+/);
  await issued.waitFor();
  const sariNumber = (await issued.innerText()).replace("Nomor antrean", "").trim();
  flow.push(["Enter checks her in: the new number is announced (role=status)", (await issued.getAttribute("role")) === "status" && /^\S+$/.test(sariNumber)]);
  await p.reload();
  await p.getByRole("heading", { level: 2, name: "Menunggu (1)" }).waitFor();
  const waiting = await section("menunggu").innerText();
  flow.push(["she is under Menunggu (1) with her number and status", waiting.includes(seed.sari.name) && waiting.includes(sariNumber) && waiting.includes("Menunggu")]);
  // GAPS N02: Dewi was called before her examination started, so she is being served: neither waiting nor called, and Lewati is gone.
  const served = await section("dilayani").innerText();
  flow.push(["Dewi, in treatment, is under Sedang dilayani (1) without Lewati", served.includes("Sedang dilayani (1)") && served.includes(seed.dewi.name) && !served.includes("Lewati")]);
  await layouts(p, "/antrean", "Antrean", "board-waiting");

  // 2. Call by keyboard: room select with the arrow keys, then Panggil.
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.goto(`${BASE}/antrean`);
  await p.getByRole("heading", { level: 2, name: "Menunggu (1)" }).waitFor();
  const callForm = p.locator(`main:visible form[aria-label='Panggil ${sariNumber} ${seed.sari.name}']`);
  flow.push(["the board's live region is mounted and empty before the call", await p.evaluate(() => {
    const r = document.querySelector("main p[role=status][aria-live=polite]");
    (window as unknown as { __region?: Element | null }).__region = r;
    return Boolean(r) && (r!.textContent ?? "") === "";
  })]);
  const roomSelect = callForm.getByRole("combobox");
  await roomSelect.focus();
  await p.keyboard.press("Enter");
  await p.getByRole("option", { name: "Tindakan 2" }).waitFor(); // the field says Ruang already: the choices leave the word out
  // Radix moves the highlight to the selected item a frame after opening: step down until Ruang Tindakan 2 is highlighted.
  const highlighted = () => p.evaluate(() => document.querySelector("[role=option][data-highlighted]")?.textContent?.trim() ?? "");
  for (let i = 0; i < 4 && !(await highlighted()).includes("Tindakan 2"); i++) {
    await p.waitForTimeout(100);
    if (!(await highlighted()).includes("Tindakan 2")) await p.keyboard.press("ArrowDown");
  }
  await p.keyboard.press("Enter");
  await p.waitForTimeout(150);
  flow.push(["arrow keys + Enter pick Ruang Tindakan 2 and return focus to the select", (await roomSelect.innerText()).includes("Tindakan 2") && (await active(p)).startsWith("button|")]);
  await p.keyboard.press("Tab");
  flow.push(["Tab moves on to Panggil", (await active(p)).startsWith("button|Panggil")]);
  await p.keyboard.press("Enter");
  const result = section("menunggu").locator("[data-work-step] [data-variant=said]");
  await result.waitFor({ timeout: 15_000 });
  // APPLE-LAYER.md 3.1: the row that is worked on keeps its place; it goes to Dipanggil with the next load.
  flow.push(["Enter calls her: the result Dipanggil stands where the button was, the row keeps its place", (await result.innerText()).includes("Dipanggil") && (await section("menunggu").innerText()).includes(seed.sari.name)]);
  // GAP-14 round 2: the answer lives in the board's one live region (Announcement), which stayed mounted across the refresh:
  // it holds the call, and it is the same element as before the call.
  const said = `Nomor ${sariNumber} ${seed.sari.name} dipanggil ke Ruang Tindakan 2.`;
  await main().getByRole("status").filter({ hasText: said }).first().waitFor({ timeout: 10_000 }).catch(() => {});
  flow.push(["the call is announced in the board's live region", (await main().getByRole("status").filter({ hasText: said }).count()) === 1]);
  flow.push(["the live region is the element that was mounted before the call (not re-created)", await p.evaluate(() => (window as unknown as { __region?: Element }).__region === document.querySelector("main p[role=status][aria-live=polite]"))]);
  await p.reload();
  await p.getByRole("heading", { level: 2, name: "Dipanggil (1)" }).waitFor();
  const calledText = await section("dipanggil").innerText();
  flow.push(["she moves under Dipanggil (1) with Ruang Tindakan 2 and the call time in WIB", calledText.includes(seed.sari.name) && /Dipanggil ke Ruang Tindakan 2 oleh .+, \d{2}[.:]\d{2}/.test(calledText)]);
  flow.push(["no Menunggu section is left", (await section("menunggu").count()) === 0]);
  flow.push(["her action becomes Panggil Ulang", (await p.locator(`main:visible form[aria-label='Panggil ${sariNumber} ${seed.sari.name}']`).getByRole("button", { name: "Panggil Ulang" }).count()) === 1]);
  // HYG-AUDIT-88 (UIA-03): Panggil Ulang starts on the room she was called to, not on the first room (Ruang Periksa 1). The trigger
  // shows the picked room's name only after hydration (Radix fills SelectValue from the item text on the client), so wait for it.
  const recallRoom = p.locator(`main:visible form[aria-label='Panggil ${sariNumber} ${seed.sari.name}']`).getByRole("combobox");
  await recallRoom.filter({ hasText: "Tindakan 2" }).waitFor({ timeout: 10_000 }).catch(() => {});
  const recallShown = (await recallRoom.innerText()).trim();
  flow.push(["her Panggil Ulang starts on Ruang Tindakan 2, where she was called", recallShown.includes("Tindakan 2") && !recallShown.includes("Periksa 1")]);
  if (!recallShown.includes("Tindakan 2")) flow.push(["her Panggil Ulang room (detail)", { shown: recallShown }]);
  await layouts(p, "/antrean", "Antrean", "board-called");

  // 3. In treatment: Hari Ini names Tindakan as Dewi's current step.
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.goto(`${BASE}/hari-ini`);
  await p.getByRole("heading", { level: 1, name: "Hari Ini" }).waitFor(); await loaded(p);
  const dewiRow = p.locator("main:visible li").filter({ hasText: seed.dewi.name });
  const dewiText = await dewiRow.first().innerText();
  flow.push(["Hari Ini: Dewi's Tindakan step is in progress (started through treatment_start)", dewiText.includes("Tindakan, langkah 8 dari 10") && dewiText.includes("Tindakan belum selesai")]);
  // The line under the name opens what stands behind it: when she came and the ten steps (one visit open at a time).
  await dewiRow.first().getByRole("button", { name: /^Jalur kunjungan Dewi/ }).click();
  await dewiRow.first().locator("[data-slot=visit-more]").waitFor();
  flow.push(["Hari Ini: opened, her track marks step 8, Tindakan", /Langkah 8 dari 10: Tindakan/.test(await dewiRow.first().innerText())]);
  // Recorded: the step the track names as current (an earlier step in progress, e.g. Bayar, comes first by design).
  flow.push(["Hari Ini: Dewi's current step", (await dewiRow.first().locator("li[aria-current=step]").innerText().catch(() => "")).replace(/\s+/g, " ").trim()]);
  const sariRow = p.locator("main:visible li").filter({ hasText: seed.sari.name }).first();
  await sariRow.getByRole("button", { name: /^Jalur kunjungan Sari/ }).click();
  await sariRow.locator("[data-slot=visit-more]").waitFor();
  flow.push(["Hari Ini: Sari is open as a walk-in", (await sariRow.innerText()).includes("Datang tanpa janji")]);
  await layouts(p, "/hari-ini", "Hari Ini", "hari-ini");

  // 4. Selesai opens by keyboard.
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto(`${BASE}/antrean`);
  await p.getByRole("heading", { level: 1, name: "Antrean" }).waitFor(); await loaded(p);
  const summary = p.locator("main:visible details#selesai summary");
  await summary.focus();
  await p.keyboard.press("Enter");
  await p.waitForTimeout(150);
  const open = await p.evaluate(() => (document.querySelector("main details#selesai") as HTMLDetailsElement | null)?.open ?? false);
  const doneText = await p.locator("main:visible details#selesai").innerText();
  flow.push(["Enter on Selesai (1) opens it: Maya with her number", open && doneText.includes(seed.maya.name) && doneText.includes(seed.maya.number)]);
  await measure(p, "board-selesai-open-390", "board-selesai-open-390");
  await ctx.close();
} catch (e) {
  report.error = String(e).split("\n").slice(0, 3).join(" ");
  if (page) {
    report.failedAt = page.url();
    await page.screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => {});
  }
} finally {
  await browser.close();
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
}
const bad = flow.filter(([, ok]) => ok === false); // numbers are recorded values (the runner's rule)
console.log(JSON.stringify({ flows: flow.length, bad, error: report.error ?? null, console: report.console }, null, 2));
if (report.error || bad.length || (report.console as string[]).length) process.exit(1);
}
