// HYG-AUDIT-44 browser evidence (PR-23, PR-44, DEC-099 (2); migration 0182) at 390/820/1180/1440 and 200 % text: on Profil Pasien the
// manager of the active branch sees "BC Pembimbing" with the plan's current guiding BC and Ganti BC Pembimbing; the form offers the
// other BCs of the branch (BC pengganti) and a required Alasan; sending without Alasan shows the refusal and keeps the form; with a
// reason the question names both BCs, "Ya" sends it and the plan shows the pending replacement (no form while it waits). The owner
// approves it in Persetujuan and the manager then reads the new BC as active. FO/cashier, BC and doctor see no BC Pembimbing section
// on the same patient; the BC's Pendampingan card names the current BC and tells the BC to ask the manager. No console error.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/bc-pendamping.spec.ts out-dir
// Seed: tests/ui/seeds/bc-pendamping.seed.ts — run: pnpm ui:run tests/ui/bc-pendamping.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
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
  password: string; people: Record<string, { email: string; staffId: string }>; patient: string; visit: string; plan: string;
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
  waitFor(o?: object): Promise<void>; click(): Promise<void>; fill(v: string): Promise<void>; innerText(): Promise<string>; textContent(): Promise<string | null>; count(): Promise<number>;
  getByText(t: string | RegExp, o?: { exact?: boolean }): Locator; getAttribute(n: string): Promise<string | null>; evaluateAll<T>(f: (e: Element[]) => T): Promise<T>;
};
type Page = {
  goto(u: string): Promise<unknown>; waitForURL(u: string | RegExp): Promise<void>; waitForTimeout(ms: number): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void>;
  getByLabel(t: string, o?: { exact?: boolean }): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string | RegExp, o?: { exact?: boolean }): Locator; locator(s: string): Locator;
  evaluate<T>(f: () => T): Promise<T>; url(): string; screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>;
  addStyleTag(o: { content: string }): Promise<unknown>; on(e: "console", f: (m: { type(): string; text(): string }) => void): void;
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
  (report.layout as Record<string, unknown>)[key] = await page.evaluate(() => ({
    overflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth),
    // Text squeezed to a sliver: more than three lines in under four characters of width (HYG-AUDIT-70).
    squeezed: [...document.querySelectorAll("main dd, main p, main span")].filter((e) => {
      const r = e.getBoundingClientRect();
      const cs = getComputedStyle(e);
      const em = parseFloat(cs.fontSize);
      const lh = parseFloat(cs.lineHeight) || em * 1.2;
      return !e.classList.contains("sr-only") && cs.display !== "inline" && r.width > 0 && r.width < 4 * em && r.height > 3 * lh && (e.textContent ?? "").trim().length > 4;
    }).map((e) => `${e.tagName}.${(e.className || "").toString().slice(0, 30)}:${(e.textContent || "").trim().slice(0, 30)}`),
    wide: [...document.querySelectorAll("main *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 3).map((e) => `${e.tagName}.${(e.className || "").toString().slice(0, 40)}:${(e.textContent || "").slice(0, 30)}@${Math.round(e.getBoundingClientRect().left)}-${Math.round(e.getBoundingClientRect().right)}/${innerWidth}`),
  }));
  Object.assign((report.layout as Record<string, object>)[key], await targets(page));
  if (shot) await page.screenshot({ path: `${OUT}/${shot}.png`, fullPage: true });
}
const onConsole = (m: { type(): string; text(): string }) =>
  m.type() === "error" && !m.text().includes("caret-color") && !m.text().includes("status of 404") && (report.console as string[]).push(m.text().slice(0, 200));

