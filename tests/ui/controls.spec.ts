// The controls of the colour, motion and depth layer in a browser, on /dev/galeri (no database, no sign-in): a field keeps its box,
// corners, edge width and text size at rest, under the pointer, focused, wrong and closed off; a button that sends keeps its box, a double
// press on it or on its result does nothing, and it is a button again after the hold; the chip slides to the pressed segment and a pressed
// tab has the chip before its page is there; the knob keeps its track; reduced motion. Runs only on request (dev server or a build with /dev):
//   RUN_UI=1 BASE_URL=http://localhost:3200 PLAYWRIGHT_CORE=... node --experimental-strip-types tests/ui/controls.spec.ts
// Seed: none: renders /dev/galeri on `next dev`, no database.
export {}; // a module: top-level await

if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("browser evidence (RUN_UI=1)", () => {});
} else {
  await run();
}

async function run() {
  const { chromium } = await import(process.env.PLAYWRIGHT_CORE ? `${process.env.PLAYWRIGHT_CORE}/index.mjs` : "playwright-core");
  const URL = `${process.env.BASE_URL ?? "http://localhost:3912"}/dev/galeri`;
  const browser = await chromium.launch();
  let failed = 0;
  const check = (name: string, ok: boolean, detail: unknown = "") => {
    if (!ok) failed++;
    console.log(`${ok ? "OK  " : "BAD "} ${name}`, ok ? "" : JSON.stringify(detail));
  };
  const open = async (options = {}) => {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options })).newPage();
    await page.goto(URL, { waitUntil: "networkidle" });
    return page;
  };
  try {
    for (const width of [1440, 390]) {
      const page = await open({ viewport: { width, height: 900 }, ...(width === 390 && { hasTouch: true, isMobile: true }) });
      const kinds = ["Teks", "Pilihan", "Catatan", "Tanggal", "Jam", "Ruang"];
      for (const kind of kinds) {
        // The box a person sees: the frame around a typed date or time, else the control itself.
        const at = (state: string) => page.locator(`[aria-label="${kind} ${state}"]`).first();
        const box = (state: string) => at(state).evaluate((e: HTMLElement) => {
          const frame = e.dataset.slot === "date-input" || e.dataset.slot === "time-input" ? e.parentElement! : e;
          const c = getComputedStyle(frame);
          return [frame.offsetWidth, frame.offsetHeight, c.borderTopLeftRadius, c.borderBottomRightRadius, c.borderTopWidth, c.borderLeftWidth, c.borderStyle, getComputedStyle(e).fontSize, c.scale, c.transform, c.outlineStyle].join(" ");
        });
        await page.mouse.move(0, 0);
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        const seen: Record<string, string> = { rest: await box("Biasa") };
        if (width === 1440) {
          await at("Biasa").hover();
          await page.waitForTimeout(220);
          seen.hover = await box("Biasa");
        }
        await at("Biasa").focus();
        await page.keyboard.press("Shift"); // the keyboard has it: :focus-visible
        for (const ms of [40, 200]) {
          await page.waitForTimeout(ms);
          seen[`focus after ${ms} ms`] = await box("Biasa");
        }
        seen.wrong = await box("Salah");
        await at("Salah").focus();
        await page.waitForTimeout(220);
        seen["wrong and focused"] = await box("Salah");
        seen.disabled = await box("Terkunci");
        const edge = await at("Salah").evaluate((e: HTMLElement) => {
          const probe = document.body.appendChild(Object.assign(document.createElement("i"), { className: "text-destructive" }));
          const red = getComputedStyle(probe).color;
          probe.remove();
          return getComputedStyle(e.dataset.slot === "date-input" || e.dataset.slot === "time-input" ? e.parentElement! : e).borderTopColor === red;
        });
        check(`${width}: ${kind} that is wrong has the red edge`, edge);
        const same = (v: string) => v.replace(/ (none|solid)$/, "") === seen.rest.replace(/ (none|solid)$/, "");
        check(`${width}: ${kind} has one box in every state (${seen.rest})`, Object.values(seen).every(same), seen);
      }
      await page.context().close();
    }

    let page = await open();
    const size = (l: { evaluate(f: (e: HTMLElement) => unknown): Promise<unknown> }) => l.evaluate((e) => { const c = getComputedStyle(e); return `${c.width} ${c.height} ${e.offsetLeft} ${e.offsetTop}`; });
    const form = page.getByRole("form", { name: "Contoh Catat Biaya" });
    const draft = form.locator('button[value="draft"]');
    const rest = await size(draft);
    await page.evaluate(() => {
      const w = window as unknown as { sent: number };
      w.sent = 0;
      document.querySelector('[aria-label="Contoh Catat Biaya"]')!.addEventListener("submit", () => w.sent++);
    });
    await draft.click();
    await page.waitForTimeout(150);
    check("sending: the same box, a turning mark, the words for a screen reader", (await size(draft)) === rest && (await draft.getAttribute("aria-busy")) === "true" && (await draft.innerText()).includes("Menyimpan…"), [rest, await size(draft), await draft.innerText()]);
    await draft.click({ force: true });
    await draft.press("Enter");
    await form.getByText("Draf disimpan.").waitFor();
    check("a second press while it sends did nothing", (await page.evaluate(() => (window as unknown as { sent: number }).sent)) === 1);
    const words = () => draft.innerText();
    const wide = (s: unknown) => String(s).split(" ").slice(0, 3).join(" ");
    check("result: the same box, not to be pressed", wide(await size(draft)) === wide(rest) && (await words()).includes("Tersimpan") && (await draft.getAttribute("aria-disabled")) === "true", [rest, await size(draft), await words()]);
    await page.waitForTimeout(600);
    await draft.click({ force: true }); // starts the hold again
    await page.waitForTimeout(1200);
    check("a press on the result starts its time again", (await words()).includes("Tersimpan") && (await page.evaluate(() => (window as unknown as { sent: number }).sent)) === 1, await words());
    await page.waitForTimeout(900);
    check("then it is a button again, and kept the focus", (await words()) === "Simpan Draf" && (await draft.getAttribute("aria-disabled")) === null && await draft.evaluate((e: Element) => e === document.activeElement), await words());

    const press = page.getByRole("button", { name: "Ekspor" });
    await press.scrollIntoViewIfNeeded();
    const b = (await press.boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    const scale = await press.evaluate((e: Element) => getComputedStyle(e).scale);
    await page.waitForTimeout(60);
    check("a button gives way in the same frame", scale === "0.965", scale);
    await page.mouse.up();

    const seg = page.locator('[aria-label="Jenis kulit"]');
    const chip = () => seg.evaluate((e: Element) => parseFloat(getComputedStyle(e, "::before").left));
    const from = await chip();
    await seg.getByText("Berminyak").click();
    await page.waitForTimeout(80);
    const during = await chip();
    await page.waitForTimeout(500);
    const to = await chip();
    check("the chip slides to the chosen segment", from < during && during < to, [from, during, to]);

    const tabs = page.locator('[aria-label="Banyak segmen"]');
    const inTrack = () => tabs.evaluate((e: Element) => { const c = getComputedStyle(e, "::before"); return { left: parseFloat(c.left), top: parseFloat(c.top), bottom: parseFloat(c.bottom) }; });
    const before = await inTrack();
    await tabs.getByText("Transfer").evaluate((e: Element) => e.setAttribute("data-pressed", ""));
    await page.waitForTimeout(500);
    const after = await inTrack();
    check("a pressed tab takes the chip from the current one, 3 px inside the track", after.left < before.left && Math.round(after.top) === 3 && Math.round(after.bottom) === 3, [before, after]);

    // The link itself: the answer of the server is held, and the page counts as gone to at once.
    const pill = page.locator('[aria-label="Saringan"]').getByText("Selesai");
    await page.route(/[?&]_rsc=/, async (route: { continue(): Promise<void> }) => {
      await new Promise((r) => setTimeout(r, 900));
      await route.continue();
    });
    const going = () => page.evaluate(() => [document.documentElement.hasAttribute("data-going"), document.querySelectorAll("[data-pressed]").length]);
    await tabs.getByText("Transfer").evaluate((e: Element) => e.removeAttribute("data-pressed"));
    await pill.click({ noWaitAfter: true });
    await page.waitForTimeout(60);
    const held = [await going(), await pill.evaluate((e: Element) => e.closest("a")!.hasAttribute("data-pressed"))];
    check("a pressed link is marked at once", JSON.stringify(held) === "[[true,1],true]", held);
    await page.waitForURL(/s=Selesai/);
    await page.waitForTimeout(200);
    check("and no longer when its page is there", JSON.stringify(await going()) === "[false,0]", await going());

    const sw = page.getByRole("switch");
    const track = await sw.evaluate((e: HTMLElement) => `${e.offsetWidth} ${e.offsetHeight}`);
    await sw.scrollIntoViewIfNeeded();
    const s = (await sw.boundingBox())!;
    await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(200);
    const wider = await sw.evaluate((e: HTMLElement) => (e.firstElementChild as HTMLElement).offsetWidth);
    await page.mouse.up();
    await page.waitForTimeout(450);
    const on = await sw.evaluate((e: HTMLElement) => { const t = e.getBoundingClientRect(), k = e.firstElementChild!.getBoundingClientRect(); return { size: `${e.offsetWidth} ${e.offsetHeight}`, knob: k.width, gap: Math.round(t.right - k.right) }; });
    check("switch: the knob widens and travels, the track stays", on.size === track && wider === 20 && on.knob === 16 && on.gap >= 1 && on.gap <= 2, [track, wider, on]);

    page = await open({ reducedMotion: "reduce" });
    await page.getByRole("switch").click();
    await page.getByRole("checkbox", { name: "Data sudah diperiksa" }).click();
    await page.getByText("Berminyak").click();
    await page.waitForTimeout(40);
    const names: string[] = await page.evaluate(() => [...new Set(document.getAnimations().filter((a) => a.playState === "running").map((a) => (a as CSSTransition).transitionProperty ?? (a as CSSAnimation).animationName))]);
    check("reduced motion: only colour and opacity", names.every((n) => /color|opacity|shadow|^--tint$/.test(n)), names);
  } finally {
    await browser.close();
  }
  console.log(failed ? `${failed} BAD` : "all OK");
  process.exitCode = failed ? 1 : 0;
}
