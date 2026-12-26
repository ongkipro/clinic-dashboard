// DECIDED-q-ux UX-6 and UX-9: the parts of the counter that need no database. The browser half (Enter in every field takes no payment, one
// press to the print window) is walked on the demo clinic.
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement as h } from "react";
import { describe, expect, it, vi } from "vitest";
import { enterMoves } from "../../src/app/(app)/kasir/enter";
import { Found, isPatient } from "../../src/app/(app)/kasir/find-patient";
import { PrintSlip } from "../../src/app/(app)/kasir/print-slip";

describe("patient search of Siap Ditagih", () => {
  it.each([["sin", true], ["dewi", true], ["sinta d", true], ["dewi sinta", true], ["SÍNTA", true], ["000123", true], ["123", true], ["kmg-000123", true], ["kmg000123", true], ["inta", false], ["sinta x", false], ["999", false]])(
    "%s finds Sinta Dewi KMG-000123: %s", (q, yes) => expect(isPatient(q, "Sinta Dewi KMG-000123")).toBe(yes));
  it("draws every row while nothing is typed", () => {
    expect(renderToStaticMarkup(h(Found, { of: ["A 1", "B 2"], children: h("i") }))).toBe("<i></i>");
  });
});

describe("Cetak Struk", () => {
  it("opens the receipt with the print window asked for, as the main button when nothing is left to pay", () => {
    const main = renderToStaticMarkup(h(PrintSlip, { receipt: "r1", main: true }));
    const second = renderToStaticMarkup(h(PrintSlip, { receipt: "r1" }));
    for (const x of [main, second]) expect(x).toContain('href="/kasir/struk/r1?cetak=1"');
    expect(main).toContain("bg-primary");
    expect(second).not.toContain("bg-primary");
  });
});

// Every form that takes money from a patient: Enter moves on, only the button takes it.
const FORMS = [["kasir/forms.tsx", "Terima pembayaran"], ["kasir/forms.tsx", "Terima DP booking"], ["kasir/paket-saldo/forms.tsx", "Isi saldo"], ["piutang/forms.tsx", "Terima pembayaran piutang"]];
it.each(FORMS)("%s, %s: Enter takes no payment", (file, label) => {
  const tag = readFileSync(`src/app/(app)/${file}`, "utf8").split("<form ").find((x) => (x.includes(`aria-label="${label}"`) || x.includes(`: "${label}"}`)));
  expect(tag?.split(" className")[0]).toContain("onKeyDown={enterMoves}");
});

// Pressed on the walk clinic: Enter held down on the last field moved to the button, and the repeats of the key pressed it.
describe("Enter in a payment form", () => {
  class Field { tabIndex = 0; offsetParent = {}; focus = vi.fn(); select = vi.fn(); }
  const button = { focus: vi.fn() };
  const amount = new Field(), cash = new Field();
  const form = { querySelectorAll: () => [amount, cash], querySelector: () => button };
  const press = (target: unknown, repeat = false) => {
    const e = { key: "Enter", repeat, defaultPrevented: false, nativeEvent: { isComposing: false }, target, currentTarget: form, preventDefault: vi.fn() };
    vi.stubGlobal("HTMLInputElement", Field);
    enterMoves(e as never);
    vi.unstubAllGlobals();
    return e.preventDefault.mock.calls.length > 0; // the browser's own act (send the form, press the button) is off
  };
  it("goes from field to field and then to the button", () => {
    expect(press(amount)).toBe(true);
    expect(cash.select).toHaveBeenCalledOnce();
    expect(press(cash)).toBe(true);
    expect(button.focus).toHaveBeenCalledOnce();
  });
  it("a key that stays down never presses the button; a new press does", () => {
    expect(press(button, true)).toBe(true);
    expect(press(button)).toBe(false);
  });
});

// A second press while the first is on its way (outside review): a plain button sends it, and its answer takes the receipt off the screen.
it.each(FORMS)("%s, %s: the button does not send twice", (file, label) => {
  const form = readFileSync(`src/app/(app)/${file}`, "utf8").split("<form ").find((x) => (x.includes(`aria-label="${label}"`) || x.includes(`: "${label}"}`)))!.split("</form>")[0];
  expect(form).toContain("<SubmitButton");
  expect(form).not.toContain('<Button type="submit"');
});
