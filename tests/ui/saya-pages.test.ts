// Saya pages (PR-84, UX-16, UX-48, package 13b), rendered with a fake context and database: a value shows once, a link to Ganti Cabang or
// Ganti Peran shows only where there is a choice, an Owner grant that waits stays reachable for a person with one role (DEC-031 D7), and
// an explanation stands only above rows. The browser path is context, owner-grant, akses-vendor and komisi.spec.ts.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ ctx: null as unknown, rows: ((): unknown[] => []) as (sql: string) => unknown[], answer: {} as object, site: {} as { phone?: string; email?: string } }));
vi.mock("server-only", () => ({}));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), useActionState: () => [io.answer, () => undefined, false] }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, usePathname: () => "/", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
vi.mock("../../src/components/shell/shell", () => ({ SignOut: () => "Keluar" }));
vi.mock("../../src/app/klinikmu/_shell", () => ({ siteIdentity: async () => io.site }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => io.ctx, appPool: async () => ({}) }));
vi.mock("../../src/db/rls/context", async (orig) => ({ ...(await orig<object>()), withTenantContext: async (_p: unknown, _c: unknown, fn: (db: unknown) => Promise<unknown>) => fn({ query: async (sql: string) => ({ rows: io.rows(sql) }) }) }));

const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const A = { id: "00000000-0000-4000-8000-0000000000a1", name: "Cabang Satu" }, B = { id: "00000000-0000-4000-8000-0000000000b1", name: "Cabang Dua" };
const as = (role: string, over: { roles?: string[]; branches?: object[]; clinics?: object[]; branch?: string } = {}) => {
  io.ctx = { kind: "ok", active: { context: { tenantId: "00000000-0000-4000-8000-000000000001", actingRole: role, staffId: "00000000-0000-4000-8000-000000000021", activeBranchId: over.branch ?? A.id },
    clinic: { tenantId: "t", name: "PT Klinik" }, clinics: over.clinics ?? [{ tenantId: "t", name: "PT Klinik" }], roles: over.roles ?? [role], branches: over.branches ?? [A], staffName: "Sari", tenantWide: false } };
};
const GRANT = { request_id: "00000000-0000-4000-8000-0000000000c1", granted_by: "Ibu Ratna", granted_at: new Date("2026-12-01T03:00:00Z") };
const waiting = (sql: string) => (sql.includes("role_owner_grants_mine") ? [GRANT] : []);
type El = { type: (p: unknown) => Promise<unknown>; props: { children: El & El[] } };
// The page's one <Suspense><Body/></Suspense>, with or without a title before it.
async function render(mod: { default: (p: never) => unknown }, q: Record<string, string> = {}) {
  const kids = (mod.default({ searchParams: Promise.resolve(q) } as never) as El).props.children;
  const body = (Array.isArray(kids) ? kids[kids.length - 1] : kids).props.children;
  return renderToStaticMarkup((await body.type(body.props)) as never);
}
const switchBody = async (kind: "clinic" | "role" | "branch") =>
  renderToStaticMarkup((await (await import("../../src/app/(app)/saya/switch-page")).SwitchBody({ kind })) as never);

beforeEach(() => { io.rows = () => []; io.answer = {}; io.site = {}; as("finance"); });

