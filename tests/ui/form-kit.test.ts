// The shared form-answer kit (system review L-UX4-D §3.1): FormNotice, Field, SubmitButton, FileInput and FormInput's rupiah preview.
// Rendered on the server (no DOM library in this repo) with useFormStatus stubbed where a pending submit matters; the focus and
// link targets are the pure firstInvalid, checked on a stand-in form.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { FieldControl } from "../../src/components/ui/field";

const status = vi.hoisted(() => ({ current: { pending: false, data: null as FormData | null, method: null as string | null, action: null as unknown } }));
vi.mock("react-dom", async (orig) => ({ ...(await orig<typeof import("react-dom")>()), useFormStatus: () => status.current }));

const { Field, fieldControl } = await import("../../src/components/ui/field");
const { FormNotice, firstInvalid } = await import("../../src/components/ui/form-notice");
const { AnsweredButton, HOLD_MS, SubmitButton, pressedHere } = await import("../../src/components/ui/submit-button");
const { FileInput, fileNames, NO_FILE } = await import("../../src/components/ui/file-input");
const { FormInput, rupiahPreview } = await import("../../src/components/ui/form-input");

const posted = (entries: [string, string][]) => {
  const f = new FormData();
  for (const [k, v] of entries) f.append(k, v);
  return f;
};

const amountInput = (c: FieldControl) => createElement("input", { ...c, name: "amount" });

describe("Field", () => {
  it("describes the control by its error first, then its help; an error marks it invalid", () => {
    expect(fieldControl("x", "Isi jumlah biaya.", "Angka saja.")).toEqual({ id: "x", "aria-describedby": "x-e x-h", "aria-invalid": true });
    expect(fieldControl("x", undefined, "Angka saja.")).toEqual({ id: "x", "aria-describedby": "x-h" });
    expect(fieldControl("x")).toEqual({ id: "x", "aria-describedby": undefined });
  });
  it("renders the label for the control, the error and help under their ids, and (opsional)", () => {
    const Amount = () => Field({ label: "Jumlah (Rp)", error: "Isi jumlah biaya.", help: "Angka saja.", optional: true, children: amountInput });
    const html = renderToStaticMarkup(createElement(Amount));
    const id = /<label for="([^"]+)"/.exec(html)?.[1];
    expect(id).toBeTruthy();
    expect(html).toContain(`>Jumlah (Rp) (opsional)</label>`);
    expect(html).toContain(`id="${id}" aria-describedby="${id}-e ${id}-h" aria-invalid="true" name="amount"`);
    expect(html.indexOf(`id="${id}-e"`)).toBeLessThan(html.indexOf(`id="${id}-h"`));
    expect(html).toContain(">Isi jumlah biaya.</p>");
  });
});

describe("FormNotice", () => {
  it("a refusal is an alert panel with its icon; one field is not listed", () => {
    const html = renderToStaticMarkup(createElement(FormNotice, { answer: { error: "Isi jumlah biaya.", fields: { amount: "Isi jumlah biaya." } } }));
    expect(html).toMatch(/^<p [^>]*role="alert" data-slot="form-error"[^>]*><svg[^>]*aria-hidden="true"/);
    expect(html).toContain("border-destructive/30");
    expect(html).not.toContain("<ul");
  });
  it("two or more fields are listed as links to them, in the answer's order", () => {
    const html = renderToStaticMarkup(createElement(FormNotice, { answer: {
      error: "Periksa 2 isian yang ditandai.", fields: { amount: "Isi jumlah biaya.", receipt: "Lampirkan bukti untuk kas kecil atau tunai." },
    } }));
    expect(html).toMatch(/^<div [^>]*role="alert" data-slot="form-error"/);
    expect(html).toContain(">Periksa 2 isian yang ditandai.</p>");
    const links = [...html.matchAll(/<a href="#([^"]+)"[^>]*>([^<]+)<\/a>/g)].map((m) => [m[1], m[2]]);
    expect(links).toEqual([["amount", "Isi jumlah biaya."], ["receipt", "Lampirkan bukti untuk kas kecil atau tunai."]]);
  });
  it("details of a refusal sit inside its panel; a success is a status panel; no answer renders nothing", () => {
    const blockers = renderToStaticMarkup(createElement(FormNotice, { answer: { error: "Belum bisa mulai." } }, createElement("ul", null, createElement("li", null, "Pembayaran"))));
    expect(blockers).toMatch(/^<div [^>]*role="alert"[^>]*>.*<ul><li>Pembayaran<\/li><\/ul><\/div><\/div>$/);
    expect(renderToStaticMarkup(createElement(FormNotice, { answer: { ok: "Biaya dicatat." } }))).toMatch(/^<p [^>]*role="status" data-slot="form-ok"[^>]*>.*Biaya dicatat\.<\/span><\/p>$/);
    expect(renderToStaticMarkup(createElement(FormNotice, { answer: {} }))).toBe("");
  });
  it("focus and links go to the first refused field in the form's order, a picker's labelled control for its hidden input", () => {
    const picker = { id: "trigger" };
    const el = (name: string, labelFor?: string) => ({ name, closest: () => (labelFor ? { querySelector: () => ({ htmlFor: labelFor }) } : null) });
    const elements = [el("key"), el("category", "trigger"), el("amount"), el("receipt")];
    const form = { elements, ownerDocument: { getElementById: (id: string) => (id === "trigger" ? picker : null) } } as never;
    expect(firstInvalid(form, ["receipt", "amount"])).toBe(elements[2]);
    expect(firstInvalid(form, ["receipt", "category"])).toBe(picker);
    expect(firstInvalid(form, ["receipt"])).toBe(elements[3]);
    expect(firstInvalid(form, ["missing"])).toBeNull();
  });
});

