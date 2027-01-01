// The drawer question in the browser (KAS-01, KAS-02, 0677) at 390/820/1440, each at 100% and at 200% text. Buka Kasir offers the own drawer that was counted and is not divided yet beside another
// drawer; Kasir asks the same at a payment in cash, and at a payment by card when the shift it opens would pass a drawer over ("Shift Anda memakai laci
// mana?"); an unanswered question books nothing. The receipt names a float that comes into a shift that was open already. A
// shift that goes on with a drawer that is not divided yet says so on the receipt, on its page and above the count, with the way to divide it. Isi Saldo, DP and a
// debt of another branch ask the same, and the drawer that was named holds the money. Afterwards every form for cash shows that drawer before the press, and Ganti Laci
// takes it off. A debt at /piutang/[id] asks the same, also seen at 1180. No console error.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/laci-kasir.spec.ts out-dir
// Seed: tests/ui/seeds/laci-kasir.seed.ts — run: pnpm ui:run tests/ui/laci-kasir.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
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
const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; people: Record<string, { email: string }>; bills: Record<string, string>; patient: string; debt: string };
mkdirSync(OUT, { recursive: true });
const report: Record<string, unknown> = { layout: {}, flow: [], console: [] };
const check = (name: string, pass: boolean, seen?: string) => (report.flow as [string, unknown][]).push([name, pass || seen === undefined ? pass : { pass, seen }]);
type Locator = {
  first(): Locator; filter(o: object): Locator; getByRole(r: string, o?: object): Locator; getByLabel(t: string | RegExp, o?: object): Locator; getByText(t: string | RegExp, o?: object): Locator;
  waitFor(o?: object): Promise<void>; click(): Promise<void>; fill(v: string): Promise<void>; check(): Promise<void>; innerText(): Promise<string>; allInnerTexts(): Promise<string[]>; count(): Promise<number>; scrollIntoViewIfNeeded(): Promise<void>;
  evaluateAll<T>(f: (e: Element[]) => T): Promise<T>; evaluate<T>(f: (e: Element) => T): Promise<T>;
};
type Page = {
  goto(u: string): Promise<unknown>; url(): string; getByText(t: string | RegExp, o?: object): Locator; waitForURL(u: string | RegExp): Promise<void>; waitForTimeout(ms: number): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void>;
  getByLabel(t: string | RegExp, o?: object): Locator; getByRole(r: string, o?: object): Locator; locator(s: string): Locator; evaluate<T, A = undefined>(f: (a: A) => T, a?: A): Promise<T>; keyboard: { press(k: string): Promise<void> };
  screenshot(o: object): Promise<unknown>; on(e: "console", f: (m: { type(): string; text(): string }) => void): void;
};
const browser = await chromium.launch();
let current: Page | null = null;
let ip = 240;
async function open(key: string): Promise<Page> {
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": `203.0.113.${ip++}` } });
  const p: Page = await c.newPage();
  current = p;
  p.on("console", (m) => { if (m.type() === "error" && !m.text().includes("caret-color")) (report.console as string[]).push(`${key}: ${m.text().slice(0, 200)}`); });
  await p.goto(`${BASE}/masuk`);
  await p.getByLabel("Email").fill(seed.people[key].email);
  await p.getByLabel("Kata sandi").fill(seed.password);
  await p.getByRole("button", { name: "Masuk" }).click();
  await p.waitForURL(new RegExp(`^${BASE}/(?!masuk)[^?#]`));
  return p;
}
/** The page as it stands, an answer of the server included, at each width: a reload would lose the question. `part`: what the picture is about. */
async function at(page: Page, name: string, part: Locator, open?: { field: Locator; shut: () => Promise<void> }, widths = [390, 820, 1440]) {
  for (const [w, zoom] of widths.flatMap((x) => [[x, 100], [x, 200]])) {
    const big = zoom === 200 ? "-200" : "";
    await page.evaluate((z) => document.documentElement.style.setProperty("font-size", z === 200 ? "200%" : "", "important"), zoom);
    await page.setViewportSize({ width: w, height: 900 });
    await page.waitForTimeout(400);
    if (open) { await open.field.click(); await page.locator('[role="option"]').filter({ visible: true }).first().waitFor(); }
    else await part.evaluate((e) => e.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(400);
    // Words that do not fit the box they are written in, in the part this picture is about (in an open list: its rows).
    const cut = await (open ? page.locator('[role="option"]').filter({ visible: true }) : part).evaluateAll((all) => all.flatMap((e) => [e, ...e.querySelectorAll("*")])
      .filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()) && !e.className.toString().includes("sr-only") && getComputedStyle(e).display !== "inline" && e.scrollWidth > e.clientWidth + 1).map((e) => `${e.tagName}: ${e.textContent!.trim().slice(0, 60)}`));
    (report.layout as Record<string, unknown>)[`${name}-${w}${big}`] = { overflowX: await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth)), squeezed: cut, ...(await targets(page as never)) };
    await page.screenshot({ path: `${OUT}/${name}-${w}${big}.png` });
    if (open) await open.shut();
    else if (!big) await page.screenshot({ path: `${OUT}/${name}-${w}-utuh.png`, fullPage: true });
  }
  await page.evaluate(() => document.documentElement.style.removeProperty("font-size"));
}
const PAST = "Uang tunai dari pembayaran tadi ada di laci Sari Kasir.";
const CLOCK = /, \d\d\.\d\d,/g; // the time of the day the seed ran
/** The own drawers of Rina and of Tika, in the order they are offered. */
const OWN = ["Laci saya yang belum dibagi, T, Rp200.000", "Laci saya, T, Rp300.000", "Laci lain dengan uang terpisah"];
const labels = async (f: Locator) => (await f.getByRole("radio").evaluateAll((all) => all.map((e) => e.closest("label")!.querySelector("span > span")!.textContent!))).map((x) => x.replace(CLOCK, ", T,"));
async function billOf(p: Page, id: string): Promise<Locator> {
  await p.goto(`${BASE}/kasir/${id}`);
  await p.getByRole("heading", { name: /^INV-KMG-/, level: 1 }).waitFor(); await loaded(p);
  return p.getByRole("form", { name: "Terima pembayaran" });
}
try {
  // Buka Kasir
  const t = await open("tika");
  await t.goto(`${BASE}/kasir/tutup`);
  const buka = t.getByRole("form", { name: "Buka kasir" });
  await buka.waitFor(); await loaded(t);
  const field = buka.getByLabel("Laci yang dipakai");
  const shown = t.locator('[role="option"]').filter({ visible: true });
  await field.click(); await shown.first().waitFor();
  const offered = (await shown.allInnerTexts()).map((x) => x.trim().replace(CLOCK, ", T,"));
  check("Buka Kasir offers the own drawer that is not divided yet beside another drawer", offered.slice(-3).join("|") === OWN.join("|"), offered.join(" | "));
  const undivided = (await shown.filter({ hasText: /^\s*Laci saya yang belum dibagi/ }).evaluateAll((all) => all[0].getAttribute("data-option-value")))!; // names the closed shift
  const shut = async () => { await t.keyboard.press("Escape"); await shown.first().waitFor({ state: "hidden" }); };
  await shut();
  await at(t, "buka-pilihan", buka, { field, shut });
  await pickOption(field, undivided);
  check("the chosen own drawer says what was counted in it and asks to count again", /Hitungan terakhir Anda Rp200\.000\. Hitung dulu/.test(await buka.innerText()), await buka.innerText());
  await at(t, "buka-terpilih", buka);
  await buka.getByLabel("Modal awal (Rp)").fill("200.000");
  await buka.getByRole("button", { name: "Buka Kasir" }).click();
  await t.waitForURL(/\/kasir\/tutup\/[0-9a-f-]{36}$/);
  await t.getByRole("form", { name: "Tutup kasir" }).waitFor();
  check("the shift opens with Rp200.000", /Modal awal\s+Rp200\.000/.test(await t.locator("main:visible").innerText()));

  // Kasir, in cash: the question is left unanswered
  const r = await open("rina");
  let f = await billOf(r, seed.bills.cash);
  await f.getByRole("button", { name: "Terima Rp200.000" }).click();
  const cash = f.getByRole("group", { name: "Uang tunai ini masuk ke laci mana?" });
  await cash.waitFor();
  const inCash = await labels(cash);
  check("in cash: the own drawer that is not divided yet stands beside another drawer", inCash.join("|") === ["Laci Sari Kasir (saya membantu)", "Laci Tika Kasir (saya membantu)", ...OWN].join("|"), inCash.join(" | "));
  await at(r, "tunai", cash);
  await r.waitForTimeout(600); // one place pressed twice within 450 ms is one press (components/ui/layer-press.ts)
  await f.getByRole("button", { name: "Terima Rp200.000" }).click();
  await f.getByText("Pilih laci dulu.").first().waitFor();
  check("unanswered: nothing is booked", (await f.getByRole("button", { name: "Terima Rp200.000" }).count()) === 1);

  // Kasir, by card: no cash comes in, but the shift it opens would pass a drawer over
  f = await billOf(r, seed.bills.card);
  await f.getByRole("group", { name: "Metode bayar 1" }).getByRole("button", { name: "EDC" }).click();
  await f.getByLabel("Bank").first().fill("BCA");
  await f.getByRole("button", { name: "Terima Rp300.000" }).click();
  const card = f.getByRole("group", { name: "Shift Anda memakai laci mana?" });
  await card.waitFor();
  const byCard = await labels(card);
  check("by card: the same drawers, no colleague to help", byCard.join("|") === OWN.join("|"), byCard.join(" | "));
  await at(r, "tanpa-tunai", card);
  // the same bill, now in cash after all: the short list is gone and the full one is asked
  await card.getByRole("radio", { name: /^Laci saya yang belum dibagi/ }).check();
  await f.getByRole("group", { name: "Metode bayar 1" }).getByRole("button", { name: "Tunai" }).click();
  await card.waitFor({ state: "hidden" });
  await r.waitForTimeout(600);
  await f.getByRole("button", { name: "Terima Rp300.000" }).click();
  const turned = f.getByRole("group", { name: "Uang tunai ini masuk ke laci mana?" });
  await turned.waitFor();
  const inFull = await labels(turned);
  check("from card to cash: asked again with the drawers of colleagues, nothing chosen", inFull.length === 5 && inFull[0].startsWith("Laci Sari Kasir") && (await turned.getByRole("radio", { checked: true }).count()) === 0 && (await f.getByText("Pilih laci dulu.").count()) > 0, inFull.join(" | "));
  await at(r, "tunai-setelah-kartu", turned);
  f = await billOf(r, seed.bills.card);
  await f.getByRole("group", { name: "Metode bayar 1" }).getByRole("button", { name: "EDC" }).click();
  await f.getByLabel("Bank").first().fill("BCA");
  await f.getByRole("button", { name: "Terima Rp300.000" }).click();
  await card.waitFor();
  await card.getByRole("radio", { name: /^Laci saya yang belum dibagi/ }).check();
  await f.getByRole("button", { name: "Terima Rp300.000" }).click();
  const paid = r.getByRole("region", { name: "Pembayaran diterima" });
  await paid.waitFor();
  const BEFORE = "Shift ini melanjutkan laci Anda yang belum dibagi, hitungan terakhir Rp200.000. Bagi uangnya dulu, baru hitung laci yang sekarang.";
  const told = await paid.innerText();
  check("the receipt names the drawer that is not divided and its last count, not an opening amount of nothing", told.includes(BEFORE) && !told.includes("modal awal") && (await paid.getByRole("link", { name: "Bagi Uang" }).count()) === 1, told);
  await at(r, "tanpa-tunai-struk", paid);
  await paid.getByRole("link", { name: "Lihat Shift" }).click();
  const closing = r.getByRole("form", { name: "Tutup kasir" });
  await closing.waitFor();
  const shift = r.url();
  await loaded(r);
  const card2 = r.locator("#hitung"), page1 = await r.locator("main:visible").innerText(), side = await card2.innerText();
  check("the page of the shift says it beside the opening amount", page1.split("melanjutkan laci Anda yang belum dibagi, hitungan terakhir Rp200.000").length === 3 && !/Modal awal\s+Rp0/.test(page1), page1.slice(0, 600));
  check("the closing form says it before the count is typed", side.includes(BEFORE) && side.indexOf(BEFORE) < side.indexOf("Uang tunai di laci (Rp)"), side);
  await at(r, "shift-belum-dibagi", card2);
  // the way out of the closing form; what stays in the drawer is told at the shift that goes on with it
  await card2.getByRole("link", { name: "Bagi Uang" }).click();
  await r.getByRole("form", { name: "Bagi uang shift" }).getByRole("button", { name: "Simpan Pembagian Uang" }).click();
  await r.getByText("Pembagian uang disimpan.").first().waitFor();
  await r.goto(shift);
  await r.getByRole("form", { name: "Tutup kasir" }).waitFor();
  const facts = await r.locator("main:visible").innerText();
  check("her shift goes on with the drawer she named", /Rp200\.000 tetap di laci dari shift sebelumnya/.test(facts) && !facts.includes("belum dibagi"), facts.slice(0, 600));
  await closing.getByLabel("Uang tunai di laci (Rp)").fill("200.000");
  await closing.getByRole("button", { name: "Tutup Kasir" }).click();
  await r.getByText("Hitungan dikirim. Kasir ditutup.").first().waitFor();
  check("divided first: the count of Rp200.000 shows no difference", /Tidak ada selisih/.test(await r.locator("main:visible").innerText()));

  // Sari's shift was open already: the float of Doni comes into it with her first cash
  const s = await open("sari");
  f = await billOf(s, seed.bills.joined);
  await f.getByRole("button", { name: "Terima Rp400.000" }).click();
  const joins = f.getByRole("group", { name: "Uang tunai ini masuk ke laci mana?" });
  await joins.waitFor();
  await joins.getByRole("radio", { name: /^Ditinggalkan Doni/ }).check();
  await s.waitForTimeout(600);
  await f.getByRole("button", { name: "Terima Rp400.000" }).click();
  const receipt = s.getByRole("region", { name: "Pembayaran diterima" });
  await receipt.waitFor();
  const words = await receipt.innerText();
  check("the receipt names the float that came into the open shift", words.includes("Shift Anda melanjutkan laci Doni Kasir dengan uang Rp500.000. Cocokkan uangnya di laci. Lihat Shift"), words);
  await at(s, "struk-gabung", receipt);
  await receipt.getByRole("link", { name: "Lihat Shift" }).click();
  await s.getByRole("form", { name: "Tutup kasir" }).waitFor();
  const helped = s.url();

  // the other doors, each in a browser that remembers nothing: Lia helps at Sari's drawer
  for (const [name, open1, press] of [
    ["isi-saldo", (p: Page) => p.getByRole("form", { name: "Isi saldo" }), /^Isi Saldo/],
    ["dp", (p: Page) => p.getByRole("form", { name: "Terima DP booking" }), /^Terima DP/],
    ["piutang-cabang-lain", (p: Page) => p.getByRole("form", { name: /^Terima pembayaran .* dari Cabang Menteng$/ }), /di Cabang Ini$/],
  ] as const) {
    const p = await open("lia");
    await p.goto(`${BASE}/kasir/paket-saldo/${seed.patient}`);
    const form = open1(p);
    await form.waitFor(); await loaded(p);
    if (name === "isi-saldo") await form.getByLabel("Jumlah").fill("100.000");
    await form.getByRole("button", { name: press }).click();
    const which = form.getByRole("group", { name: "Uang tunai ini masuk ke laci mana?" });
    await which.waitFor();
    const said = await labels(which);
    check(`${name}: the question appears`, said[0] === "Laci Sari Kasir (saya membantu)" && said.length > 1, said.join(" | "));
    await at(p, name, which);
    await which.getByRole("radio", { name: /^Laci Sari Kasir/ }).check();
    await p.waitForTimeout(600);
    await form.getByRole("button", { name: press }).click();
    if (name === "piutang-cabang-lain") await p.waitForURL(/\/kasir\/struk\//);
    else await p.getByText(/Uang tunai masuk ke laci Sari Kasir\./).first().waitFor();
    if (name === "isi-saldo") { // the page has three forms that take cash: they all show the drawer. Ganti Laci in ANOTHER one takes it off all, and the form that was paid in says only where that cash lies
      const shown = p.locator("main:visible").getByText("Uang tunai masuk ke laci Sari Kasir."), sent = p.locator('main:visible input[name="drawer"]');
      await loaded(p);
      const n1 = [await shown.count(), await sent.count()];
      const other = p.getByRole("form", { name: "Terima DP booking" });
      await other.getByRole("button", { name: "Ganti Laci" }).click();
      await other.getByText("Pembayaran tunai berikutnya akan ditanya lagi.").waitFor();
      for (let i = 0; i < 20 && (await shown.count()) > 0; i++) await p.waitForTimeout(100); // the page comes back with the answer, the form itself is at once
      check("Ganti Laci in one form takes the drawer off the others too", String(n1) === "3,3" && (await shown.count()) === 0 && (await sent.count()) === 0, `${n1} then ${await shown.count()},${await sent.count()}`);
      const left = await form.innerText();
      check("the form that was paid in tells its receipt as past and names no drawer for the next cash", left.includes(PAST) && !left.includes("masuk ke laci") && !left.includes("Ganti Laci"), left);
      await at(p, "isi-saldo-pembayaran-tadi", form.getByText(PAST));
    }
    await s.goto(helped);
    await s.getByRole("form", { name: "Tutup kasir" }).waitFor(); await loaded(s);
    const n = ["isi-saldo", "dp", "piutang-cabang-lain"].indexOf(name) + 1, seen = await s.locator("main:visible").innerText();
    check(`${name}: the money stands in the drawer that was named`, seen.includes(`Diterima Lia Kasir: ${n} pembayaran`), seen.slice(-900));
  }
  // Lia goes on in the browser that knows Sari's drawer: the form shows it before the press, and that is where the cash goes
  const l = current as unknown as Page;
  f = await billOf(l, seed.bills.cash);
  const SHOWN = "Uang tunai masuk ke laci Sari Kasir.";
  check("the bill shows whose drawer before the press", (await f.getByText(SHOWN).count()) === 1 && (await f.getByRole("button", { name: "Ganti Laci" }).count()) === 1, await f.innerText());
  await at(l, "tagihan-laci-teman", f.getByText(SHOWN).first());
  await f.getByRole("group", { name: "Metode bayar 1" }).getByRole("button", { name: "Transfer" }).click();
  check("without cash the bill says nothing of a drawer", (await f.getByText(SHOWN).count()) === 0);
  await f.getByRole("group", { name: "Metode bayar 1" }).getByRole("button", { name: "Tunai" }).click();
  await f.getByLabel("Dibayar tunai").fill("50.000");
  await l.waitForTimeout(600);
  await f.getByRole("button", { name: "Terima Rp50.000" }).click();
  const helps = l.getByRole("region", { name: "Pembayaran diterima" }), AGAIN = "Pembayaran tunai berikutnya akan ditanya lagi.";
  await helps.waitFor();
  check("not asked again: the receipt says where the cash lies, as past", (await helps.innerText()).includes(PAST) && !(await helps.innerText()).includes("Ganti Laci"), await helps.innerText());
  await at(l, "struk-laci-teman", helps.getByText(PAST));
  // the form for the rest shows the drawer again; after Ganti Laci it shows and posts nobody, and asks; the next receipt names its drawer
  await helps.getByRole("button", { name: "Terima Sisa" }).click();
  await f.getByText(SHOWN).waitFor();
  await f.getByRole("button", { name: "Ganti Laci" }).click();
  await f.getByText(AGAIN).waitFor();
  check("after Ganti Laci the form for the rest posts nobody", (await f.innerText()).includes(AGAIN) && !(await f.innerText()).includes(SHOWN) && (await l.locator('main:visible form[aria-label="Terima pembayaran"] input[name="drawer"]').count()) === 0, await f.innerText());
  await f.getByRole("group", { name: "Metode bayar 1" }).getByRole("button", { name: "Transfer" }).click();
  await f.getByRole("group", { name: "Metode bayar 1" }).getByRole("button", { name: "Tunai" }).click();
  check("cash, no cash, cash: the same words", (await f.innerText()).includes(AGAIN) && !(await f.innerText()).includes("masuk ke laci ."), await f.innerText());
  await l.waitForTimeout(600);
  await f.getByRole("button", { name: "Terima Rp150.000" }).click();
  await f.getByRole("radio", { name: /^Laci Sari Kasir/ }).check();
  await l.waitForTimeout(600);
  await f.getByRole("button", { name: "Terima Rp150.000" }).click();
  await helps.waitFor();
  check("the next receipt names its drawer", (await helps.innerText()).includes(PAST), await helps.innerText());
  await l.goto(`${BASE}/kasir/paket-saldo/${seed.patient}`);
  const fill = l.getByRole("form", { name: "Isi saldo" });
  await fill.waitFor(); await loaded(l);
  await fill.getByText(SHOWN).first().waitFor();
  await at(l, "isi-saldo-laci-teman", fill.getByText(SHOWN).first());
  await fill.getByRole("button", { name: "Ganti Laci" }).click();
  await fill.getByText("Pembayaran tunai berikutnya akan ditanya lagi.").first().waitFor();
  check("Ganti Laci takes it off the form", (await fill.getByText(SHOWN).count()) === 0);
  await at(l, "isi-saldo-ganti-laci", fill.getByText("Pembayaran tunai berikutnya akan ditanya lagi.").first());
  await fill.getByLabel("Jumlah").fill("100.000");
  await fill.getByRole("button", { name: /^Isi Saldo/ }).click();
  const again = fill.getByRole("group", { name: "Uang tunai ini masuk ke laci mana?" });
  await again.waitFor();
  check("after Ganti Laci the next cash is asked about, nothing chosen", (await again.getByRole("radio", { checked: true }).count()) === 0);

  // a debt of this branch, in a browser that remembers nothing
  const WIDE = [390, 820, 1180, 1440], took = async () => { await s.goto(helped); await s.getByRole("form", { name: "Tutup kasir" }).waitFor(); await loaded(s); return Number(/Diterima Lia Kasir: (\d+) pembayaran/.exec(await s.locator("main:visible").innerText())?.[1] ?? 0); };
  const n0 = await took(), d = await open("lia");
  await d.goto(`${BASE}/piutang/${seed.debt}`);
  const debt = d.getByRole("form", { name: "Terima pembayaran piutang" });
  await debt.waitFor(); await loaded(d);
  check("piutang: nothing is said of a drawer before it is asked", !(await debt.innerText()).includes("laci"), await debt.innerText());
  await debt.getByLabel(/^Jumlah/).fill("50.000");
  await debt.getByRole("button", { name: "Terima Rp50.000" }).click();
  const where = debt.getByRole("group", { name: "Uang tunai ini masuk ke laci mana?" });
  await where.waitFor();
  const given = await labels(where);
  check("piutang: the question appears, nothing chosen, the amount stays", given[0] === "Laci Sari Kasir (saya membantu)" && given.length > 1 && (await where.getByRole("radio", { checked: true }).count()) === 0 && (await debt.getByRole("button", { name: "Terima Rp50.000" }).count()) === 1, given.join(" | "));
  await at(d, "piutang", where, undefined, WIDE);
  await d.waitForTimeout(600);
  await debt.getByRole("button", { name: "Terima Rp50.000" }).click();
  await debt.getByText("Pilih laci dulu.").first().waitFor();
  check("piutang: unanswered, nothing is booked", (await took()) === n0);
  await at(d, "piutang-belum-dipilih", where, undefined, WIDE);
  await where.getByRole("radio", { name: /^Laci Sari Kasir/ }).check();
  await d.waitForTimeout(600);
  await debt.getByRole("button", { name: "Terima Rp50.000" }).click();
  await debt.getByText(SHOWN).waitFor(); await loaded(d);
  check("piutang: paid, and the next cash shows that drawer once", (await debt.innerText()).split("laci Sari Kasir").length === 2 && /Pembayaran piutang diterima\. Struk /.test(await debt.innerText()), await debt.innerText());
  check("piutang: the money stands in the drawer that was named", (await took()) === n0 + 1);
  await at(d, "piutang-laci-teman", debt.getByText(SHOWN).first(), undefined, WIDE);
  await debt.getByRole("button", { name: "Ganti Laci" }).click();
  await debt.getByText(AGAIN).waitFor();
  check("piutang: Ganti Laci takes it off, the receipt is told as past", !(await debt.innerText()).includes(SHOWN) && (await debt.innerText()).includes(PAST), await debt.innerText());
  await at(d, "piutang-ganti-laci", debt.getByText(AGAIN).first(), undefined, WIDE);
  await d.waitForTimeout(600);
  await debt.getByRole("button", { name: "Terima Rp100.000" }).click();
  await where.getByRole("radio", { name: /^Laci Sari Kasir/ }).check();
  await d.waitForTimeout(600);
  await debt.getByRole("button", { name: "Terima Rp100.000" }).click();
  await d.waitForURL(/\/kasir\/struk\/[0-9a-f-]{36}\?dari=/);
  check("piutang: paid in full opens the receipt, the money is in that drawer too", (await took()) === n0 + 2);
} catch (e) {
  report.error = String((e as Error).stack ?? e).slice(0, 1500);
  await (current as Page | null)?.screenshot({ path: `${OUT}/error.png`, fullPage: true }).catch(() => undefined);
} finally {
  await browser.close();
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 1));
}
}