const browser = await chromium.launch();
let current: Page | null = null;
try {
  const ctxOf = (ip: string) => browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": ip } });
  const open = async (who: string, ip: string, totpRole = false) => {
    const c = await ctxOf(ip);
    const p: Page = await c.newPage();
    current = p;
    p.on("console", onConsole);
    await signIn(p, seed.people[who].email, totpRole);
    return { c, p };
  };
  const PROFILE = `/pasien/${seed.patient}`;
  const section = (p: Page) => p.getByRole("region", { name: "BC Pembimbing" });
  const sectionText = (p: Page) => section(p).innerText();
  const profile = async (p: Page) => {
    await p.goto(`${BASE}${PROFILE}`);
    await p.getByRole("heading", { name: "Rina Pendamping", level: 1 }).waitFor();
  };
  const form = (p: Page) => p.getByRole("form", { name: "Ganti BC Pembimbing Program Jerawat" });
  const openForm = async (p: Page) => {
    await section(p).getByRole("button", { name: "Ganti BC Pembimbing" }).click();
    await form(p).waitFor();
  };
  const REASON_ERR = "Tulis alasan penggantian (3 sampai 500 huruf).";
  // Profile at a width (and 200 % text), optionally with a prepared state, measured and shot.
  const at = async (p: Page, w: number, zoom: 1 | 2, name: string, prep?: () => Promise<void>) => {
    await p.setViewportSize({ width: w, height: 900 });
    await profile(p);
    await section(p).waitFor();
    if (prep) await prep();
    if (zoom === 2) await p.addStyleTag({ content: "html { font-size: 200% !important; }" });
    await p.waitForTimeout(150);
    const shoot = (zoom === 1 && (w === 390 || w === 1440)) || (zoom === 2 && w === 390);
    await measure(p, `${name}-${w}${zoom === 2 ? "@200%" : ""}`, shoot ? `${name}-${w}${zoom === 2 ? "-200" : ""}` : undefined);
  };

  // Manager of the branch: the section, the form, the refusal without Alasan, at every width and 200 %.
  const mgr = await open("mgr", "203.0.113.141", true);
  await profile(mgr.p);
  await section(mgr.p).waitFor();
  const s0 = await sectionText(mgr.p);
  flow.push(["manager: BC Pembimbing section names the plan and its current BC", s0.includes("Program Jerawat") && s0.includes("BC Pembimbing: Ayu BC")]);
  flow.push(["manager: Ganti BC Pembimbing is offered", (await section(mgr.p).getByRole("button", { name: "Ganti BC Pembimbing" }).count()) === 1]);
  for (const w of [390, 820, 1180, 1440]) {
    for (const zoom of [1, 2] as const) {
      await at(mgr.p, w, zoom, "bagian");
      await at(mgr.p, w, zoom, "formulir", () => openForm(mgr.p));
      // Without Alasan the press posts at once (no question) and the refusal shows inside the still-open form.
      await at(mgr.p, w, zoom, "tanpa-alasan", async () => {
        await openForm(mgr.p);
        await form(mgr.p).getByRole("button", { name: "Ajukan Penggantian" }).click();
        await form(mgr.p).getByText(REASON_ERR).waitFor();
      });
      if (zoom === 1) {
        flow.push([`manager@${w}: missing Alasan shows "${REASON_ERR}" and keeps the form`, (await form(mgr.p).count()) === 1
          && (await form(mgr.p).getByRole("button", { name: "Ajukan Penggantian" }).count()) === 1]);
      }
    }
  }
  // The choice: the branch's other BCs only (the current one is not offered).
  await mgr.p.setViewportSize({ width: 390, height: 900 });
  await profile(mgr.p);
  await openForm(mgr.p);
  const trigger = form(mgr.p).getByLabel("BC pengganti");
  await trigger.click();
  await mgr.p.locator('[role="option"]').first().waitFor({ state: "visible" });
  const opts = await mgr.p.getByRole("option").evaluateAll((es: Element[]) => es.map((e) => (e.textContent ?? "").trim()));
  flow.push(["BC pengganti lists the other BCs of the branch, not the current one", opts.includes("Rani BC") && opts.includes("Sinta BC") && !opts.includes("Ayu BC")]);
  await mgr.p.screenshot({ path: `${OUT}/pilih-bc-390.png` }); // the sheet is open: the viewport only (a full-page shot re-anchors it)
  await mgr.p.getByRole("option", { name: "Rani BC", exact: true }).click();
  await form(mgr.p).getByLabel("Alasan").fill("Pasien meminta didampingi BC lain");
  await form(mgr.p).getByRole("button", { name: "Ajukan Penggantian" }).click();
  const q = await form(mgr.p).getByRole("alert").innerText();
  flow.push(["the confirm step names the plan and both BCs", q.includes("Ganti BC Pembimbing Program Jerawat dari Ayu BC ke Rani BC?")]);
  await measure(mgr.p, "konfirmasi-390", "konfirmasi-390");
  await form(mgr.p).getByRole("button", { name: "Ya, Ajukan Penggantian" }).click();
  await section(mgr.p).getByText("Penggantian BC Pembimbing diajukan. Menunggu persetujuan di Persetujuan.").waitFor();
  await section(mgr.p).getByText("Menunggu persetujuan:").waitFor();
  const s1 = await sectionText(mgr.p);
  flow.push(["after Ya: the pending replacement shows next to the current BC", s1.includes("BC Pembimbing: Ayu BC") && s1.includes("penggantian ke Rani BC")]);
  flow.push(["while it waits: no Ganti BC Pembimbing", (await section(mgr.p).getByRole("button", { name: "Ganti BC Pembimbing" }).count()) === 0]);
  await measure(mgr.p, "diajukan-390", "diajukan-390");
  for (const w of [390, 820, 1180, 1440]) for (const zoom of [1, 2] as const) await at(mgr.p, w, zoom, "menunggu");
  await mgr.p.setViewportSize({ width: 1440, height: 900 });

  // Owner: approves it in Persetujuan (requester ≠ approver); the manager then reads Rani as the active BC.
  const own = await open("own", "203.0.113.142", true);
  await own.p.goto(`${BASE}/persetujuan`);
  await own.p.getByRole("heading", { level: 1 }).waitFor(); await loaded(own.p);
  const row = own.p.locator("main:visible a[href^='/persetujuan/']").filter({ visible: true }).first();
  await row.waitFor();
  flow.push(["owner: the request is in Persetujuan as Koreksi atribusi staf", /Koreksi atribusi staf/.test(await own.p.locator("main:visible").innerText())]);
  await own.p.goto(`${BASE}${(await row.getAttribute("href"))!}`);
  await own.p.getByRole("heading", { level: 1 }).waitFor(); await loaded(own.p);
  flow.push(["owner: the detail carries the manager's reason", (await own.p.locator("main:visible").innerText()).includes("Pasien meminta didampingi BC lain")]);
  await own.p.getByRole("button", { name: "Setujui" }).first().click();
  await own.p.getByText(/Disetujui oleh/).first().waitFor();
  flow.push(["owner approves in Persetujuan", true]);
  await own.p.screenshot({ path: `${OUT}/persetujuan-disetujui-1440.png`, fullPage: true });
  await own.c.close();
  await profile(mgr.p);
  const s2 = await sectionText(mgr.p);
  flow.push(["after approval: Rani BC is the active BC, nothing pending", s2.includes("BC Pembimbing: Rani BC") && !s2.includes("Menunggu persetujuan")]);
  await mgr.p.screenshot({ path: `${OUT}/setelah-disetujui-1440.png`, fullPage: true });
  await mgr.c.close();

  // FO/cashier, BC, doctor: the same profile has no BC Pembimbing section.
  for (const [who, ip, totpRole] of [["fo", "203.0.113.143", false], ["bc", "203.0.113.144", false], ["doc", "203.0.113.145", true]] as const) {
    const x = await open(who, ip, totpRole);
    await profile(x.p);
    await x.p.getByRole("heading", { level: 2 }).first().waitFor();
    flow.push([`${who}: no BC Pembimbing section on the profile`, (await section(x.p).count()) === 0 && (await x.p.locator("main:visible #bc-pendamping").count()) === 0
      && (await x.p.getByRole("button", { name: "Ganti BC Pembimbing" }).count()) === 0]);
    await x.p.screenshot({ path: `${OUT}/profil-${who}-1440.png`, fullPage: true });
    if (who === "bc") {
      // Pendampingan: the BC's card names the current BC and sends a replacement to the manager.
      await x.p.goto(`${BASE}/pendampingan/${seed.visit}`);
      await x.p.getByRole("heading", { name: "Rina Pendamping", level: 1 }).waitFor();
      const card = await x.p.getByRole("region", { name: "BC Pembimbing" }).innerText();
      flow.push(["BC Pendampingan card: current BC and ask the manager", card.includes("BC Pembimbing: Rani BC")
        && card.includes("Bila BC Pembimbing perlu diganti, minta manajer cabang. Manajer mengajukannya dari Profil Pasien › BC Pembimbing.")]);
      await x.p.setViewportSize({ width: 390, height: 900 });
      await x.p.goto(`${BASE}/pendampingan/${seed.visit}`);
      await x.p.getByRole("heading", { name: "Rina Pendamping", level: 1 }).waitFor();
      await measure(x.p, "pendampingan-bc-390", "pendampingan-bc-390");
    }
    await x.c.close();
  }
} catch (e) {
  report.error = String(e).slice(0, 2500);
  if (current) await (current as Page).screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => undefined);
} finally {
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  await browser.close();
}
}
