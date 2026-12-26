// N07 pages rendered with a fake context and database: Tambah / Perpanjang Kredensial, Periksa Sendiri, Dokumen Cabang and the waiting Owner
// grants. Who sees what, what a refusal says, and what the actions answer before the database. The commands: tests/org/clinic-opening.test.ts;
// other clinics: tests/isolation; the browser: tests/ui/staf-kredensial.spec.ts.
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const io = vi.hoisted(() => ({ role: "owner", staff: {} as Record<string, unknown>, papers: [] as unknown[], changes: [] as unknown[], fail: null as unknown, calls: [] as unknown[] }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("not-found"); }, usePathname: () => "/", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("../../src/modules/org/context/store", () => ({
  appPool: async () => ({}),
  requestContext: async () => ({ kind: "ok", active: { branches: [{ id: "00000000-0000-4000-8000-0000000000b1" }], context: { tenantId: "00000000-0000-4000-8000-000000000001", actingRole: io.role, staffId: "00000000-0000-4000-8000-000000000021", activeBranchId: null } } }),
}));
vi.mock("../../src/db/rls/context", () => ({ withTenantContext: async (_p: unknown, _c: unknown, fn: (db: unknown) => Promise<unknown>) => fn({}) }));
vi.mock("../../src/modules/org/branches/branches", async (orig) => ({ ...(await orig<object>()), listBranches: async () => [{ id: "00000000-0000-4000-8000-0000000000b1", name: "Cabang Kemang" }, { id: "00000000-0000-4000-8000-0000000000b2", name: "Cabang Senopati" }] }));
vi.mock("../../src/modules/org/staff/page-data", async (orig) => ({ ...(await orig<object>()), loadStaffDetail: async () => io.staff }));
const act = async (...a: unknown[]) => { io.calls.push(a); if (io.fail) throw io.fail; return { credentialId: "x", paperId: "x", replayed: false }; };
vi.mock("../../src/modules/compliance/papers", async (orig) => ({ ...(await orig<object>()), listPapers: async () => io.papers, openChanges: async () => io.changes, recordPaper: act }));
vi.mock("../../src/modules/org/licences/alone", async (orig) => ({ ...(await orig<object>()), verifyCredentialAlone: act }));
vi.mock("../../src/modules/org/licences/licences", async (orig) => ({ ...(await orig<object>()), recordCredential: act }));

const { CredentialError } = await import("../../src/modules/org/licences/licences");
const { PaperError } = await import("../../src/modules/compliance/papers");
const B1 = "00000000-0000-4000-8000-0000000000b1";
const CTX = { t: "00000000-0000-4000-8000-000000000001", r: "owner", b: "" };
const cred = (over: object = {}) => ({ id: id(1), staffId: id(9), kind: "sip", number: "SIP-1", issuer: "Dinas Kesehatan", profession: "dokter", scope: null, branchId: B1, validFrom: "2025-01-01", expiresOn: "2027-01-01",
  state: "verified", superseded: false, replaced: false, selfChecked: false, ...over });
const staff = (over: object = {}) => ({ kind: "ok", staff: { staffId: id(9), name: "dr. Sari", active: true, roles: [{ role: "doctor", branchIds: [B1] }] }, branches: [{ id: B1, name: "Cabang Kemang" }], credentials: [cred()], decidable: {}, proofs: [],
  today: "2026-12-24", clinical: true, clinicalBranchIds: [B1], canRecord: true, ctx: CTX, ...over });
const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
type El = { props: { children: El }; type: (p: unknown) => Promise<unknown> };
async function render(mod: { default: (p: never) => unknown }, params: object, q: object = {}) {
  const main = mod.default({ params: Promise.resolve(params), searchParams: Promise.resolve(q) } as never) as El;
  const body = main.props.children.props.children;
  return renderToStaticMarkup((await body.type(body.props)) as never);
}
const form = (o: Record<string, string | File>) => { const f = new FormData(); for (const [k, v] of Object.entries({ ctx_t: CTX.t, ctx_r: io.role, ctx_b: "", ...o })) f.append(k, v); return f; };
const PDF = () => new File(["%PDF-1.4"], "izin.pdf", { type: "application/pdf" });
beforeEach(() => { io.role = "owner"; io.staff = staff(); io.papers = []; io.changes = []; io.fail = null; io.calls = []; });

describe("Tambah / Perpanjang Kredensial", () => {
  const page = () => import("../../src/app/(app)/staf/[id]/kredensial/baru/page");
  it("renews from the old permit: its kind, profession and branch are fixed and it is named under Menggantikan", async () => {
    const html = await render(await page(), { id: id(9) }, { ganti: id(1) });
    expect(text(html)).toContain("Perpanjang SIP");
    expect(text(html)).toContain("SIP SIP-1, Cabang Kemang");
    for (const [n, v] of [["replaces", id(1)], ["kind", "sip"], ["profession", "dokter"], ["branch_id", B1]]) expect(html).toContain(`<input type="hidden" name="${n}" value="${v}"/>`);
    expect(html).toContain('value="Dinas Kesehatan"');
  });
  it("a permit that already has its successor, and an unknown one, are not renewed again", async () => {
    io.staff = staff({ credentials: [cred({ replaced: true })] });
    for (const ganti of [id(1), id(5)]) expect(text(await render(await page(), { id: id(9) }, { ganti }))).toContain("tidak bisa diperpanjang lagi");
  });
  it("a renewal that was just saved is confirmed, not refused", async () => {
    io.staff = staff({ credentials: [cred({ replaced: true }), cred({ id: id(5), number: "SIP-2", state: "pending", replaces: id(1) })] });
    const out = text(await render(await page(), { id: id(9) }, { ganti: id(1) }));
    expect(out).toContain("SIP SIP-2 sudah dicatat dan menunggu pemeriksaan");
    expect(out).not.toContain("tidak bisa diperpanjang lagi");
  });
  it("who may not record gets the reason, no form", async () => {
    io.staff = staff({ canRecord: false });
    const html = await render(await page(), { id: id(9) });
    expect(html).not.toContain("<form");
    expect(text(html)).toContain("Minta Owner atau Admin Pusat");
    io.staff = { kind: "forbidden" };
    expect(await render(await page(), { id: id(9) })).not.toContain("<form");
  });
  it("a second SIP while one is active says which one to choose", async () => {
    const { recordCredentialAction } = await import("../../src/app/(app)/staf/kredensial-actions");
    io.fail = new CredentialError("ERR_VERSION_CONFLICT", "credential_exists");
    const send = (kind: string, branch_id: string) => recordCredentialAction({}, form({ key: id(7), staff_id: id(9), kind, profession: "dokter", branch_id, number: "SIP-2", issuer: "Dinas Kesehatan", valid_from: "2026-12-01", expires_on: "2027-12-01" }));
    expect((await send("sip", B1)).error).toBe("Masih ada SIP aktif untuk cabang ini. Pilih SIP lama di Menggantikan.");
    expect((await send("str", "")).error).toBe("Masih ada STR aktif. Pilih STR lama di Menggantikan.");
  });
});

describe("Periksa Sendiri", () => {
  const page = () => import("../../src/app/(app)/staf/[id]/kredensial/[kredensial]/periksa/page");
  const at = { id: id(9), kredensial: id(1) };
  it("opens only while the database says nobody else can", async () => {
    io.staff = staff({ credentials: [cred({ state: "pending" })], decidable: { [id(1)]: { ok: false, why: "alone" } } });
    const html = await render(await page(), at);
    expect(html).toContain('type="file"');
    expect(html).toContain('name="note"');
    expect(text(html)).toContain("Nyatakan Sudah Diperiksa");
    for (const d of [{ ok: false, why: "facility_head" }, { ok: true, why: null }]) {
      io.staff = staff({ credentials: [cred({ state: "pending" })], decidable: { [id(1)]: d } });
      expect(await render(await page(), at)).not.toContain("<form");
    }
    // a permit that is checked says so and leads back (d-start: the answer of the form used to turn into "tidak menunggu pemeriksaan")
    io.staff = staff();
    const done = await render(await page(), at);
    expect(text(done)).toContain("Izin ini sudah diperiksa dan berlaku.");
    expect(done).toContain(`href="/staf/${id(9)}?bagian=izin"`);
    io.staff = staff({ credentials: [cred({ state: "rejected" })] });
    expect(text(await render(await page(), at))).toContain("sudah tidak menunggu pemeriksaan");
    await expect(render(await page(), { ...at, kredensial: id(3) })).rejects.toThrow("not-found");
  });
  it("asks for the file, the note and the statement before anything is sent, and says who can check it when somebody else can", async () => {
    const { verifyAloneAction } = await import("../../src/app/(app)/staf/kredensial-actions");
    const ok = { key: id(7), id: id(1), staff_id: id(9), note: "Dicocokkan dengan kartu asli", agree: "ya" };
    expect((await verifyAloneAction({}, form(ok))).error).toContain("Pilih foto atau berkas");
    expect((await verifyAloneAction({}, form({ ...ok, note: "ok", file: PDF() }))).error).toContain("Tulis catatan");
    expect((await verifyAloneAction({}, form({ ...ok, agree: "", file: PDF() }))).error).toContain("Centang");
    expect(io.calls).toEqual([]);
    io.fail = new CredentialError("ERR_FORBIDDEN", "other_verifier");
    expect((await verifyAloneAction({}, form({ ...ok, file: PDF() }))).error).toContain("Sekarang ada orang lain yang bisa memeriksa");
    io.fail = null;
    expect((await verifyAloneAction({}, form({ ...ok, file: PDF() }))).ok).toContain("sudah diperiksa");
  });
});

describe("Dokumen Cabang", () => {
  const list = () => import("../../src/app/(app)/kepatuhan/dokumen/page");
  const add = () => import("../../src/app/(app)/kepatuhan/dokumen/baru/page");
  const paper = (over: object = {}) => ({ id: id(2), branchId: B1, kind: "kontrak_limbah", number: null, issuer: "PT Limbah Uji", documentDate: "2026-01-02", validUntil: "2027-01-02", note: null, fileName: "a.pdf", recordedBy: "Owner", recordedAt: new Date(), current: true, daysLeft: 9, ...over });
  it("four papers per branch with their state; Catat only for Owner and Admin Pusat; the facility head sees their branch", async () => {
    io.papers = [paper()];
    const html = await render(await list(), {});
    expect(text(html).match(/Belum dicatat/g)).toHaveLength(7);
    expect(text(html)).toContain("Segera habis, 2 Jan 2027");
    expect(html).toContain(`/kepatuhan/dokumen/baru?cabang=${B1}&amp;jenis=kontrak_limbah`);
    expect(html).toContain(`/kepatuhan/dokumen/berkas/${id(2)}`);
    expect(text(html)).toContain("tidak menghentikan layanan");
    io.role = "facility_head";
    const fh = await render(await list(), {});
    expect(fh).not.toContain("/baru");
    expect(fh).not.toContain("Senopati");
    expect(await render(await add(), {}, { cabang: B1, jenis: "akreditasi" })).not.toContain("<form");
  });
  it.each(["manager", "finance", "fo_cashier", "doctor", "bc", "marketing"])("%s reads nothing", async (role) => {
    io.role = role;
    io.papers = [paper()];
    const html = await (await import("../../src/app/(app)/kepatuhan/dokumen/data")).loadPapers();
    expect(html).toEqual({ kind: "forbidden", role });
  });
  it("the form is for one paper of one branch; anything else is not found", async () => {
    const html = await render(await add(), {}, { cabang: B1, jenis: "akreditasi" });
    expect(text(html)).toContain("Lembaga akreditasi");
    for (const q of [{ cabang: id(77), jenis: "akreditasi" }, { cabang: B1, jenis: "bukan" }, {}]) await expect(render(await add(), {}, q)).rejects.toThrow("not-found");
  });
  it("an SOP, a contract and another paper stand under their own name; a renewal keeps the name; a private one says so", async () => {
    const sop = paper({ id: id(3), kind: "sop", title: "SOP sterilisasi alat", validUntil: null, daysLeft: null });
    const old = paper({ id: id(4), kind: "perjanjian", title: "Sewa lama", validUntil: "2026-01-02", daysLeft: -90 });
    const contract = paper({ id: id(5), kind: "perjanjian", title: "Kontrak staf", private: true, validUntil: null, daysLeft: null });
    io.papers = [sop, old, contract];
    const html = await render(await list(), {});
    expect(text(html)).toContain("SOP sterilisasi alat");
    expect(text(html)).toContain("hanya Owner dan Admin Pusat");
    expect(html).toContain(`jenis=sop&amp;ganti=${id(3)}`);
    expect(html).not.toContain(`ganti=${id(4)}`); // 60 days past its end it stands under Dokumen sebelumnya
    const renew = await render(await add(), {}, { cabang: B1, jenis: "sop", ganti: id(3) });
    expect(renew).toMatch(/<input[^>]*readOnly=""[^>]*value="SOP sterilisasi alat"/i);
    expect(await render(await add(), {}, { cabang: B1, jenis: "perjanjian", ganti: id(5) })).toMatch(/<input[^>]*name="private"[^>]*checked=""/);
    expect(await render(await add(), {}, { cabang: B1, jenis: "sop" })).not.toMatch(/readOnly=""/i);
    await expect(render(await add(), {}, { cabang: B1, jenis: "sop", ganti: id(9) })).rejects.toThrow("not-found");
    // the save of a renewal reads this page again with the replaced paper in the address: the form (and its answer) stays
    io.papers = [{ ...sop, current: false }, paper({ id: id(6), kind: "sop", title: "SOP sterilisasi alat", validUntil: null, daysLeft: null })];
    expect(await render(await add(), {}, { cabang: B1, jenis: "sop", ganti: id(3) })).toMatch(/<input[^>]*readOnly=""[^>]*value="SOP sterilisasi alat"/i);
    io.papers = [sop, old, contract];
    const { recordPaperAction } = await import("../../src/app/(app)/kepatuhan/dokumen/actions");
    const base = { key: id(7), branch: B1, kind: "sop", issuer: "Owner", document_date: "2026-01-02", file: PDF() };
    expect((await recordPaperAction({}, form(base))).error).toBe("Isi nama dokumennya, 2 sampai 120 huruf.");
    expect((await recordPaperAction({}, form({ ...base, title: "SOP sterilisasi alat", private: "1" }))).ok).toBe("SOP sterilisasi alat disimpan.");
    expect(io.calls.at(-1)).toMatchObject([expect.anything(), id(7), B1, { title: "SOP sterilisasi alat", private: false }]); // only a contract can be private
  });
  it("a change of doctor or responsible person asks for the report, with the button only for who may record it", async () => {
    io.changes = [{ id: id(6), branchId: B1, name: "dr. Uji Baru", part: "doctor", change: "start", on: "2026-12-20" }];
    const html = await render(await list(), {});
    expect(text(html)).toContain("dr. Uji Baru mulai praktik di cabang ini, tercatat 20 Des 2026");
    expect(html).toContain("Catat Bukti Lapor");
    io.role = "auditor";
    const au = await render(await list(), {});
    expect(text(au)).toContain("dr. Uji Baru");
    expect(au).not.toContain("Catat Bukti Lapor");
  });
  it("Jam Buka: days open under 8 hours are named, closed days are not", async () => {
    const { shortDays } = await import("../../src/app/(app)/pengaturan/cabang/labels");
    const h = (weekday: number, opens: string, closes: string) => ({ weekday, opens, closes });
    expect(shortDays([h(1, "09:00", "17:00"), h(2, "10:00", "13:00"), h(2, "14:00", "18:00"), h(6, "10:00", "14:00"), h(0, "16:00", "24:00")])).toEqual([2, 6]);
  });
  it("a refusal says which field; the end date is asked only where the paper has one", async () => {
    const { recordPaperAction } = await import("../../src/app/(app)/kepatuhan/dokumen/actions");
    const base = { key: id(7), branch: B1, kind: "akreditasi", issuer: "Lembaga Uji", document_date: "2026-01-02", file: PDF() };
    expect((await recordPaperAction({}, form(base))).error).toBe("Isi tanggal Berlaku sampai seperti di dokumennya.");
    expect((await recordPaperAction({}, form({ ...base, document_date: "2026-02-31" }))).error).toBe("Isi tanggal dokumen.");
    expect(io.calls).toEqual([]);
    expect((await recordPaperAction({}, form({ ...base, kind: "sertifikat_standar" }))).ok).toBe("Sertifikat standar disimpan.");
    expect((await recordPaperAction({}, form({ ...base, valid_until: "2027-01-02" }))).ok).toContain("Pengingat muncul 60, 30 dan 7 hari");
    io.fail = new PaperError("ERR_FORBIDDEN");
    expect((await recordPaperAction({}, form({ ...base, valid_until: "2027-01-02" }))).error).toContain("Hanya Owner atau Admin Pusat");
  });
});

describe("Dokumen Cabang: an older paper", () => {
  it("says so while the date is typed: the last one recorded is the one that reminds", async () => {
    const { olderNote } = await import("../../src/app/(app)/kepatuhan/dokumen/wording");
    expect(olderNote("2026-01-02", "2024-05-01")).toBe("Tanggal ini lebih lama dari dokumen yang sekarang (2 Jan 2026). Dokumen yang terakhir disimpan yang dipakai untuk pengingat.");
    for (const [before, typed] of [["2026-01-02", "2026-01-02"], ["2026-01-02", "2026-03-01"], ["2026-01-02", ""], [undefined, "2024-05-01"]]) expect(olderNote(before, typed!)).toBeNull();
  });
});

describe("Terapkan ke semua hari", () => {
  it("a press that copies nothing leaves the other days as they were typed since the last copy", async () => {
    const { copyMonday, pressed } = await import("../../src/app/(app)/pengaturan/cabang/week-fields");
    const senin = { "0_open": "09:00", "0_close": "17:00", "1_open": "", "1_close": "" };
    const one = pressed({ n: 0 }, copyMonday(senin));
    expect(one).toMatchObject({ n: 1, day: senin });
    const none = pressed(one, copyMonday({ ...senin, "0_close": "" })); // n remounts the fields, so it must stay
    expect(none).toMatchObject({ n: 1, day: senin, says: "Lengkapi jam Buka dan Tutup hari Senin dulu." });
    expect(pressed(none, copyMonday(senin)).n).toBe(2);
  });
});

describe("Menunggu jawaban on Pengguna & Akses", () => {
  it("names the person, the day it lapses and Batalkan; nothing waits, nothing shows", async () => {
    const { OwnerGrants } = await import("../../src/app/(app)/pengguna-akses/owner-grants");
    const html = renderToStaticMarkup(h(OwnerGrants, { ctx: CTX as never, grants: [{ requestId: id(4), name: "Rina", asked: "1 Des 2026", until: "15 Des 2026" }] }));
    expect(text(html)).toContain("Rina");
    expect(text(html)).toContain("Berlaku sampai 15 Des 2026.");
    expect(html).toContain('aria-label="Batalkan permintaan Owner untuk Rina"');
    expect(renderToStaticMarkup(h(OwnerGrants, { ctx: CTX as never, grants: [] }))).toBe("");
  });
});
