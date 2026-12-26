// The clinical pages say the next step and the allergy in one way (S-care-2, 6, 8, 10, 13, 18): which button is the strong one in a running treatment, the clock past its
// minutes, the one allergy box, the place of Tanda Tangan before the examination, and what a doctor confirms. Pure rendering, no database.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AllergyBox } from "../../src/components/patients/allergy-box";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: () => {}, useRouter: () => ({}) }));
vi.mock("next/headers", () => ({ cookies: async () => ({}), headers: async () => new Headers() }));
// the sheet is a layer of the browser: here its form stands open on the page
vi.mock("../../src/components/ui/form-sheet", () => ({ FormSheet: ({ children }: { children: (k: null, f: boolean) => React.ReactNode }) => children(null, false), SheetButtons: () => null }));

const { FinishForm, TimerControls } = await import("../../src/app/(app)/ruang/forms");
const { lateBy } = await import("../../src/app/(app)/ruang/labels");
const { SheetParts } = await import("../../src/app/(app)/pemeriksaan/parts");
const { ConfirmForm } = await import("../../src/app/(app)/pelimpahan/forms");
const { TriageForm } = await import("../../src/app/(app)/keluhan/forms");
const { status } = await import("../../src/app/(app)/apotek/resep/row");
const html = (c: unknown, p: object) => renderToStaticMarkup(createElement(c as never, p));
const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const ctx = { t: "t", r: "nurse", b: "b" };
const variant = (out: string, word: string) => out.match(/<button[^>]*>/g)!.find((b, i) => text(out.split(/<button[^>]*>/)[i + 1].split("</button>")[0]) === word)?.match(/data-variant="(\w+)"/)?.[1];

describe("a running treatment", () => {
  const stages = ["preparation", "anesthesia", "procedure", "recovery"];
  const timer = (stage: string, paused = false) => html(TimerControls, { ctx, execution: "e", stage, paused, stages });
  const finish = (last: boolean) => html(FinishForm, { ctx, execution: "e", lines: [], signer: false, last });
  it("has one strong button: the next stage, Lanjutkan while paused, and the end only at the last stage", () => {
    expect(variant(timer("preparation"), "Lanjut ke Anestesi Topikal")).toBe("default");
    expect(variant(timer("preparation"), "Jeda")).toBe("outline");
    expect(variant(timer("procedure", true), "Lanjutkan")).toBe("default");
    expect(variant(finish(false), "Selesai Tindakan")).toBe("outline");
    expect(timer("recovery")).not.toContain("Lanjut ke");
    expect(variant(finish(true), "Selesai Tindakan")).toBe("default");
  });
  it("says how long it is over as a length of time, never as a time of day", () => {
    expect(lateBy(65, 20)).toBe("Lewat 01:05 dari batas 20 menit");
    expect(lateBy(17_006, 1)).toBe("Lewat 4 jam 43 menit dari batas 1 menit");
    expect(lateBy(7_205, 30)).toBe("Lewat 2 jam dari batas 30 menit");
  });
});

describe("the allergy box", () => {
  const box = (values: string[] | null, p: object = {}) => html(AllergyBox, { items: values && values.map((value, i) => ({ id: String(i), value })), none: "Tidak ada alergi yang tercatat.", unread: "Belum bisa dibaca.", ...p });
  it("has a heading in every state and is red only for a real allergy", () => {
    expect(text(box([]))).toBe("Alergi Tidak ada alergi yang tercatat.");
    expect(box([])).not.toMatch(/danger|destructive/);
    expect(text(box(null))).toBe("Alergi Belum bisa dibaca.");
    expect(box(null)).toContain("bg-warning-soft");
    expect(text(box(["Udang", "Tidak ada riwayat alergi"]))).toBe("Alergi tercatat Udang Jawaban lain yang tercatat: Tidak ada riwayat alergi");
    expect(box(["Udang"])).toContain("bg-danger-soft");
    expect(text(box(["Tidak ada riwayat alergi"]))).toBe("Alergi Jawaban tercatat: Tidak ada riwayat alergi");
  });
});

describe("before the examination", () => {
  it("Tanda Tangan has its place and cannot be opened", () => {
    const parts = [{ id: "periksa", title: "Pemeriksaan", line: "Belum dimulai", node: "isi" }, { id: "tanda-tangan", title: "Tanda Tangan", line: "Setelah pemeriksaan dimulai", locked: true, node: null }];
    const out = html(SheetParts, { parts, start: "tanda-tangan" });
    expect(out).toMatch(/id="tab-tanda-tangan"[^>]*aria-selected="false"[^>]*aria-disabled="true"/);
    expect(out).toMatch(/id="tab-periksa"[^>]*aria-selected="true"/);
    expect(out).not.toContain('id="bagian-tanda-tangan"');
  });
});

it("Konfirmasi names what is confirmed and leads to its note", () => {
  const out = html(ConfirmForm, { ctx, id: "e1", name: "Peeling, Sari", href: "/ruang/v1", facts: [["Pasien", "Sari, RM-1"], ["Hasil", "Selesai sesuai rencana"]] });
  expect(text(out)).toContain("Pasien Sari, RM-1 Hasil Selesai sesuai rencana Baca catatan tindakan");
  expect(out).toContain('href="/ruang/v1"');
});

it("a prescription back at the doctor waits (amber), it is no error", () => {
  expect(renderToStaticMarkup(status({ pickup: { state: "doctor" } } as never))).toContain('data-tone="warning"');
});

it("the triage of a complaint is folded beside its note, and stays open where it is the only thing to do", () => {
  const form = (p: object) => html(TriageForm, { ctx, task: "t", current: "kuning", doctor: false, ...p });
  expect(form({ folded: true })).toMatch(/^<details(?![^>]* open=)[^>]*>.*Naikkan triase.*<form/);
  expect(form({})).toMatch(/^<form/);
  expect(form({ folded: true, current: "merah" })).toBe(""); // nothing above red: no empty fold
});
