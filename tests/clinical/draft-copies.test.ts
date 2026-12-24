// The unchangeable copy of a handed-over draft (rule 110, P20) is readable in full: every part record_content (0219) stores is on the page. Rendered on the server.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { DraftCopy } from "../../src/modules/clinical/exam/exam";

vi.mock("server-only", () => ({}));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), useActionState: () => [{}, () => undefined, false] }));
const { DraftCopies } = await import("../../src/app/(app)/pemeriksaan/_serah/draft-copies");

const EMPTY: DraftCopy["content"] = { subjective: null, objective: null, assessment: null, plan_note: null, template_key: null, template_values: {}, vitals: {}, icd10_codes: [], marks: [] };
const copy = (content: Partial<DraftCopy["content"]>): DraftCopy => ({ id: "c", kind: "handed", reason: "Dipanggil operasi", contact_note: null, created_at: "2026-12-24T03:00:00Z", author_name: "dr. Satu", to_name: "dr. Dua", by_name: "dr. Satu", content: { ...EMPTY, ...content } });
const text = (c: DraftCopy) => renderToStaticMarkup(createElement(DraftCopies, { copies: [c] })).replace(/<[^>]+>/g, " ").replace(/&gt;/g, ">").replace(/\s+/g, " ");

describe("the copy of a draft", () => {
  it("shows template, vitals and safety answers beside the notes", () => {
    const x = text(copy({ assessment: "Akne", template_key: "kulit_umum", template_values: { kelembapan: "3" }, vitals: { nadi: 80, suhu_c10: 365 }, safety_answers: { blood_thinner: { a: "yes", note: "Aspirin" } }, icd10_codes: ["L70.0"], marks: [{ label: "Pipi" }] }));
    for (const w of ["Akne", "Kulit umum · Kelembapan (1–5) 3", "Nadi 80 x/menit", "Suhu 36,5 °C", "Memakai pengencer darah? Ya · Aspirin", "L70.0", "Pipi"]) expect(x).toContain(w);
    expect(x).not.toContain("Belum ada isi");
  });
  it("a draft with only vitals or only an answer is not called empty; an empty one is, also one without the later key", () => {
    expect(text(copy({ vitals: { nadi: 80 } }))).not.toContain("Belum ada isi");
    expect(text(copy({ safety_answers: { infection: { a: "no" } } }))).not.toContain("Belum ada isi");
    expect(text(copy({}))).toContain("Belum ada isi yang tersimpan saat itu.");
  });
});
