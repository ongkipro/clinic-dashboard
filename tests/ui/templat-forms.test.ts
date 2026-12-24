// Templat Dokumen (UX-54): the text a field button inserts, the form's first markup per kind, and the refused and read-only parts.
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const none = async () => ({});
vi.mock("../../src/app/(app)/templat/actions", () => ({ saveTemplateAction: none, retireTemplateAction: none, createLetterAction: none, saveLetterAction: none, correctLetterAction: none, signLetterAction: none }));
vi.mock("../../src/app/(app)/pemeriksaan/forms", () => ({ CORRECT_TOTP_HINT: "", ShownVersion: () => null, StepUpSign: () => null, TotpField: () => null, useShownVersion: () => "" }));
const { FIELDS, fieldText, KIND_LABEL, KIND_PURPOSE, when } = await import("../../src/app/(app)/templat/labels");
const { starterOf } = await import("../../src/app/(app)/templat/starters");
const { clearDraftMark } = await import("../../src/lib/draft-text");
const { TemplateForm } = await import("../../src/app/(app)/templat/forms");

const ctx = { t: "t", r: "owner", b: "" } as never;
const form = (p: object) => renderToStaticMarkup(h(TemplateForm, { ctx, template: null, kinds: Object.keys(KIND_LABEL), body: "", paper: "a4", kind: "letter", used: false, ...p } as never));

describe("Templat Dokumen form", () => {
  it("a field takes a space only after a word", () => {
    expect(fieldText("", "tanggal")).toBe("{{tanggal}}");
    expect(fieldText("Tanggal", "tanggal")).toBe(" {{tanggal}}");
    expect(["Tanggal ", "Baris\n", "No. RM ("].map((b) => fieldText(b, "tanggal"))).toEqual(Array(3).fill("{{tanggal}}"));
    expect(fieldText("{{klinik.nama}}", "tanggal")).toBe(" {{tanggal}}");
  });
  it("offers the fields of the kind as buttons and counts the required ones that are in the text", () => {
    const out = form({ body: "Surat {{pasien.nama}}" });
    expect(out).toContain(`(1 dari ${FIELDS.letter.required.length} sudah ada)`);
    expect(out.split('type="button"').length - 1).toBeGreaterThanOrEqual(FIELDS.letter.allowed.length);
    expect(out).toContain("Nama pasien<span class=\"sr-only\">, sudah ada</span>");
    expect(out).toContain(KIND_PURPOSE.letter);
  });
  it("asks for the paper only for a receipt; Batal goes back to the list of the kind", () => {
    expect(form({})).not.toContain("Ukuran kertas");
    expect(form({})).toContain('type="hidden" name="paper" value="a4"');
    expect(form({ kind: "receipt" })).toContain("Ukuran kertas");
    expect(form({ kind: "receipt" })).toContain('href="/templat/dokumen?jenis=receipt"');
  });
  it("a refused Buat Surat gives back the chosen patient and template", async () => {
    const { createLetterAction } = await vi.importActual<typeof import("../../src/app/(app)/templat/actions")>("../../src/app/(app)/templat/actions");
    const f = new FormData();
    f.set("visit", "11111111-1111-4111-8111-111111111111");
    f.set("template_version", "");
    expect(await createLetterAction({}, f)).toEqual({ error: "Pilih templat surat.", n: 0, values: { visit: "11111111-1111-4111-8111-111111111111", template_version: "" } });
  });
  it("offers a starting text while the text is empty, and says a draft is a draft", () => {
    for (const kind of ["letter", "receipt"]) expect(form({ kind }), kind).toContain("Pakai Teks Awal");
    const own = form({ body: "Tulisan sendiri" });
    expect(own).not.toContain("Pakai Teks Awal");
    expect(own).not.toContain("masih draf");
    const draft = form({ body: starterOf("letter", "rujukan")! });
    expect(draft).toContain("Sudah Diperiksa, Hapus Tanda Draf");
    expect(draft).toContain("Simpan Draf");
    expect(draft).toContain(`(${FIELDS.letter.required.length} dari ${FIELDS.letter.required.length} sudah ada)`);
    expect(form({ body: clearDraftMark(starterOf("letter", "rujukan")!) })).toContain("Simpan Templat");
  });
  it("every kind says what it is for, and times name the branch's zone", () => {
    expect(Object.keys(KIND_PURPOSE)).toEqual(Object.keys(KIND_LABEL));
    expect(when("2026-12-12T07:05:00Z", "Asia/Makassar")).toMatch(/15[.:]05 WITA$/);
  });
});
