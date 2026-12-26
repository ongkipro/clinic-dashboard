// Data Cabang pages (UX-2, package P3), rendered with a fake context and database: a refused page keeps one main and one title, a branch
// shows one tab at a time with its facts first, one notice names what the licence data misses, and the manager gets no form they may not
// use. The real path is tests/ui/cabang.spec.ts (browser), tests/isolation/cases/cabang.cases.ts and tests/scheduling/live-appointments.test.ts.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const B = "00000000-0000-4000-8000-0000000000b1";
const io = vi.hoisted(() => ({ role: "owner", branches: [] as Record<string, unknown>[], hours: [] as unknown[], rooms: [] as unknown[], history: [] as unknown[], staff: [] as unknown[], closing: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("not-found"); }, usePathname: () => "/", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("../../src/modules/org/context/store", () => ({
  appPool: async () => ({}),
  requestContext: async () => ({ kind: "ok", active: { branches: io.branches.map((b) => ({ id: b.id })), context: { tenantId: "00000000-0000-4000-8000-000000000001", actingRole: io.role, staffId: "00000000-0000-4000-8000-000000000021", activeBranchId: null } } }),
}));
vi.mock("../../src/modules/catalog/catalog", () => ({ commercialCatalog: async () => [{ itemId: B, kind: "service", name: "Facial", code: "FAC" }] }));
vi.mock("../../src/modules/org/staff/staff", () => ({ listStaff: async () => io.staff }));
vi.mock("../../src/db/rls/context", () => ({
  withTenantContext: async (_p: unknown, _c: unknown, fn: (db: unknown) => Promise<unknown>) => fn({
    query: async (sql: string) => ({
      rows: /from branches order by/.test(sql) || /from branches where/.test(sql) ? io.branches
        : /branch_copy_preview/.test(sql) ? [{ r: [] }] // PF-7: no other branch to copy from
        : /clock_timestamp/.test(sql) ? [{ d: "2026-12-23" }]
          : /from branch_hours/.test(sql) ? io.hours
            : /from rooms/.test(sql) ? io.rooms
              : /branch_history/.test(sql) ? [{ r: io.history }] : /branch_close_get/.test(sql) ? [{ r: io.closing }] : [],
    }),
  }),
}));

const branch = (over: object = {}) => ({ id: B, code: "KMG", name: "Cabang Kemang", timezone: "Asia/Jakarta", address: "Jl. Kemang 1", whatsapp_number: "+6281100001001", ...over });
const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const person = (staffId: string, name: string, role: string, branchIds = [B], active = true) => ({ staffId, name, active, roles: [{ role, branchIds }] });
type El = { type: (p: unknown) => Promise<unknown>; props: { children: El } };
async function render(mod: { default: (p: never) => unknown }, q: Record<string, string> = {}) {
  const el = mod.default({ params: Promise.resolve({ id: B }), searchParams: Promise.resolve(q) } as never) as El;
  const body = (el.type as unknown) === "main" ? (el.props.children as unknown as El[])[1].props.children : el.props.children;
  return renderToStaticMarkup((await body.type(body.props)) as never);
}
// The cards of the page, without the column of Pengaturan sections (whose phone form is a button).
const cards = (html: string) => (html.includes("<section") ? html.slice(html.indexOf("<section")) : "");
const list = () => import("../../src/app/(app)/pengaturan/cabang/page");
const detail = () => import("../../src/app/(app)/pengaturan/cabang/[id]/page");
const count = (html: string, tag: string) => html.match(new RegExp(`<${tag}[ >]`, "g"))?.length ?? 0;

beforeEach(() => { io.role = "owner"; io.branches = [branch()]; io.hours = []; io.rooms = []; io.history = []; io.staff = [person("s1", "dr. Ayu", "facility_head")]; io.closing = { closed_by: null, code_used: true, last: false, left: [] }; });

describe("a role without access", () => {
  it.each(["fo_cashier", "doctor", "finance", "auditor", "bc"])("%s: one main, one title, the refusal and nothing of the branch", async (role) => {
    io.role = role;
    for (const page of [await list(), await detail()]) {
      const html = await render(page);
      expect([count(html, "main"), count(html, "h1")]).toEqual([1, 1]);
      expect(text(html)).toContain("Anda tidak memiliki akses ke data cabang.");
      expect(text(html)).toMatch(/^Data Cabang Alamat, jam buka/);
      expect(text(html)).toContain("Halaman ini untuk peran Owner, Admin Pusat, atau Manajer.");
      expect(html).not.toContain("Kemang");
    }
  });
});

describe("Data Cabang", () => {
  it("says once per branch that its licence data is incomplete; only who may add a branch gets Tambah Cabang", async () => {
    const html = await render(await list());
    expect(html).not.toContain("#izin");
    expect(html).toContain(">Tambah Cabang</button>");
    io.role = "manager";
    expect(await render(await list())).not.toContain("Tambah Cabang");
  });
  it("stands in the column of Pengaturan, which marks the open section; every tab of a branch marks the one entry of the branches", async () => {
    const current = (html: string) => [...html.matchAll(/<a[^>]*aria-current="page"[^>]*>(.*?)<\/a>/g)].map((m) => m[1].replace(/<[^>]+>/g, "").trim());
    expect(current(await render(await list()))).toEqual(["Data Cabang"]);
    for (const [bagian, section] of [["profil", "Data Cabang"], ["jam", "Data Cabang"], ["ruang", "Data Cabang"]]) {
      expect(current(await render(await detail(), { bagian }))).toContain(section);
    }
  });
  it("without a branch, the menu entries lead to the list, which says what to do", async () => {
    io.branches = [];
    for (const page of [await import("../../src/app/(app)/pengaturan/cabang/jam/page"), await import("../../src/app/(app)/pengaturan/cabang/ruang/page")]) {
      await expect(render(page)).rejects.toThrow(/^redirect \/pengaturan\/cabang$/);
    }
    expect(text(await render(await list()))).toContain("Belum ada cabang. Mulai dengan Tambah Cabang.");
    io.branches = [branch()];
    await expect(render(await import("../../src/app/(app)/pengaturan/cabang/ruang/page"))).rejects.toThrow(`redirect /pengaturan/cabang/${B}?bagian=ruang`);
  });
});

describe("a branch", () => {
  it("opens on Profil with facts, no open form of a section; an unknown tab does too", async () => {
    for (const q of [{}, { bagian: "lain" }] as Record<string, string>[]) {
      const html = await render(await detail(), q);
      expect(html).not.toMatch(/<form[^>]*aria-label="(Identitas|Nomor|Lokasi|Tayang)/);
      expect(text(html)).toContain("+62 811-0000-1001");
      expect(html).toContain('aria-label="Ubah Identitas cabang"');
      expect(html).toMatch(/aria-current="page"[^>]*>Profil/);
      expect(html).not.toContain("—");
    }
  });
  it("Situs says the branch is not on the site while it has no start date", async () => {
    expect(text(await render(await detail()))).toContain("belum tampil di situs klinik karena tanggal mulai belum diisi");
    expect(text(await render(await detail()))).not.toContain("hanya bisa diubah");
    io.branches = [branch({ publish_from: new Date("2026-12-01T00:00:00Z") })];
    const t = text(await render(await detail()));
    expect(t).toContain("tampil di situs klinik pada rentang tanggal ini.");
    expect(t).toMatch(/Tayang mulai 1 Des 2026 Tayang sampai Tanpa batas/);
  });
  it("one notice names what is missing, and claims a missing SATUSEHAT credential only when it is missing", async () => {
    const t = text(await render(await detail()));
    expect(t.match(/Cabang belum punya kredensial SATUSEHAT/g)).toHaveLength(1);
    expect(t).not.toContain("Data izin belum lengkap");
    expect(t).toContain("Belum diisi: nomor izin, NIB, penanggung jawab, ID SATUSEHAT.");
    io.branches = [branch({ satusehat_org_id: "org", licence_number: "1", responsible_staff_id: "s1" })];
    const u = text(await render(await detail()));
    expect(u).not.toContain("kredensial SATUSEHAT");
    expect(u).toContain("Data izin belum lengkap . Belum diisi: NIB.");
    io.branches = [branch({ satusehat_org_id: "org", licence_number: "1", responsible_staff_id: "s1", nib: "1234567890123" })];
    const v = text(await render(await detail(), { bagian: "izin" }));
    expect(v).toContain("Data izin lengkap");
    expect(v).not.toContain("Belum diisi:");
    expect(v).toContain("dr. Ayu");
    expect(v).not.toContain("perlu diganti");
    // The list holds who may be chosen, and only for who may change the licence data.
    io.branches = [branch({ satusehat_org_id: "org", licence_number: "1", responsible_staff_id: "s2", nib: "1234567890123" })];
    expect(text(await render(await detail(), { bagian: "izin" }))).toContain("Staf yang dipilih tidak ditemukan");
    io.role = "manager";
    expect(text(await render(await detail(), { bagian: "izin" }))).toContain("Penanggung jawab Sudah dipilih");
  });
  it("Penanggung jawab: only active facility heads of this branch are offered; a stored wrong person stays, marked, with a warning on every tab", async () => {
    io.staff = [person("s1", "dr. Ayu", "facility_head"), person("s2", "Kasir Budi", "fo_cashier"), person("s3", "dr. Cabang Lain", "facility_head", ["b9"]), person("s4", "dr. Lama", "facility_head", [B], false)];
    const open = await render(await detail(), { bagian: "izin" });
    expect(open).toContain("<form"); // incomplete, so the form is open
    expect(text(open)).toContain("Hanya staf aktif dengan peran Penanggung Jawab Klinik di cabang ini.");
    const offered = async () => (await (await import("../../src/app/(app)/pengaturan/cabang/data")).loadBranch(B)) as { staff: unknown[] };
    expect((await offered()).staff).toEqual([{ id: "s1", name: "dr. Ayu" }]);
    io.branches = [branch({ responsible_staff_id: "s2" })];
    expect((await offered()).staff).toEqual([{ id: "s1", name: "dr. Ayu" }, { id: "s2", name: "Kasir Budi", unfit: true }]);
    for (const bagian of ["profil", "izin"]) expect(text(await render(await detail(), { bagian }))).toContain("Penanggung jawab perlu diganti . Kasir Budi bukan staf aktif dengan peran Penanggung Jawab Klinik di cabang ini.");
    io.role = "manager"; // cannot change it
    expect(text(await render(await detail()))).not.toContain("perlu diganti");
    io.role = "owner";
    io.staff = [];
    io.branches = [branch()];
    expect(text(await render(await detail(), { bagian: "izin" }))).toContain("Belum ada staf dengan peran Penanggung Jawab Klinik di cabang ini. Beri peran itu dulu di Data Staf");
  });
  it("Terapkan ke semua hari copies Senin as filled, or says what is missing first", async () => {
    const { copyMonday } = await import("../../src/app/(app)/pengaturan/cabang/week-fields");
    const day = (a = "", b = "", c = "", d = "") => ({ "0_open": a, "0_close": b, "1_open": c, "1_close": d });
    expect(copyMonday(day())).toEqual({ says: "Isi jam Senin dulu." });
    expect(copyMonday(day("09:00")).day).toBeUndefined();
    expect(copyMonday(day("09:00", "12:00", "13:00")).says).toBe("Lengkapi jam Buka dan Tutup hari Senin dulu.");
    expect(copyMonday(day("09:00", "20:00"))).toMatchObject({ day: day("09:00", "20:00"), says: expect.stringContaining("belum disimpan") });
  });
  it("Jam Buka is a table from Senin with closed days named", async () => {
    io.hours = [{ weekday: 1, opens: "09:00", closes: "12:00" }, { weekday: 1, opens: "13:00", closes: "20:00" }];
    const t = text(await render(await detail(), { bagian: "jam" }));
    expect(t).toMatch(/Senin 09\.00–12\.00, 13\.00–20\.00 Selasa Tutup .* Minggu Tutup/);
    expect(t).toContain("Hari ini di cabang: Rabu, 23 Des 2026.");
  });
  it("a room is a row with Ubah and Nonaktifkan; an inactive one says so", async () => {
    io.rooms = [{ id: "r1", name: "Ruang A", kind: "treatment", satusehat_location_id: null, is_active: true }, { id: "r2", name: "Ruang B", kind: "treatment", satusehat_location_id: null, is_active: false }];
    const html = await render(await detail(), { bagian: "ruang" });
    for (const name of ["Ubah Ruang A", "Nonaktifkan Ruang A", "Ubah Ruang B", "Aktifkan Ruang B"]) expect(html).toContain(`aria-label="${name}"`);
    expect(text(html).match(/Nonaktif(?!kan)/g)).toHaveLength(1);
  });
  it("the manager changes hours, closures and rooms and only reads the rest; Riwayat is the Owner's", async () => {
    io.role = "manager";
    for (const bagian of ["profil", "layanan", "izin"]) {
      const html = cards(await render(await detail(), { bagian }));
      expect(html).toContain("<h2");
      expect(html).not.toMatch(/<form|<button/);
    }
    expect(await render(await detail(), { bagian: "jam" })).toContain('aria-label="Ubah Jam buka"');
    // A read-only tab and the notice say who may fill it in.
    for (const bagian of ["profil", "layanan", "izin"]) expect(text(await render(await detail(), { bagian }))).toContain("Bagian ini hanya bisa diubah oleh Owner atau Admin Pusat.");
    const jam = text(await render(await detail(), { bagian: "jam" }));
    expect(jam).toContain("Diisi oleh Owner atau Admin Pusat.");
    expect(jam).not.toContain("hanya bisa diubah");
    expect(await render(await detail(), { bagian: "riwayat" })).not.toMatch(/Riwayat|Perubahan Terakhir/);
    io.role = "owner";
    io.history = [{ at: "2026-12-23T03:00:00Z", section: "hours", by: "Rani", changes: [{ key: "1", before: "09.00–17.00", after: null }] }, { at: "2026-12-22T03:00:00Z", section: "rooms", by: null, changes: null }];
    const history = text(await render(await detail(), { bagian: "riwayat" }));
    expect(history).toMatch(/Jam buka diubah Senin\s*: 09\.00–17\.00 → menjadi tutup/);
    expect(history).toContain("Ruang diubah");
  });
  it("Tutup Cabang: what still has to be finished stands first with its page and no button; nothing left, it asks; closed, it can open again", async () => {
    io.closing = { closed_by: null, code_used: false, last: false, left: [{ kind: "appointments", n: 3, after: 2, stops: true }, { kind: "staff", n: 4, after: 0, stops: false }] };
    const busy = await render(await detail());
    expect(text(busy)).toMatch(/Selesaikan dulu sebelum ditutup 3 janji temu belum selesai, 2 sesudah hari terakhir/);
    expect(text(busy)).toContain("4 staf masih ditugaskan di cabang ini");
    expect(busy).toContain('href="/jadwal/daftar"');
    expect(busy).not.toContain(">Tutup Cabang</button>");
    expect(busy).toContain('aria-label="Perbaiki kode cabang"');
    io.closing = { closed_by: null, code_used: true, last: false, left: [] };
    const free = await render(await detail());
    expect(free).toContain(">Tutup Cabang</button>");
    expect(free).not.toContain("Perbaiki kode cabang");
    io.closing = { closed_by: null, code_used: true, last: true, left: [] };
    expect(text(await render(await detail()))).toContain("satu-satunya cabang yang masih buka");
    io.closing = { closed_by: "Rani", code_used: true, last: false, left: [] };
    io.branches = [branch({ closed_at: new Date("2026-12-20T03:00:00Z"), last_day: "2026-12-19" })];
    const closed = await render(await detail());
    expect(text(closed)).toContain("Ditutup 20 Des 2026 oleh Rani. Hari terakhir buka 19 Des 2026.");
    expect(closed).toContain(">Buka Lagi</button>");
    expect(text(closed)).not.toContain("Belum diisi: nomor izin");
    io.role = "manager";
    expect(text(await render(await detail()))).not.toMatch(/Tutup Cabang|Buka Lagi/);
  });
});

describe("answers of the actions", () => {
  it("a refused Layanan save gives back every ticked box", async () => {
    const { servicesAction } = await import("../../src/app/(app)/pengaturan/cabang/actions");
    const f = new FormData(); // no rendered context: refused as stale
    const other = B.replace("b1", "b2");
    f.set("branch", B); f.append("item", B); f.append("item", other);
    expect((await servicesAction({}, f)).values).toEqual({ item: `${B},${other}` });
  });
  it("outside hours: the whole appointment must fit one interval of its branch-local day", async () => {
    const { outside } = await import("../../src/app/(app)/pengaturan/cabang/outside-hours");
    const now = new Date("2026-12-20T00:00:00Z");
    const a = (id: string, from: string, to: string, over: object = {}) => ({ id, state: "booked", startsAt: new Date(from), endsAt: new Date(to), holdUntil: null, ...over });
    const rows = [
      a("inside", "2026-12-21T09:00:00+09:00", "2026-12-21T12:00:00+09:00"),
      a("over the break", "2026-12-21T11:30:00+09:00", "2026-12-21T13:30:00+09:00"),
      a("early", "2026-12-21T08:59:00+09:00", "2026-12-21T09:30:00+09:00"),
      a("until midnight", "2026-12-21T23:00:00+09:00", "2026-12-22T00:00:00+09:00"),
      a("past midnight", "2026-12-21T23:30:00+09:00", "2026-12-22T00:30:00+09:00"),
      a("closed day", "2026-12-22T09:00:00+09:00", "2026-12-22T10:00:00+09:00"),
      a("cancelled", "2026-12-22T09:00:00+09:00", "2026-12-22T10:00:00+09:00", { state: "cancelled" }),
      a("expired hold", "2026-12-22T09:00:00+09:00", "2026-12-22T10:00:00+09:00", { state: "held", holdUntil: new Date("2026-12-19T00:00:00Z") }),
      a("ended", "2026-12-15T09:00:00+09:00", "2026-12-15T10:00:00+09:00"),
    ];
    const week = [{ weekday: 1, opens: "09:00", closes: "12:00" }, { weekday: 1, opens: "13:00", closes: "24:00" }];
    expect(outside(rows as never, week, "Asia/Jayapura", now).map((x) => x.id)).toEqual(["over the break", "early", "past midnight", "closed day"]);
  });
});