describe("SubmitButton", () => {
  it("only the pressed button of a pending form is busy", () => {
    const draft = { pending: true, data: posted([["intent", "draft"]]), action: null };
    expect(pressedHere(draft, { name: "intent", value: "draft" })).toBe(true);
    expect(pressedHere(draft, { name: "intent", value: "save" })).toBe(false);
    expect(pressedHere(draft, {})).toBe(true); // an unnamed button cannot tell presses apart
    expect(pressedHere({ pending: false, data: null, action: null }, {})).toBe(false);
    const own = () => undefined;
    expect(pressedHere({ pending: true, data: posted([]), action: own }, { formAction: own })).toBe(true);
    expect(pressedHere({ pending: true, data: posted([]), action: () => undefined }, { formAction: own })).toBe(false);
  });
  it("renders the pending label on the pressed button and aria-disabled on both while the form is pending", () => {
    const two = () => createElement("form", null,
      createElement(SubmitButton, { name: "intent", value: "save" }, "Simpan Biaya"),
      createElement(SubmitButton, { name: "intent", value: "draft", variant: "secondary", pendingLabel: "Memproses…" }, "Simpan Draf"));
    status.current = { pending: false, data: null, method: null, action: null };
    const idle = renderToStaticMarkup(two());
    expect(idle).toContain(">Simpan Biaya</button>");
    expect(idle).not.toContain("aria-disabled=");
    status.current = { pending: true, data: posted([["intent", "save"]]), method: "post", action: null };
    const busy = renderToStaticMarkup(two());
    expect(busy).toMatch(/aria-busy="true"[^>]*><span class="working"><svg[^>]*class="work">.*?<span>Menyimpan…<\/span><\/span><\/button>/);
    expect(busy).toContain(">Simpan Draf</button>");
    expect(busy.match(/aria-busy="true"/g)).toHaveLength(1);
    expect(busy.match(/aria-disabled="true"/g)).toHaveLength(2);
    expect(busy.match(/type="submit"/g)).toHaveLength(2);
    status.current = { pending: false, data: null, method: null, action: null };
  });
  it("a press submits nothing and runs no handler while the caller blocks it or the form is pending", () => {
    const press = (props: Partial<Parameters<typeof SubmitButton>[0]>) => {
      const e = { preventDefault: vi.fn() };
      const onClick = vi.fn();
      const el = SubmitButton({ children: "Serahkan", ...props, onClick }) as ReactElement<{ onClick: (e: unknown) => void; "aria-disabled"?: boolean }>;
      el.props.onClick(e);
      return { cancelled: e.preventDefault.mock.calls.length === 1, ran: onClick.mock.calls.length === 1, disabled: el.props["aria-disabled"] };
    };
    const blocked = { cancelled: true, ran: false, disabled: true };
    const open = { cancelled: false, ran: true, disabled: undefined };
    expect(press({ "aria-disabled": true })).toEqual(blocked);
    expect(press({ "aria-disabled": "true" })).toEqual(blocked);
    expect(press({ "aria-disabled": false })).toEqual(open);
    expect(press({ "aria-disabled": "false" })).toEqual(open);
    expect(press({})).toEqual(open);
    status.current = { pending: true, data: posted([]), method: "post", action: null };
    expect(press({})).toEqual(blocked);
    status.current = { pending: false, data: null, method: null, action: null };
  });
});

