// Kepatuhan & Pendapat Ahli (UX-58, PR-97, package P4), rendered with fake page data: the next step names only what this reader may do,
// hidden evidence is explained, the validity shows once and only while it holds, the checksum stands under Detail teknis, and missing
// evidence is work only for the clinic's own obligations. The real path is kepatuhan.spec.ts.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { EvidenceStatus, RegisterRow } from "../../src/modules/compliance/compliance";

const io = vi.hoisted(() => ({ list: {} as Record<string, unknown>, item: {} as Record<string, unknown> }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("not found"); }, usePathname: () => "/kepatuhan", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("../../src/app/(app)/kepatuhan/data", () => ({ loadRegister: async () => io.list, loadItem: async () => io.item }));

const row = (o: Partial<RegisterRow> = {}): RegisterRow => ({
  obligationKey: "tax_advice", scope: "tenant", label: "Saran pajak", area: "tax", itemId: null, status: "missing", validUntil: null,
  gates: ["coretax_export", "vat_on_invoices"], latestVersion: null, mayAct: true, mayRead: true, mayDecide: false, latestFileId: null, ...o,
});
const SHA = "a".repeat(64);
const file = (version: number) => ({ id: `f${version}`, uploadedBy: "s1", version, fileName: `saran-${version}.pdf`, mediaType: "application/pdf", sizeBytes: 2048, sha256: SHA,
  expertName: "Konsultan Sintetis", documentDate: "2026-10-01", uploadedName: "Dewi", uploadedAs: "finance", uploadedAt: new Date("2026-10-02T03:00:00Z") });
const approval = { fileId: "f1", decision: "approved", reason: null, validUntil: "2027-10-02", decidedName: "Ratna", decidedAs: "owner", decidedAt: new Date("2026-10-02T04:00:00Z"), configVersion: null };
const filed = (status: EvidenceStatus, o: Partial<RegisterRow> = {}) => row({ itemId: "i1", latestFileId: "f1", latestVersion: 1, status, ...o });

type El = { type: (p: unknown) => Promise<unknown>; props: { children: El } };
const html = async (page: unknown) => {
  const body = (page as El).props.children.props.children;
  return renderToStaticMarkup((await body.type(body.props)) as never);
};
async function detail(r: RegisterRow, o: Record<string, unknown> = {}) {
  io.item = { kind: "ok", row: r, others: [], files: [], decisions: [], ctx: { t: "t", r: "owner", b: "" }, ...o };
  const { default: Page } = await import("../../src/app/(app)/kepatuhan/[kewajiban]/page");
  return html(Page({ params: Promise.resolve({ kewajiban: r.obligationKey }) }));
}
async function list(rows: RegisterRow[], o: Record<string, unknown> = {}) {
  const counts: Record<string, number> = {};
  for (const r of rows) counts[r.status] = (counts[r.status] ?? 0) + 1;
  io.list = { kind: "ok", rows, filter: "semua", counts, due: 0, missing: 0, holding: 0, total: rows.length, papers: null, ...o };
  const { default: Page } = await import("../../src/app/(app)/kepatuhan/page");
  return html(Page({ searchParams: Promise.resolve({}) }));
}
const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("Detail Kepatuhan", () => {
  const proposal = { obligationKey: "tax_advice", version: 2, title: "PPN per jenis layanan dan produk", researchedOn: "2026-12-24",
    body: { rule: ["Aturan satu"], effect: ["Akibat satu"], duties: ["Tugas satu"], sources: ["PP 49/2022 Pasal 11"], confidence: "Sedang", change: "Versi baru" } };
  const signed = { ...file(1), proposalVersion: 2, expertName: "Sari Wulandari", signerPosition: "Kepala Keuangan" };

  it("shows the app's proposal with its sources and an empty form for the name; a reader sees the text without the form", async () => {
    const page = await detail(row(), { proposal });
    for (const s of ["Aturan satu", "Akibat satu", "Tugas satu", "PP 49/2022 Pasal 11", "Belum diperiksa akuntan, konsultan pajak, atau instansi.", "Tanda Tangani Usulan"]) expect(text(page)).toContain(s);
    expect(page).toMatch(/<input(?=[^>]*name="name")(?![^>]*value="[^"])[^>]*>/); // never filled in by the app
    expect(text(page)).toContain("Baca usulan aplikasi di bawah");
    const reader = text(await detail(row({ mayAct: false }), { proposal }));
    expect(reader).toContain("Aturan satu");
    expect(reader).not.toContain("Tanda Tangani Usulan");
  });

  it("a signed proposal names the signer and is switched on with Aktifkan; a newer version and a new year ask for a second look", async () => {
    const wait = text(await detail(filed("submitted", { mayDecide: true }), { proposal, files: [signed] }));
    expect(wait).toContain("Usulan aplikasi versi 2, ditandatangani Sari Wulandari, Kepala Keuangan");
    expect(wait).toContain("Aktifkan");
    expect(wait).not.toContain("Tanda Tangani Usulan");
    const now = { ...approval, decidedAt: new Date(), validUntil: null };
    const on = filed("approved", { mayDecide: true });
    expect(text(await detail(on, { proposal, files: [signed], decisions: [now] }))).not.toMatch(/Tetap Berlaku|Sudah ganti tahun/);
    expect(text(await detail(on, { proposal, files: [signed], decisions: [{ ...now, decidedAt: new Date("2025-06-01T04:00:00Z") }] }))).toMatch(/Sudah ganti tahun[\s\S]*Tetap Berlaku/);
    const next = text(await detail(on, { proposal: { ...proposal, version: 3 }, files: [signed], decisions: [now] }));
    expect(next).toContain("Aplikasi punya usulan versi baru");
    expect(next).toContain("Tanda Tangani Usulan");
  });

  it("tells a handler to upload, and a reader who may not who does", async () => {
    const own = text(await detail(row()));
    expect(own).toContain("Fitur Ekspor Coretax dan PPN pada invoice terkunci sampai bukti ini disetujui.");
    expect(own).toContain("Unggah bukti dari ahlinya. Setelah itu Owner atau Keuangan menyetujuinya; pengunggah tidak menyetujui berkasnya sendiri selama ada orang lain yang berwenang.");
    expect(own).toContain("Unggah Bukti");
    const auditor = text(await detail(row({ mayAct: false })));
    expect(auditor).toContain("Owner atau Keuangan yang mengunggah dan menyetujuinya.");
    expect(auditor).not.toContain("Unggah");
  });
  it("says who may see evidence this role cannot open, and never that there is none", async () => {
    const h = text(await detail(filed("submitted", { itemId: null, latestFileId: null, mayAct: false, mayRead: false })));
    expect(h).toContain("Berkas bukti dan keputusannya hanya dapat dilihat oleh Owner, Keuangan, Admin Pusat, dan Auditor Internal.");
    expect(h).not.toContain("Belum ada bukti");
  });
  it("a vendor obligation asks nothing of the clinic", async () => {
    const h = text(await detail(row({ scope: "vendor", area: "legal", gates: [], mayAct: false, mayRead: false })));
    expect(h).toContain("KlinikMu yang melengkapinya; klinik tidak perlu melakukan apa pun.");
    expect(h).not.toMatch(/hanya dapat dilihat|Unggah/);
  });
  it("shows the validity in force once and the checksum only under Detail teknis", async () => {
    const h = await detail(filed("approved", { validUntil: "2027-10-02" }), { files: [file(1)], decisions: [approval], others: [{ key: "dpia", label: "Penilaian dampak" }] });
    expect(text(h).match(/berlaku sampai/gi)).toHaveLength(1);
    expect(h.split(SHA)).toHaveLength(2);
    expect(/<details[\s\S]*?<\/details>/.exec(h)![0]).toContain(SHA);
    expect(h).toContain('href="/kepatuhan/dpia"');
    expect(text(h)).toContain("Cabut Persetujuan");
  });
  it("a stored date is not shown as valid once a newer file waits; its own decision keeps it", async () => {
    const h = text(await detail(filed("submitted", { validUntil: "2027-10-02", latestFileId: "f2", mayDecide: true }), { files: [file(2), file(1)], decisions: [approval] }));
    expect(h).not.toContain("Berlaku sampai 2 Okt 2027");
    expect(h).toContain("berlaku sampai 2 Okt 2027");
    expect(h).toContain("Tandai Disetujui");
  });
  it("an approved file that waits again says why (the approved configuration changed), and a newly filed one does not", async () => {
    const why = "pengaturan yang disetujui sudah berubah";
    expect(text(await detail(filed("submitted", { mayDecide: true }), { files: [file(1)], decisions: [approval] }))).toContain(why);
    expect(text(await detail(filed("submitted", { mayDecide: true, latestFileId: "f2" }), { files: [file(2), file(1)], decisions: [approval] }))).not.toContain(why);
    expect(text(await detail(filed("submitted", { mayDecide: true }), { files: [file(1)] }))).not.toContain(why);
  });
  it("a name that carries its role in brackets shows the role once; another bracket stays", async () => {
    const at = async (uploadedName: string) => text((await detail(filed("submitted"), { files: [{ ...file(1), uploadedName, uploadedAs: "facility_head" }] })).replace(/<span class="sr-only">[^<]*<\/span>/g, ""));
    expect(await at("dr. Hendra (Penanggung Jawab)")).toContain("Diunggah oleh dr. Hendra sebagai Penanggung Jawab Klinik");
    expect(await at("dr. Hendra (Kemang)")).toContain("Diunggah oleh dr. Hendra (Kemang) sebagai Penanggung Jawab Klinik");
  });
  it("the uploader is told that somebody else approves, without the decision form", async () => {
    const h = text(await detail(filed("submitted"), { files: [file(1)] }));
    expect(h).toContain("Anda pengunggah berkas terbaru, jadi orang lain dengan peran Owner atau Keuangan yang menyetujuinya");
    expect(h).not.toContain("Tandai Disetujui");
  });
});

