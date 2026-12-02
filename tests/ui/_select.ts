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
  page(): PwPage;
};

type PwPage = {
  locator(sel: string): PwLocator;
  getByRole(role: string, opts?: { name?: string | RegExp; exact?: boolean }): PwLocator;
};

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
  await loc.click();
  await page.locator('[role="option"]').first().waitFor({ state: "visible", timeout: 5000 });

  if (typeof target === "string" || "value" in target) {
    const val = typeof target === "string" ? target : target.value;
    await page.locator(`[role="option"][data-option-value=${JSON.stringify(val)}]`).first().click();
    return;
  }
  if ("label" in target) {
    await page.getByRole("option", { name: target.label, exact: true }).first().click();
    return;
  }
  await page.locator('[role="option"]').nth(target.index).click();
}

// Reads the submitted value of a NativeSelect, FormSelect or FormCombobox (the hidden input next to the trigger).
export async function selectedValue(locator: unknown): Promise<string> {
  return (locator as PwLocator).evaluate((el: Element) => el.tagName === "SELECT"
    ? (el as HTMLSelectElement).value
    : (el.closest("[data-slot='form-select-wrapper']")?.querySelector<HTMLInputElement>("input[type=hidden]")?.value ?? ""));
}