describe("AnsweredButton", () => {
  it("says the result of a good answer in the same unavailable button, and nothing of a refusal", () => {
    const say = (answer: { ok?: string; error?: string }, said?: string) => renderToStaticMarkup(createElement(AnsweredButton, { answer, said }, "Simpan"));
    expect(say({})).toContain(">Simpan</button>");
    expect(say({ error: "Belum disimpan." })).toContain(">Simpan</button>");
    expect(say({ ok: "Biaya dicatat." })).toMatch(/^<button[^>]*aria-disabled="true"[^>]*><span class="working"><svg.*<span>Tersimpan<\/span><\/span><\/button>$/);
    expect(say({ ok: "Pesan terkirim." }, "Terkirim")).toContain("<span>Terkirim</span>");
  });
  it("holds as long as --t-hold", () => {
    expect(readFileSync("src/styles/tokens.css", "utf8")).toContain(`--t-hold: ${HOLD_MS}ms`);
  });
});

describe("Field", () => {
  it("an error takes the line of a help that is words; a help that is more, such as a sum, stays", () => {
    const field = (help: ReactNode) => renderToStaticMarkup(createElement(() => Field({ label: "Jumlah", help, error: "Isi jumlah biaya.", children: (c) => createElement("input", c) })));
    expect(field("Ketik angka saja.")).toMatch(/<p id="[^"]+-h" class="sr-only">Ketik angka saja\.<\/p>/);
    expect(field(createElement("span", null, "Biaya MDR"))).not.toContain("sr-only");
  });
});

describe("FileInput", () => {
  it("keeps the native input (focusable, sr-only) behind a Pilih Berkas label and names no file yet", () => {
    const html = renderToStaticMarkup(createElement(FileInput, { id: "f", name: "receipt", accept: "application/pdf", required: true }));
    const native = /<input[^>]*>/.exec(html)![0];
    for (const a of ['type="file"', 'id="f"', 'name="receipt"', 'accept="application/pdf"', 'required=""', 'class="peer sr-only"']) expect(native).toContain(a);
    expect(html).toMatch(/<label for="f" class="[^"]*min-h-\[var\(--target\)\][^"]*">Pilih Berkas<\/label>/);
    expect(html).toContain(`>${NO_FILE}</span>`);
  });
  it("names the chosen files", () => {
    expect(fileNames([{ name: "nota.pdf" }, { name: "foto.png" }])).toBe("nota.pdf, foto.png");
    expect(fileNames(null)).toBe("");
  });
});

describe("FormInput preview=\"rupiah\"", () => {
  it("repeats the amount from four digits on (UI-6), display only", () => {
    expect(rupiahPreview("")).toBeNull();
    expect(rupiahPreview("999")).toBeNull();
    expect(rupiahPreview("0999")).toBeNull();
    expect(rupiahPreview("1000")).toBe("Rp1.000");
    expect(rupiahPreview("120000")).toBe("Rp120.000");
    expect(rupiahPreview("250.000")).toBe("Rp250.000");
    expect(rupiahPreview("1000000000000")).toBe("Rp1.000.000.000.000");
  });
  it("links the line to the input and leaves the posted value alone", () => {
    const html = renderToStaticMarkup(createElement(FormInput, { name: "amount", lock: "digits", preview: "rupiah", defaultValue: "120000", "aria-describedby": "a-e" }));
    const pid = /<p id="([^"]+)" data-slot="rupiah-preview"[^>]*>Rp120\.000<\/p>/.exec(html)?.[1];
    expect(pid).toBeTruthy();
    expect(html).toContain(`aria-describedby="a-e ${pid}"`);
    expect(html).toMatch(/name="amount"[^>]*value="120000"/);
    expect(html).not.toContain("aria-live");
    const short = renderToStaticMarkup(createElement(FormInput, { name: "amount", lock: "digits", preview: "rupiah", defaultValue: "999" }));
    expect(short).not.toContain("rupiah-preview");
    expect(short).not.toContain("aria-describedby");
    expect(renderToStaticMarkup(createElement(FormInput, { name: "amount", defaultValue: "120000" }))).not.toContain("rupiah-preview");
  });
});

describe("one answer kit (UX4D-01)", () => {
  it("no staff form keeps its own answer helper", () => {
    const root = join(import.meta.dirname, "../../src/app/(app)");
    const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx"));
    expect(files.length).toBeGreaterThan(50);
    const own = files.filter((f) => /^function (Notice|Message|Result|Feedback)\(/m.test(readFileSync(join(root, f), "utf8")));
    expect(own).toEqual([]);
  });
});