describe("Saya", () => {
  const saya = async () => render(await import("../../src/app/(app)/saya/page"));
  it("one role, one branch: three groups at most, the values in the card, no switch rows", async () => {
    const out = await saya();
    expect([...out.matchAll(/<h2[^>]*>([^<]*)/g)].map((m) => m[1])).toEqual(["Akun", "Pekerjaan", "Klinik &amp; bantuan"]);
    expect(text(out)).toContain("PT Klinik · Cabang Satu · Sebagai Keuangan");
    expect(text(out)).toContain("Buka Ringkasan");
    expect(text(out)).not.toContain("Buka Ringkasan Keuangan");
    expect(out).not.toMatch(/\/saya\/(peran|cabang|klinik)"/);
  });
  it("several roles and branches: each value stands once, on the row that changes it", async () => {
    as("finance", { roles: ["finance", "auditor"], branches: [A, B] });
    const out = text(await saya());
    expect(out.split("Keuangan")).toHaveLength(2);
    expect(out.split("Cabang Satu")).toHaveLength(2);
  });
  it("an Owner grant that waits puts Ganti Peran on the page of a person with one role", async () => {
    io.rows = waiting;
    const out = await saya();
    expect(out).toContain('href="/saya/peran"');
    expect(text(out)).toContain("Ganti Peran Perlu jawaban");
    expect(text(out)).toContain("Sebagai Keuangan");
  });
});

describe("Ganti Peran, Ganti Cabang, Ganti Klinik", () => {
  it("one role: no Aktif line; a waiting Owner grant is shown and answerable", async () => {
    expect(await switchBody("role")).not.toContain("active-context");
    io.rows = waiting;
    const out = await switchBody("role");
    expect(text(out)).toContain("Ibu Ratna menunjuk Anda sebagai Owner");
    expect(text(out)).toContain("Terima Peran Owner Tolak");
    expect(text(out)).toContain("Anda hanya memiliki satu peran.");
  });
  it("the answer to a grant stays after its card is gone", async () => {
    io.answer = { ok: "Penunjukan Owner ditolak." };
    expect(await switchBody("role")).toMatch(/role="status"[^>]*data-slot="form-ok".*Penunjukan Owner ditolak\./);
  });
  it("one clinic: on to Ganti Cabang with several branches, else to Saya; two clinics: the choice", async () => {
    await expect(switchBody("clinic")).rejects.toThrow("redirect /saya");
    as("finance", { branches: [A, B] });
    await expect(switchBody("clinic")).rejects.toThrow("redirect /saya/cabang");
    as("finance", { clinics: [{ tenantId: "t", name: "PT Klinik" }, { tenantId: "u", name: "PT Lain" }] });
    expect(text(await switchBody("clinic"))).toContain("PT Lain");
  });
});

describe("Bantuan and Profil & Keamanan", () => {
  it("Bantuan says where a patient is searched as the search field does (PATIENT_SEARCHERS)", async () => {
    const { HELP } = await import("../../src/app/(app)/saya/bantuan/page");
    expect(HELP[0].items.find(([k]) => k === "Cari halaman")?.[1]).toBe("Ketik nama halaman atau aksi di kolom cari. Nama pasien juga bisa dicari di sana bila peran Anda membuka Daftar Pasien.");
  });
  it("offer the switch pages the Saya menu offers, and Ganti Peran while a grant waits", async () => {
    const { roleAndBranch, sayaPages } = await import("../../src/app/(app)/saya/switches");
    const ids = async () => roleAndBranch((await sayaPages((io.ctx as { active: never }).active)).pages).map((p) => p.href);
    expect(await ids()).toEqual([]);
    io.rows = waiting;
    expect(await ids()).toEqual(["/saya/peran"]);
    io.rows = () => [];
    as("finance", { roles: ["finance", "auditor"], branches: [A, B] });
    expect(await ids()).toEqual(["/saya/peran", "/saya/cabang"]);
  });
  it("Bantuan: the keyboard shortcuts are last and only from 700 px", async () => {
    const { default: Page, HELP } = await import("../../src/app/(app)/saya/bantuan/page");
    expect(HELP.at(-1)).toMatchObject({ title: "Pintasan papan ketik", wide: true });
    expect(renderToStaticMarkup(Page() as never).match(/max-\[700px\]:hidden/g)).toHaveLength(1);
  });
  it("Bantuan: KlinikMuContact renders phone and email links, phone only, or contract fallback", async () => {
    const { KlinikMuContact } = await import("../../src/app/(app)/saya/bantuan/contact");
    io.site = { phone: "+6281122334455", email: "bantuan@klinikmu.test" };
    const both = renderToStaticMarkup((await KlinikMuContact()) as never);
    expect(both).toContain('href="tel:+6281122334455"');
    expect(both).toContain('href="mailto:bantuan@klinikmu.test"');
    expect(text(both)).toContain(" · ");
    io.site = { phone: "+6281122334455" };
    const phoneOnly = renderToStaticMarkup((await KlinikMuContact()) as never);
    expect(phoneOnly).toContain('href="tel:+6281122334455"');
    expect(phoneOnly).not.toContain("mailto:");
    expect(text(phoneOnly)).not.toContain(" · ");
    io.site = {};
    expect(text(renderToStaticMarkup((await KlinikMuContact()) as never))).toBe("Nomor dan email KlinikMu belum tersedia di aplikasi. Nomornya ada di kontrak klinik Anda.");
  });
});

describe("Komisi Saya", () => {
  const row = (id: string, over: object) => ({ id, kind: "entitlement", at: "2026-12-05T03:00:00Z", type: "performer", amount: 75_000, item: "Facial", invoice: "INV-1", branch: "Cabang Satu", ...over });
  const day = (s: string) => s.slice(0, 10);
  it("rows per invoice in the reader's order; what the rows share stands once, what differs stays on the row", async () => {
    const { perInvoice } = await import("../../src/app/(app)/saya/komisi/model");
    const g = perInvoice([row("a", {}), row("b", { invoice: "INV-2" }), row("c", { branch: "Cabang Dua", kind: "adjustment", amount: "-25000" }), row("d", { invoice: null }), row("e", { invoice: null })] as never, day);
    expect(g.map((x) => [x.invoice, x.rows.map((r) => r.id).join(""), x.total])).toEqual([["INV-1", "ac", 50_000], ["INV-2", "b", 75_000], [null, "d", 75_000], [null, "e", 75_000]]);
    expect(g[0]).toMatchObject({ branch: null, at: "2026-12-05" });
  });
  it("the page names each invoice once and sums only a group of several rows", async () => {
    as("doctor");
    io.rows = () => [{ r: { role: "doctor", month: "2026-12", rows: [row("a", {}), row("b", { item: "Peeling" }), row("c", { invoice: "INV-2" })], lines: [], receivables: [], treatments: [], questions: [] } }];
    const out = text(await render(await import("../../src/app/(app)/saya/komisi/page")));
    expect(out.split("INV-1")).toHaveLength(2);
    expect(out.match(/Jumlah Rp/g)).toHaveLength(1);
    expect(out).toContain("Jumlah Rp150.000");
  });
});

describe("Akses KlinikMu", () => {
  const page = async () => render(await import("../../src/app/(app)/saya/akses-vendor/page"));
  const session = { id: "00000000-0000-4000-8000-0000000000d1", operator: "Rina", purpose: "Memeriksa data", scope: [{ table: "public.staff", class: "personal" }], state: "pending_approval", needs_approval: true, minutes: 30,
    requested_at: "2026-12-05T03:00:00Z", activated_at: null, ends_at: null, extended_at: null, extension_reason: null, ended_at: null, end_reason: null, access_windows: 0, refused_reads: 0, records_read: 0 };
  const LEAD = "baru aktif setelah Owner menyetujuinya";
  it("a refused role keeps the title and is told whom the page is for", async () => {
    const out = text(await page());
    expect(out).toContain("Akses KlinikMu");
    expect(out).toContain("Anda tidak memiliki akses ke halaman Akses KlinikMu. Halaman ini untuk peran Owner, Admin Pusat, atau Auditor Internal.");
  });
  it("Admin Pusat reads: said under the title; nothing is explained above an empty section", async () => {
    as("admin_pusat");
    io.rows = (s) => (s.includes("support_sessions_for_owner") ? [{ r: [] }] : []);
    const out = text(await page());
    expect(out).toContain("Akses KlinikMu Hanya baca. Owner yang memutuskan akses KlinikMu.");
    expect(out).not.toContain(LEAD);
    io.rows = (s) => (s.includes("support_sessions_for_owner") ? [{ r: [session] }] : []);
    const filled = text(await page());
    expect(filled).toContain(LEAD);
    expect(filled).not.toContain("Setujui Akses");
  });
  it("an old invitation draft of the software company is not promised as a task: nobody can confirm it since 0241", async () => {
    as("owner");
    const grant = { granted_at: "2026-12-01T03:00:00Z", expires_at: "2027-01-01T03:00:00Z", renewed: false, ended_at: null, end_reason: null, active: true };
    const drafts = [{ id: "00000000-0000-4000-8000-0000000000d2", email: "a@klinik-sintetis.test", name: "Orang", roles: ["marketing"], branch_ids: [], drafted_by: "Sari", drafted_at: grant.granted_at }];
    io.rows = (q) => (q.includes("support_sessions_for_owner") ? [{ r: [] }] : q.includes("onboarding_grant_status") ? [{ r: { grant, drafts } }] : []);
    const out = await page();
    expect(text(out)).toContain("1 undangan staf yang dulu disiapkan KlinikMu tidak dipakai lagi. Undang staf Anda sendiri di Staf");
    expect(out).toContain('href="/staf?segmen=undangan"');
    expect(text(out)).not.toContain("menunggu konfirmasi Anda");
  });
});

describe("Tagihan Server", () => {
  const invoice = { id: "00000000-0000-4000-8000-0000000000e1", number: "VND-1", kind: "monthly", period: "2026-12", issue_date: "2026-12-01", due_date: "2026-12-10", service_from: "2026-12-01", service_to: "2026-12-31",
    fee_amount: 1_000_000, amount: 1_000_000, vat: 0, total: 1_000_000, outstanding: 1_000_000, state: "issued", proration: {}, credits: [], attempts: [], payments: [], payable: 1_000_000, vat_status: "non_pkp", tax_invoice: null, withholding: null, transfers: [] };
  const view = (over: object = {}, inv: object = {}) => [{ r: { role: "finance", can_pay: true, payment_available: false, bank_account: null, withholding_rate_bp: null, credit_balance: 0, invoices: [{ ...invoice, ...inv }], ...over } }];
  it("a payment the provider refused is an alert, a created one a success", async () => {
    as("finance");
    io.rows = () => view();
    const page = await import("../../src/app/(app)/saya/tagihan-server/page");
    expect(await render(page, { ok: "gagal" })).toMatch(/role="alert"[^>]*data-slot="form-error".*Coba metode lain\./);
    expect(await render(page, { ok: "dibuat" })).toMatch(/role="status"[^>]*data-slot="form-ok".*Instruksi pembayaran dibuat\./);
  });
  it("a refused Bayar keeps the chosen method", async () => {
    const { bayarAction } = await import("../../src/app/(app)/saya/tagihan-server/actions");
    const f = new FormData();
    for (const [k, v] of Object.entries({ key: "00000000-0000-4000-8000-0000000000e2", invoice: invoice.id, channel: "VABCA" })) f.set(k, v);
    io.answer = await bayarAction({}, f); // no rendered context in the form: refused before any write
    expect(io.answer).toMatchObject({ channel: "VABCA", n: 0, error: expect.stringContaining("berganti klinik") });
    const { BayarForm } = await import("../../src/app/(app)/saya/tagihan-server/forms");
    const { createElement } = await import("react");
    const form = (codes: string[]) => renderToStaticMarkup(createElement(BayarForm, { ctx: {} as never, invoice: invoice.id, number: "VND-1", channels: codes }));
    const posted = (out: string) => /<input[^>]*name="channel"[^>]*>/.exec(out)?.[0];
    expect(posted(form(["QRIS", "VABCA"]))).toContain('value="VABCA"');
    expect(posted(form(["QRIS"]))).toContain('value=""');
  });
  it("a slip refused before it is sent keeps its key: the press before may have been stored", async () => {
    const { buktiPotongAction } = await import("../../src/app/(app)/saya/tagihan-server/actions");
    const f = new FormData();
    for (const [k, v] of Object.entries({ key: "00000000-0000-4000-8000-0000000000e2", invoice: invoice.id, number: "BP-0001", date: "2026-12-20", amount: "20000" })) f.set(k, v);
    expect(await buktiPotongAction({ n: 3 }, f)).toMatchObject({ n: 3, fields: { file: expect.any(String) }, values: { number: "BP-0001" } });
  });
  it("0331: how to pay names the approved account, or KlinikMu when there is none; never a channel fee, never a tax invoice claim", async () => {
    as("finance");
    const page = await import("../../src/app/(app)/saya/tagihan-server/page");
    io.rows = () => view();
    const none = text(await render(page, {}));
    expect(none).toContain("Hubungi KlinikMu untuk cara membayar");
    expect(none).toContain("Bukan faktur pajak.");
    expect(none).not.toContain("Tanpa PPN");
    io.rows = () => view({ bank_account: { bank: "Bank Uji", number: "1234567890", holder: "PT KlinikMu Uji" } }, { transfers: [{ received_on: "2026-12-05", amount: 1_000_000 }] });
    const t = text(await render(page, {}));
    for (const x of ["Transfer ke Bank Uji", "1234 5678 90", "atas nama PT KlinikMu Uji", "Transfer Rp1.000.000 tanggal 5 Des 2026 sedang dicocokkan KlinikMu."]) expect(t.replaceAll("\u00a0", " ")).toContain(x);
    expect(t).not.toMatch(/biaya channel|[Vv]endor|Hubungi KlinikMu/);
  });
  it("0661: a payment whose deadline passed without an answer names the way on: a transfer, or KlinikMu; one that still runs does not", async () => {
    as("finance");
    const page = await import("../../src/app/(app)/saya/tagihan-server/page");
    const open = (state: string, expires_at: string) => ({ attempts: [{ id: "00000000-0000-4000-8000-0000000000e3", reff_id: "SF1", channel: "VABNI", amount: 1_000_000, state, expires_at, admin: null, total: null, instruction: null }] });
    const account = { bank_account: { bank: "Bank Uji", number: "1234567890", holder: "PT KlinikMu Uji" } };
    for (const state of ["pending", "unknown"]) {
      io.rows = () => view(account, open(state, "2020-01-01T00:00:00Z"));
      expect(text(await render(page, {})), state).toContain("Bila belum membayar, pakai transfer bank di halaman ini. Bila sudah membayar, hubungi KlinikMu.");
      io.rows = () => view({}, open(state, "2020-01-01T00:00:00Z"));
      expect(text(await render(page, {})), state).toContain("pembayaran baru belum bisa dibuat. Hubungi KlinikMu.");
      io.rows = () => view(account, open(state, "2999-01-01T00:00:00Z"));
      expect(text(await render(page, {})), state).not.toContain("sudah lewat");
    }
    io.rows = () => view(account, open("expired", "2020-01-01T00:00:00Z"));
    expect(text(await render(page, {}))).not.toContain("Batas bayar pembayaran sebelumnya");
  });
  it("0331: a paid bill names the real way it was paid", async () => {
    as("finance");
    const page = await import("../../src/app/(app)/saya/tagihan-server/page");
    const paid = (method: string, channel: string | null) => view({}, { state: "paid", outstanding: 0, payable: 0, payments: [{ settled_at: "2026-12-05T00:00:00Z", amount: 1_000_000, method, reff_id: "REF1", channel }] });
    io.rows = () => paid("transfer", null);
    expect(text(await render(page, {}))).toContain("Dikonfirmasi KlinikMu dari mutasi bank. Bukti ini bukan faktur pajak.");
    io.rows = () => paid("provider", "VABNI");
    expect(text(await render(page, {}))).toContain("Dikonfirmasi AutoLaris. Bukti ini bukan faktur pajak.");
  });
  it("0331: PPh 23: owner and finance choose; the others read; the slip is asked with its last day", async () => {
    const page = await import("../../src/app/(app)/saya/tagihan-server/page");
    as("finance");
    io.rows = () => view({ withholding_rate_bp: 200 });
    const t = text(await render(page, {})).replaceAll("\u00a0", " ");
    expect(t).toContain("Usulan aplikasi: 2% dari biaya tanpa PPN, yaitu Rp20.000. Orang pajak klinik yang memutuskan");
    io.rows = () => view({ withholding_rate_bp: 200, can_pay: false });
    expect(text(await render(page, {}))).not.toContain("Kami Potong PPh 23");
    const held = { rate_bp: 200, amount: 20_000, held: 20_000, expected_by: "2027-01-20", ends_on: "2027-01-31", lapsed: false, slip: null };
    io.rows = () => view({ withholding_rate_bp: 200 }, { outstanding: 20_000, payable: 0, withholding: held });
    const w = text(await render(page, {}));
    for (const x of ["Menunggu bukti potong", "Kirim paling lambat 20 Jan 2027", "Kirim Bukti Potong", "Tidak Jadi Memotong"]) expect(w).toContain(x);
    io.rows = () => view({ withholding_rate_bp: 200 }, { withholding: { ...held, held: 0, lapsed: true } });
    expect(text(await render(page, {}))).toContain("bagian ini kembali menjadi sisa tagihan");
  });
  it("an expired pending attempt hides stale VA/QRIS instructions; BayarForm posts the payable it showed", async () => {
    as("finance");
    const page = await import("../../src/app/(app)/saya/tagihan-server/page");
    const att = (expires_at: string) => ({
      attempts: [{ id: "00000000-0000-4000-8000-0000000000e4", reff_id: "SF2", channel: "VABNI", amount: 980_000, state: "pending", expires_at, admin: null, total: 980_000,
        instruction: { virtual_account: "880012345678", payment_code: "PAY-99", url: "https://bayar.test/sf2" } }],
    });
    io.rows = () => view({}, att("2020-01-01T00:00:00Z"));
    const expired = text(await render(page, {}));
    expect(expired).toContain("Batas bayar lewat");
    expect(expired).not.toContain("880012345678");
    expect(expired).not.toContain("PAY-99");
    expect(expired).not.toContain("Bayar sebelum");
    expect(expired).not.toContain("Menunggu pembayaran");
    io.rows = () => view({}, att("2999-01-01T00:00:00Z"));
    const live = text(await render(page, {}));
    expect(live).toContain("880012345678");
    expect(live).toContain("Bayar sebelum");
    expect(live).toContain("Menunggu pembayaran");
    const { BayarForm } = await import("../../src/app/(app)/saya/tagihan-server/forms");
    const { createElement } = await import("react");
    const html = renderToStaticMarkup(createElement(BayarForm, { ctx: {} as never, invoice: invoice.id, number: "VND-1", channels: ["VABNI"], payable: 980_000 }));
    expect(html).toContain('name="seen" value="980000"');
  });
});
