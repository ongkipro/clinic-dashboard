// N07 "Daftar buka klinik" on the Owner home: the vendor's points in working order, each with who acts and a link that exists, no point lost and
// no internal code shown. The points themselves come from the database (tests/org/clinic-opening.test.ts compares them with the vendor's).
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { goLiveRows } from "../../src/app/(app)/ringkasan/owner/go-live";
import { GoLiveCard } from "../../src/app/(app)/ringkasan/owner/go-live-card";
import type { SetupItem } from "../../src/app/(app)/ringkasan/owner/setup";
import { CHECKLIST_ITEMS, checklistPlace } from "../../src/modules/vendor/checklist/labels";

const B = [{ id: "a", code: "A01", name: "Cabang A" }, { id: "b", code: "B01", name: "Cabang B" }];
const CLINICAL = ["clinical_authority_matrix", "appointment_responsible_person", "appointment_pharmacist", "sop_downtime", "sop_incident", "sop_waste"];
const ALL = [
  "vendor:vendor_staff_maker_checker", "vendor:profile_missing", "vendor:placeholder:legal_name", ...CLINICAL.map((c) => `clinical:${c}`),
  ...CHECKLIST_ITEMS.filter((i) => i !== "branch_setup").map((i) => `checklist:${i}`), "checklist:branch_setup@A01", "checklist:branch_setup@B01",
  "agreement:processor_agreement_signed", "something:new", "checklist:not_seeded",
];
const item = (key: string, href?: string): SetupItem => ({ key, group: "g", text: `Kurang ${key}`, href });
const FACTS = [item("pajak", "/pengaturan/pajak"), item("metode-bayar", "/pengaturan/uang"), item("katalog", "/layanan"), item("barang"), item("pelaksana", "/layanan"), item("teks-persetujuan", "/privasi"), item("jadwal", "/jadwal-staf"), item("a-layanan", "/pengaturan/cabang/a#layanan"), item("a-jam", "/pengaturan/cabang/a#jam"), item("a-kredensial", "/staf?segmen=kredensial"), item("a-stok"), item("b-staf", "/staf")];
const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("Daftar buka klinik", () => {
  it("holds every point of the vendor's list exactly once, the agreement first", () => {
    const { rows, rest } = goLiveRows(ALL, B, FACTS);
    expect(rows.flatMap((r) => r.codes).sort()).toEqual([...ALL].sort());
    const note = (text: boolean) => goLiveRows(["agreement:processor_agreement_signed"], [], [], { processor_agreement_signed: { status: "missing", area: "privacy", mayDecide: true, text } }).rows[0].note;
    expect(note(false)).toMatch(/^Minta naskahnya ke KlinikMu/);
    expect(note(true)).toMatch(/^Unduh naskahnya/); // 0614
    expect(rows[0]).toMatchObject({ title: "Perjanjian Pengolahan Data", who: "Klinik", href: "/kepatuhan/processor_agreement_signed" });
    expect(rows.slice(1, 5).map((r) => r.title)).toEqual(["Data Cabang A", "Data Cabang B", "Staf dan izin praktiknya", "Layanan, harga dan barang"]);
    // the clinic's papers after its data, what the first patient needs after those, KlinikMu's points last (d-start)
    const at = (t: string) => rows.findIndex((r) => r.title === t);
    expect([at("Uang dan kasir"), at("Surat penunjukan Penanggung Jawab Klinik"), at("Teks persetujuan pasien"), at("Jadwal kerja staf"), at("Pembayaran QRIS dan kartu")]).toEqual([...[at("Uang dan kasir"), at("Surat penunjukan Penanggung Jawab Klinik"), at("Teks persetujuan pasien"), at("Jadwal kerja staf"), at("Pembayaran QRIS dan kartu")]].sort((a, b) => a - b));
    expect(rows.at(-1)).toMatchObject({ title: "Kesiapan KlinikMu", who: "KlinikMu" });
    expect(rows.at(-1)!.codes).toHaveLength(3); // the vendor's own points are one plain line
    expect(rest).toEqual([]);
  });
  it("KlinikMu's own checklist runs in the same order as the owner's list, its other blockers after it", () => {
    const owner = goLiveRows(ALL, [B[0]], []).rows.flatMap((r) => r.codes).filter((c) => c.startsWith("checklist:") && checklistPlace(c) < CHECKLIST_ITEMS.length);
    const vendor = [...ALL].sort((a, b) => checklistPlace(a) - checklistPlace(b));
    const items = (l: string[]) => [...new Set(l.map((c) => c.split("@")[0]))];
    expect(items(vendor.slice(0, owner.length))).toEqual(items(owner));
  });
  it("every setup fact stands under its point once; the clinic acts while a fact is open, after that KlinikMu checks", () => {
    const { rows } = goLiveRows(ALL, B, FACTS);
    const of = (title: string) => rows.find((r) => r.title === title)!;
    expect(of("Data Cabang A").items.map((i) => i.key)).toEqual(["a-jam"]);
    expect(of("Staf dan izin praktiknya").items.map((i) => i.key)).toEqual(["a-kredensial", "b-staf"]);
    expect(of("Layanan, harga dan barang").items.map((i) => i.key)).toEqual(["katalog", "barang", "pelaksana", "a-layanan", "a-stok"]); // services and stock of a branch wait for the catalogue
    expect(of("Data Cabang B")).toMatchObject({ who: "KlinikMu", items: [] });
    expect(rows.flatMap((r) => r.items)).toHaveLength(FACTS.length - 2); // two facts are rows of their own
    for (const t of ["Teks persetujuan pasien", "Jadwal kerja staf"]) expect(of(t)).toMatchObject({ who: "Klinik", codes: [], note: expect.stringContaining("Tidak menahan pembukaan") });
    expect(of("Staf dan izin praktiknya").href).toBe("/staf"); // nobody at a branch yet: the list of permits would be empty
    for (const t of ["Pembayaran QRIS dan kartu", "Nomor WhatsApp klinik", "Sambungan SATUSEHAT"]) expect(of(t).who).toBe("KlinikMu");
  });
  it("a fact whose point the vendor already ticked stays on the setup card", () => {
    const { rows, rest } = goLiveRows(["checklist:entity_tax"], B, FACTS);
    expect(rows.map((r) => r.title)).toEqual(["Badan usaha dan pajak", "Teks persetujuan pasien", "Jadwal kerja staf"]);
    expect(rest.map((i) => i.key)).not.toContain("pajak");
    expect(rest).toHaveLength(FACTS.length - 3);
  });
  it("a paper that is uploaded says who approves it, not to upload it again; the branch keeps its own facts once the catalogue is ticked", () => {
    const paper = (status: "missing" | "submitted" | "rejected", mayDecide = false) => ({ sop_waste: { status, area: "clinical", mayDecide } });
    const note = (p: Parameters<typeof goLiveRows>[3]) => goLiveRows(["clinical:sop_waste"], B, [], p).rows[0].note;
    expect(note({})).toMatch(/^Cetak contohnya/);
    expect(note(paper("submitted"))).toBe("Sudah diunggah. Tinggal disetujui orang lain: Owner atau Penanggung Jawab Klinik.");
    expect(note(paper("submitted", true))).toBe("Sudah diunggah. Periksa isinya, lalu setujui.");
    expect(note(paper("rejected"))).toContain("Unggah yang sudah diperbaiki");
    expect(goLiveRows(["checklist:branch_setup@A01"], B, FACTS).rows[0].items.map((i) => i.key)).toEqual(["a-layanan", "a-jam", "a-stok"]);
  });
  it("with every point ticked the list stays until KlinikMu opens the clinic, and says so last", () => {
    expect(goLiveRows([], B, []).rows).toMatchObject([{ title: "KlinikMu membuka klinik", who: "KlinikMu" }]);
    expect(goLiveRows([], B, FACTS).rows.map((r) => r.title)).toEqual(["Teks persetujuan pasien", "Jadwal kerja staf", "KlinikMu membuka klinik"]);
  });
  it("before KlinikMu starts the preparation it names only what the database accepts: the agreement and the papers, and that KlinikMu is next", () => {
    const { rows, rest } = goLiveRows(["agreement:processor_agreement_signed", "checklist:not_seeded", "clinical:sop_waste"], [B[0]], FACTS);
    expect(rows.map((r) => [r.title, r.who])).toEqual([["Perjanjian Pengolahan Data", "Klinik"], ["KlinikMu memulai penyiapan", "KlinikMu"], ["SOP limbah medis", "Klinik"]]);
    expect(rows[1].href).toBeUndefined();
    expect(rows[1].note).toMatch(/^Setelah perjanjian disetujui\./);
    expect(goLiveRows(["checklist:not_seeded"], [B[0]], []).rows[0].note).toMatch(/^Perjanjian sudah disetujui; kabari KlinikMu bila belum dimulai\./);
    expect(rest).toEqual([]); // tax, stock, permits and consent texts are refused until then
  });
  it("shows no code, no dash of its own, numbers in order; every link opens an existing page; nothing when complete", () => {
    const { rows } = goLiveRows(ALL, B, FACTS);
    const html = renderToStaticMarkup(h(GoLiveCard, { rows }));
    expect(text(html)).not.toMatch(/_|—|@|vendor|checklist|clinical/i);
    expect(html.match(/data-go-live/g)).toHaveLength(rows.length);
    const app = join(import.meta.dirname, "../../src/app/(app)");
    for (const m of html.matchAll(/href="([^"#?]+)/g)) {
      const p = m[1].replace(/^\/kepatuhan\/[a-z_]+$/, "/kepatuhan/[kewajiban]").replace(/^(\/pengaturan\/cabang)\/(a|b)$/, "$1/[id]").replace(/^\/pengaturan\/(pajak|uang)$/, "/pengaturan/[grup]");
      expect(existsSync(join(app, p, "page.tsx")), p).toBe(true);
    }
    expect(renderToStaticMarkup(h(GoLiveCard, { rows: [] }))).toBe("");
  });
});
