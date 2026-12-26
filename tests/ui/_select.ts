// Shared Playwright helper for FormSelect, FormCombobox, FormSegmented, and NativeSelect.
// Works identically across desktop Radix popovers and mobile (< 768 px) Apple bottom sheets.
type PickTarget = string | { value: string } | { label: string } | { index: number };

type PwLocator = {
  click(): Promise<void>;
  selectOption(v: unknown): Promise<unknown>;
  evaluate<R>(fn: (el: Element) => R): Promise<R>;
  first(): PwLocator;
  nth(n: number): PwLocator;
  waitFor(opts?: { state?: string; timeout?: number }): Promise<void>;
  filter(opts: { has?: PwLocator; visible?: boolean }): PwLocator;
  page(): PwPage;
};

type PwPage = {
  waitForTimeout(ms: number): Promise<void>;
  locator(sel: string): PwLocator;
  getByRole(role: string, opts?: { name?: string | RegExp; exact?: boolean }): PwLocator;
  getByText(text: string, opts?: { exact?: boolean }): PwLocator;
};

// A list that is on its way out: it still takes the next click, so a field pressed in that moment does not open.
const CLOSING = ':is([data-slot="select-content"], [data-slot="popover-content"], [data-slot="picker-sheet"])[data-state="closed"]';

export async function pickOption(locator: unknown, target: PickTarget): Promise<void> {
  const loc = locator as PwLocator;
  const info = await loc.evaluate((el: Element) => ({
    tag: el.tagName,
    slot: el.getAttribute("data-slot"),
  }));

  if (info.tag === "SELECT") {
    await loc.selectOption(target);
    return;
  }

  const page = loc.page();

  // Segmented control (ToggleGroup) — click the matching item directly.
  if (info.slot === "form-segmented") {
    if (typeof target === "string" || "value" in target) {
      const val = typeof target === "string" ? target : target.value;
      await page.locator(`[data-slot="form-segmented"] [data-option-value=${JSON.stringify(val)}]`).first().click();
      return;
    }
    if ("label" in target) {
      await page.getByRole("radio", { name: target.label, exact: true }).first().click();
      return;
    }
  }

  // FormSelect / FormCombobox (desktop Radix popover or mobile Apple bottom sheet).
  const closed = () => page.locator(CLOSING).first().waitFor({ state: "detached", timeout: 5000 });
  await closed();
  await loc.click();
  const options = page.locator('[role="option"]').filter({ visible: true });
  await options.first().waitFor({ state: "visible", timeout: 5000 });

  if (typeof target === "string" || "value" in target) {
    const val = typeof target === "string" ? target : target.value;
    await page.locator(`[role="option"][data-option-value=${JSON.stringify(val)}]`).filter({ visible: true }).first().click();
  } else if ("label" in target) {
    // By the label itself: an option with a hint has both in its accessible name.
    await options.filter({ has: page.getByText(target.label, { exact: true }) }).first().click();
  } else await options.nth(target.index).click();
  await closed();
  await page.waitForTimeout(450); // a press at the same place this soon after a list closed is held back (src/components/ui/layer-press.ts)
}

// Reads the submitted value of a NativeSelect, FormSelect or FormCombobox (the hidden input next to the trigger).
export async function selectedValue(locator: unknown): Promise<string> {
  return (locator as PwLocator).evaluate((el: Element) => el.tagName === "SELECT"
    ? (el as HTMLSelectElement).value
    : (el.closest("[data-slot='form-select-wrapper']")?.querySelector<HTMLInputElement>("input[type=hidden]")?.value ?? ""));
}