describe("Kepatuhan list", () => {
  it("missing evidence warns for the clinic's own obligations only; filters carry counts", async () => {
    const h = await list([row(), filed("approved", { obligationKey: "dpia", label: "DPIA", validUntil: "2028-12-23" }), row({ obligationKey: "vendor_pse", scope: "vendor", label: "Pendaftaran PSE", area: "legal", gates: [] })]);
    const [clinic, vendor] = h.split("Diurus KlinikMu, klinik hanya melihat statusnya");
    expect(clinic).toMatch(/data-tone="warning"[^>]*>(?:(?!<\/span>).)*<\/svg><span[^>]*>Belum ada bukti/);
    expect(vendor).toMatch(/data-tone="neutral"/);
    expect(vendor).not.toMatch(/data-tone="warning"/);
    expect(text(clinic)).toContain("Berlaku sampai 23 Des 2028");
    expect(text(clinic)).toMatch(/Semua\s*\(?3\)?/);
  });
  it("opens on what ends, is late or waits (AU-people-settings-32): the rest is one line, a branch paper that ended is named, and nothing due says so", async () => {
    const h = await list([filed("expired", { validUntil: "2026-01-01" })], { filter: null, due: 1, missing: 9, total: 24, papers: { past: 1, soon: 2, report: 0 } });
    expect(text(h)).toContain("1 dokumen cabang habis masa berlakunya dan 2 habis dalam 60 hari.");
    expect(h).toContain('href="/kepatuhan/dokumen"');
    expect(text(h)).toContain("9 kewajiban belum ada buktinya.");
    expect(h).toContain('href="/kepatuhan?status=missing"');
    expect(h).toContain('href="/kepatuhan?status=semua"');
    const none = text(await list([], { filter: null, total: 24, papers: { past: 0, soon: 0, report: 0 } }));
    expect(none).toContain("Tidak ada yang perlu diurus sekarang.");
    expect(none).not.toContain("dokumen cabang");
    expect(text(await list([], { filter: null, total: 24, papers: { past: 0, soon: 3, report: 0 } }))).toContain("3 dokumen cabang habis dalam 60 hari.");
  });
  it("missing papers that hold real patients are never called not urgent", async () => {
    const noneHolding = text(await list([], { filter: null, missing: 4, holding: 0, total: 24 }));
    expect(noneHolding).toContain("4 kewajiban belum ada buktinya. Tidak mendesak: yang terkunci hanya fitur yang memerlukannya.");
    const allHolding = text(await list([], { filter: null, missing: 2, holding: 2, total: 24 }));
    expect(allHolding).toContain("2 kewajiban belum ada buktinya. Semuanya harus disetujui sebelum klinik melayani pasien asli.");
    expect(allHolding).not.toContain("Tidak mendesak");
    const someHolding = text(await list([], { filter: null, missing: 9, holding: 3, total: 24 }));
    expect(someHolding).toContain("9 kewajiban belum ada buktinya. 3 di antaranya harus disetujui sebelum klinik melayani pasien asli; yang lain hanya mengunci fiturnya sendiri.");
    expect(someHolding).not.toContain("Tidak mendesak");
  });
  it("what is due: ended, ending within 60 days, refused, taken back, or waiting for this reader; never missing evidence or a duty of KlinikMu", async () => {
    const { isDue } = await import("../../src/app/(app)/kepatuhan/wording");
    const now = Date.parse("2026-12-25T03:00:00Z");
    const at = (o: Partial<RegisterRow>) => isDue(filed("approved", o), now);
    expect([at({ validUntil: "2027-02-10" }), at({ validUntil: "2027-06-01" }), at({ validUntil: null })]).toEqual([true, false, false]);
    for (const status of ["expired", "rejected", "revoked"] as const) expect(at({ status }), status).toBe(true);
    expect(at({ status: "missing" })).toBe(false);
    expect([at({ status: "submitted", mayDecide: true }), at({ status: "submitted", mayDecide: false }), at({ status: "submitted", mayAct: false })]).toEqual([true, false, true]);
    expect(at({ status: "expired", scope: "vendor" })).toBe(false);
  });
});
