// Which clicks take a page with unsaved edits away (src/components/ui/unsaved.ts). The question itself and the reload guard run in the
// browser: tests/ui/jadwal-staf.spec.ts and tests/ui/form-controls.spec.ts.
import { expect, it } from "vitest";
import { leavesThisPage } from "../../src/components/ui/unsaved";

const HERE = "https://app.test/jadwal-staf?cabang=a&minggu=2026-12-21";
const plain = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };
const to = (href: string, click: object = {}, target = "", download = "") => leavesThisPage({ ...plain, ...click }, { href, target, download }, HERE);

it("another week, role or branch of the same page, and another page, take the form away", () => {
  expect(to("https://app.test/jadwal-staf?cabang=a&minggu=2026-12-28")).toBe(true);
  expect(to("/jadwal-staf?cabang=a&minggu=2026-12-21&peran=doctor")).toBe(true);
  expect(to("/jadwal-staf")).toBe(true);
  expect(to("/jadwal/terdampak?cabang=a")).toBe(true);
});
it("the same address, a place on this page, another site, a new tab and a download leave it alone", () => {
  for (const href of [HERE, `${HERE}#catat-cuti`, "https://other.test/jadwal-staf?x=1"]) expect(to(href), href).toBe(false);
  for (const click of [{ button: 1 }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }]) expect(to("/jadwal-staf", click)).toBe(false);
  expect(to("/jadwal-staf", {}, "_blank")).toBe(false);
  expect(to("/keuangan/ekspor.csv", {}, "", "ekspor.csv")).toBe(false);
});
