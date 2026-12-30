// Komisi pages (UX-16, package 13a), rendered with a fake context and database: a value and a total stand once, a batch's amount columns
// add up, the draft form and the simulator are pages with the list's gate, and a refused page keeps its title. The real path is
// tests/ui/komisi.spec.ts (browser) and tests/isolation/cases/komisi.cases.ts (cross-tenant).
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ role: "finance", r: null as unknown, fail: "", fresh: [] as string[], debt: [] as { id: string; agreed: boolean }[] }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("not-found"); }, usePathname: () => "/", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("next/cache", () => ({ revalidatePath: (p: string) => { io.fresh.push(p); } }));
vi.mock("../../src/modules/org/context/store", () => ({
  appPool: async () => ({}),
  requestContext: async () => ({ kind: "ok", active: { context: { tenantId: "00000000-0000-4000-8000-000000000001", actingRole: io.role, staffId: "00000000-0000-4000-8000-000000000021" } } }),
}));
vi.mock("../../src/db/rls/context", () => ({ withTenantContext: async (_p: unknown, _c: unknown, fn: (db: unknown) => Promise<unknown>) => fn({ query: async (q: string) => { if (/staff_deduction_agreements/.test(q)) return { rows: io.debt }; if (/pay_sheet_of/.test(q)) return { rows: [{ r: null }] }; if (/commission_questions_list/.test(q)) return { rows: [{ r: { role: io.role, rows: [] } }] }; if (io.fail && /approval_decide|commission_attribute_sale|commission_batch_(send|pay)/.test(q)) throw new Error(io.fail); return { rows: [{ r: io.r }], rowCount: 1 }; } }) }));

const ID = "00000000-0000-4000-8000-0000000000b1";
const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
type El = { type: (p: unknown) => Promise<unknown>; props: { children: El } };
// A list page is <main><Suspense><Body/>; a record page is <Suspense><Body/> (DetailPage brings its own <main>).
async function render(mod: { default: (p: never) => unknown }, q: Record<string, string> = {}) {
  const el = mod.default({ params: Promise.resolve({ id: ID, staf: ID, batch: ID }), searchParams: Promise.resolve(q) } as never) as El;
  const body = (el.type as unknown) === "main" ? el.props.children.props.children : el.props.children;
  return renderToStaticMarkup((await body.type(body.props)) as never);
}
const version = (over: object) => ({ id: crypto.randomUUID(), version: 1, kind: "percent", basis_points: 500, fixed_amount: null, effective_from: "2026-11-01T00:00:00Z", state: "active", ended_at: null, prepared_by: "Fina", in_force: true, ended: false, ...over });
const rules = (role: string) => ({ role, can_prepare: role === "owner" || role === "finance", can_activate: role === "owner", items: [{ id: ID, name: "Facial" }],
  staff: role === "owner" || role === "finance" ? [{ id: ID, name: "Ayu BC" }] : [],
  rules: [{ id: ID, name: "Closing standar", contribution_type: "closing_bc", role: null, category: null, priority: 0, staff: null, item: null,
    versions: [version({ version: 3, basis_points: 600, state: "draft", in_force: false }), version({ version: 2 }), version({ version: 1, basis_points: 400, state: "superseded", in_force: false, ended: true, ended_at: "2026-11-01T00:00:00Z" })] }] });
const batch = (state: string, lines: object[]) => ({ role: "finance", can_submit: false, can_approve: false, can_pay: false, lines, branches: [] as object[], preview: [] as object[],
  batch: { id: ID, period: "2026-11", period_start: "2026-10-31T17:00:00Z", period_end: "2026-11-30T17:00:00Z", closing_day: "month_end", state, approval_id: null, submitted_at: null,
    paid_at: state === "paid" ? "2026-12-03T03:00:00Z" : null, paid_method: state === "paid" ? "transfer" : null, submitted_by_me: false, open_period: false, approval_state: null } });
const line = (staff: string, over: object = {}) => ({ staff_id: staff, staff, gross: 100_000, adjustments: 0, carry_forward_in: 0, net_payable: 100_000, carry_forward_out: 0, lowered: 0, recovered: 0, set_off: 0, types: ["closing_bc"], ...over });
const old = { lowered: null, recovered: null, set_off: null }; // a batch from before 0269
const table = (html: string) => /<table[\s\S]*<\/table>/.exec(html)![0];
const heads = (html: string) => [...table(html).matchAll(/<th[^>]*scope="col"[^>]*>([^<]*)/g)].map((m) => m[1]);

beforeEach(() => { io.role = "finance"; io.fail = ""; io.debt = []; });

describe("Aturan Komisi", () => {
  it("shows the value in force once, a draft with its own value, and no version numbers", async () => {
    io.role = "owner";
    io.r = rules("owner");
    const t = text(await render(await import("../../src/app/(app)/komisi/aturan/page")));
    expect(t.match(/(?<!\d)5%/g)).toHaveLength(1);
    expect(t).toMatch(/6% · mulai/);
    expect(t).toMatch(/4% · mulai/);
    expect(t).not.toMatch(/versi/i);
    expect(t).toContain("1 draf menunggu Anda berlakukan.");
  });
  it("P10: a rule that needs a doctor's and a lawyer's word says so and is not blocked; an ordinary one says nothing", async () => {
    const page = await import("../../src/app/(app)/komisi/aturan/page");
    const d = rules("finance");
    const list = /Perlu diperhatikan/;
    io.r = d;
    expect(await render(page)).not.toMatch(list);
    io.r = { ...d, rules: [{ ...d.rules[0], contribution_type: "performer", versions: [version({})] }] };
    expect(text(await render(page))).toContain("nominal tetap lebih aman daripada persen");
    io.r = { ...d, rules: [{ ...d.rules[0], role: "doctor", versions: [version({})] }] };
    expect(text(await render(page))).toContain("Tenaga medis sebaiknya hanya mendapat komisi dari tindakan yang dikerjakan sendiri");
  });
  it("links the draft form and the simulator for who has them; a manager gets neither", async () => {
    const page = await import("../../src/app/(app)/komisi/aturan/page");
    io.r = rules("finance");
    const f = await render(page);
    expect(f).toContain('href="/komisi/aturan/baru"');
    expect(f).toContain('href="/komisi/aturan/simulasi"');
    io.role = "manager";
    io.r = rules("manager");
    const m = await render(page);
    expect(m).not.toMatch(/aturan\/(baru|simulasi)/);
    expect(text(m)).toContain("Mode baca");
  });
  it("/komisi/aturan/baru: the form for finance, a titled refusal for a reader who may not prepare and for a role without the page", async () => {
    const page = await import("../../src/app/(app)/komisi/aturan/baru/page");
    io.r = rules("finance");
    const form = await render(page);
    expect(form).toContain('aria-label="Siapkan aturan komisi"');
    // 0255: percent or amount for every type; a sale starts with percent
    expect(form).toContain('<input type="hidden" name="kind" value="percent"/>');
    expect(form).not.toContain('type="radio"');
    for (const role of ["manager", "auditor", "bc"]) {
      io.role = role;
      io.r = rules(role);
      const html = await render(page);
      expect(html, role).not.toContain("<form");
      expect(html, role).toMatch(/<h1[^>]*>Siapkan Aturan Komisi/);
      expect(text(html), role).toContain("Anda tidak memiliki akses ke penyusunan aturan komisi.");
    }
  });
  it("/komisi/aturan/simulasi: the form for finance; without the staff list the page says why", async () => {
    const page = await import("../../src/app/(app)/komisi/aturan/simulasi/page");
    io.r = rules("finance");
    expect(await render(page)).toContain('aria-label="Simulasi komisi"');
    io.role = "manager";
    io.r = rules("manager");
    const m = await render(page);
    expect(m).not.toContain("<form");
    expect(text(m)).toContain("Simulasi butuh daftar staf");
  });
});

it("a rule for who performs or assists is refused for a role that never does, because it would never pay (0347)", async () => {
  const { createRuleAction } = await import("../../src/app/(app)/komisi/actions");
  const { rolePays } = await import("../../src/modules/commission/kinds");
  const send = (type: string, role: string) => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ ctx_t: "00000000-0000-4000-8000-000000000001", ctx_r: "finance", ctx_b: "", key: ID, contribution_type: type, role, name: "Asisten facial", kind: "fixed", amount: "15.000" })) f.set(k, v);
    return createRuleAction({}, f);
  };
  for (const type of ["performer", "assistant"]) for (const role of ["fo_cashier", "pharmacist", "bc"]) {
    const s = await send(type, role);
    expect([s.error, s.values?.role], `${type} ${role}`).toEqual(["Pelaksana dan asisten adalah dokter, perawat, atau terapis. Pilih salah satunya atau Semua peran.", role]);
  }
  expect(["", "doctor", "nurse", "therapist"].every((r) => rolePays("assistant", r)) && rolePays("closing_bc", "bc")).toBe(true);
});

describe("Aturan Komisi: ending a rule (0318)", () => {
  it("only the owner gets the button, on the value in force or scheduled", async () => {
    const page = await import("../../src/app/(app)/komisi/aturan/page");
    io.role = "owner"; io.r = rules("owner");
    expect((await render(page)).match(/aria-label="Akhiri Aturan Closing standar"/g)).toHaveLength(1);
    io.role = "finance"; io.r = rules("finance");
    expect(await render(page)).not.toContain("Akhiri Aturan");
  });
  it("outside review 026: a planned value that another planned one follows stands in the list as planned and can be stopped; a stopped one is history; a draft past its start says when it begins", async () => {
    const page = await import("../../src/app/(app)/komisi/aturan/page");
    const d = rules("owner"); const on = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
    io.role = "owner";
    io.r = { ...d, rules: [{ ...d.rules[0], versions: [
      version({ version: 5, basis_points: 900, state: "draft", in_force: false, effective_from: on(-3) }), version({ version: 4, basis_points: 800, in_force: false, effective_from: on(20) }),
      version({ version: 3, basis_points: 700, in_force: false, state: "superseded", effective_from: on(10), ended_at: on(20) }), version({ version: 2, basis_points: 600, in_force: false, state: "superseded", effective_from: on(5), ended_at: on(5) }),
      version({ version: 1, state: "superseded", ended_at: on(10) })] }] };
    const html = await render(page);
    const [main, past] = html.split('aria-label="Riwayat nilai Closing standar"');
    expect(main).toContain("7% · mulai"); expect(main).toContain("8% · mulai"); expect(past).toContain("6% · mulai"); expect(past).not.toContain("7% · mulai");
    expect(html.match(/aria-label="Batalkan Jadwal Closing standar"/g)).toHaveLength(2);
    expect(html.match(/aria-label="Akhiri Aturan Closing standar"/g)).toHaveLength(1);
    expect(html.match(/Tanggal mulainya sudah lewat/g)).toHaveLength(1);
  });
});

describe("Rekap Komisi & Batch", () => {
  it("a paid batch shows the day it was paid, not that no day was chosen", async () => {
    io.r = { role: "finance", can_open: true, receivables: [], unbatched: { gross: 0, adjustments: 0 },
      batches: [{ ...batch("paid", []).batch, recipients: 1, gross: 100_000, adjustments: 0, net_payable: 100_000, total: 100_000, pay_on: null }] };
    const t = text(await render(await import("../../src/app/(app)/komisi/page")));
    expect(t).toContain("3 Des 2026");
    expect(t).not.toContain("Belum ditentukan");
  });
});

describe("Koreksi Pelaksana (0255)", () => {
  const task = (over: object = {}) => ({ execution_id: ID, treatment: "Facial", finished_at: "2026-12-20T03:00:00Z", timezone: "Asia/Jakarta", branch: "Kemang", invoice: "INV-1", from: "Budi", to: "Rina", to_id: ID, pending: false, ...over });
  const page = () => import("../../src/app/(app)/komisi/pelaksana/page");
  it("names both people, the bill and the next step; a waiting request offers none; nobody else gets the page", async () => {
    io.r = [task()];
    const one = await render(await page());
    expect(text(one)).toContain("Komisi Budi, seharusnya Rina · Tagihan INV-1");
    expect(one).toContain("Pindahkan komisi Facial dari Budi ke Rina");
    io.r = [task({ pending: true, invoice: null })];
    const two = await render(await page());
    expect(text(two)).toContain("Menunggu persetujuan");
    expect(text(two)).toContain("Sesi paket");
    expect(two).not.toContain("Pindahkan komisi");
    io.r = [];
    expect(text(await render(await page()))).toContain("Tidak ada komisi yang perlu dipindahkan.");
    for (const role of ["bc", "doctor", "owner", "auditor", "fo_cashier"]) {
      io.role = role;
      const html = await render(await page());
      expect(html, role).not.toContain("<form");
      expect(text(html), role).toContain("Anda tidak memiliki akses ke koreksi pelaksana.");
    }
  });
});

describe("Piutang Staf (0269)", () => {
  const debt = (over: object = {}) => ({ role: "owner", id: ID, state: "open", closed_as: null, amount: 600_000, created_at: "2026-12-01T03:00:00Z", decided_at: null, staff: "Ayu BC", left_at: "2026-11-30T03:00:00Z",
    today: "2026-12-24", since: "2026-11-01", waiting: false, can_decide: true, reason: null, debt: [{ branch: "Kemang", amount: 600_000 }], instalments: [], entries: [], ...over });
  const page = () => import("../../src/app/(app)/komisi/piutang/[id]/page");
  it("the owner gets the form, and hears whether a rest may wait", async () => {
    io.role = "owner";
    io.r = debt();
    const a = await render(await page());
    expect(a).toContain('aria-label="Keputusan piutang Ayu BC"');
    expect(text(a)).toContain("harus sama dengan sisa utang");
    io.r = debt({ instalments: [{ invoice: "INV-9", branch: "Kemang", unpaid: 900_000, may_earn: 45_000 }] });
    const b = text(await render(await page()));
    expect(b).toContain("INV-9");
    expect(b).toContain("Sisanya boleh ditunda");
  });
  it("nobody else decides; a batch on its way says why; a closed case shows what was decided; other roles get no page", async () => {
    io.r = debt({ role: "finance", can_decide: false });
    const f = await render(await page());
    expect([f.includes("<form"), text(f).includes("Menunggu keputusan Owner.")]).toEqual([false, true]);
    io.role = "owner";
    io.r = debt({ waiting: true });
    const w = await render(await page());
    expect([w.includes("<form"), text(w).includes("sudah diajukan dan belum dibayar")]).toEqual([false, true]);
    io.r = debt({ state: "settled", closed_as: "decided", can_decide: false, debt: [], entries: [
      { kind: "collected", amount: 500_000, branch: "Kemang", method: "salary", received_on: "2026-12-20", reference: "GAJI-12", reason: null, decided_at: "2026-12-24T03:00:00Z", by: "Olla" },
      { kind: "waived", amount: 100_000, branch: "Kemang", method: null, received_on: null, reference: null, reason: "Kesepakatan", decided_at: "2026-12-24T03:00:00Z", by: "Olla" }] });
    const c = text(await render(await page()));
    expect(c).toContain("Dipotong dari gaji · 20 Des 2026 · Bukti GAJI-12");
    expect(c).toContain("Rp500.000");
    for (const role of ["bc", "manager", "doctor", "fo_cashier"]) {
      io.role = role;
      const html = await render(await page());
      expect(html, role).not.toMatch(/<form|Rp/);
      expect(text(html), role).toContain("Anda tidak memiliki akses ke piutang staf.");
    }
  });
  it("the action keeps what was typed and names what is missing before anything is sent", async () => {
    io.role = "owner";
    const { decideDebtAction } = await import("../../src/app/(app)/komisi/actions");
    const send = (o: Record<string, string>) => {
      const f = new FormData();
      for (const [k, v] of Object.entries({ ctx_t: "00000000-0000-4000-8000-000000000001", ctx_r: "owner", ctx_b: "", key: ID, receivable: ID, ...o })) f.set(k, v);
      return decideDebtAction({}, f);
    };
    const s = await send({ collected: "500.000", method: "transfer", received_on: "2026-12-20" });
    expect(s.error).toMatch(/^Isi nomor bukti/);
    expect(s.values).toMatchObject({ collected: "500.000", method: "transfer", received_on: "2026-12-20" });
    expect((await send({})).error).toMatch(/^Isi nominal/);
    expect((await send({ collected: "1" })).error).toBe("Pilih cara uang diterima.");
    expect((await send({ waived: "100.000" })).error).toMatch(/^Tulis alasan/);
    const short = await send({ collected: "500.000", method: "transfer", received_on: "2026-12-20", reference: "TRF-1", reason: "ok" });
    expect([short.error, short.values?.reason, short.n]).toEqual(["Tulis alasan (3 sampai 500 huruf).", "ok", 0]);
  });
  it("0274: a case whose rest waits for instalments is not shown as waiting for the owner", async () => {
    const { debtState } = await import("../../src/app/(app)/komisi/piutang");
    expect(debtState({ state: "open", closed_as: null })).toEqual(["Menunggu keputusan", "warning"]);
    expect(debtState({ state: "open", closed_as: null, deferred: true })).toEqual(["Dipotong dari komisi berikutnya", "neutral"]);
  });
});

describe("refusals of 0255 and 0265 say what to do", () => {
  const form = (o: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ ctx_t: "00000000-0000-4000-8000-000000000001", ctx_r: io.role, ctx_b: "", key: ID, ...o })) f.set(k, v);
    return f;
  };
  it("the record names somebody else by now; the bill already has a waiting request", async () => {
    io.role = "owner";
    io.fail = "ERR_VERSION_CONFLICT: record_differs";
    const { decideAction } = await import("../../src/app/(app)/persetujuan/actions");
    expect((await decideAction({}, form({ id: ID, decision: "approve" }))).error).toMatch(/^Rekam medis sekarang menyebut pelaksana lain\. Tolak permintaan ini/);
    io.role = "finance";
    io.fail = "ERR_VERSION_CONFLICT: attribution_pending";
    vi.stubEnv("DEPLOY_ENV", "local");
    const { attributeAction } = await import("../../src/app/(app)/kasir/actions");
    expect((await attributeAction({}, form({ invoice: ID, closing_bc: ID }))).error).toMatch(/^BC tagihan ini sedang menunggu persetujuan\./);
    vi.unstubAllEnvs();
  });
});

describe("one batch", () => {
  const page = () => import("../../src/app/(app)/komisi/batch/[id]/page");
  it("plain commission: one amount per recipient, the total once, the payment line, the export link", async () => {
    io.r = batch("paid", [line("Ayu BC"), line("Rani BC", { gross: 40_000, net_payable: 40_000, types: ["guiding_bc"] })]);
    const html = await render(await page());
    expect(heads(html)).toEqual(["Penerima", "Jenis kontribusi", "Dibayarkan"]);
    expect(text(table(html)).match(/Rp140\.000/g)).toHaveLength(1);
    // the phone list's Total names only the columns that have one
    expect(html.match(/<dt[^>]*>Jenis kontribusi/g)).toHaveLength(2);
    expect(text(html)).toMatch(/Dibayar 3 Des 2026 · Transfer/);
    expect(html).toContain(`href="/komisi/batch/${ID}/ekspor"`);
    expect(text(html)).not.toContain("Langkah berikutnya");
  });
  it("a batch from before 0269: adjustments and carry-forward get columns that add up: komisi + penyesuaian + bawaan = dibayarkan − dibawa", async () => {
    io.r = batch("approved", [line("Ayu BC", { ...old, adjustments: -30_000, carry_forward_in: 20_000, net_payable: 50_000 }),
      line("Rani BC", { ...old, gross: 10_000, adjustments: -25_000, net_payable: 0, carry_forward_out: 15_000 })]);
    const html = await render(await page());
    expect(heads(html)).toEqual(["Penerima", "Jenis kontribusi", "Komisi", "Penyesuaian", "Bawaan bulan lalu", "Dibawa ke bulan berikutnya", "Dibayarkan"]);
    const foot = /<tfoot[\s\S]*<\/tfoot>/.exec(html)![0];
    const n = [...text(foot).matchAll(/([-−]?)Rp([\d.]+)/g)].map((m) => Number(m[2].replace(/\./g, "")) * (m[1] ? -1 : 1));
    expect(n).toEqual([110_000, -55_000, -20_000, 15_000, 50_000]);
    expect(n[0] + n[1] + n[2] + n[3]).toBe(n[4]);
    expect(text(html)).toContain("Menunggu Keuangan menandai batch ini dibayar.");
  });
  it("0269: komisi + penurunan + potongan utang lama = dibayarkan, what is still owed beside it, the rule in words, the branches", async () => {
    io.r = { ...batch("approved", [line("Ayu BC", { gross: 800_000, adjustments: -1_500_000, lowered: 500_000, recovered: 150_000, net_payable: 150_000, carry_forward_out: 850_000 }), line("Rani BC")]),
      branches: [{ branch: "Kemang", earned: 500_000, lowered: 500_000, recovered: 150_000, paid: 0, between: -150_000 }, { branch: "Depok", earned: 400_000, lowered: 0, recovered: 0, paid: 250_000, between: 150_000 }] };
    const html = await render(await page());
    expect(heads(html).slice(0, 7)).toEqual(["Penerima", "Jenis kontribusi", "Komisi", "Penurunan", "Potongan utang lama", "Dibayarkan", "Sisa utang"]);
    expect(heads(html).slice(7)).toEqual(["Cabang", "Komisi", "Potongan utang lama", "Antar cabang", "Dibayarkan"]);
    const foot = /<tfoot[\s\S]*?<\/tfoot>/.exec(html)![0];
    const n = [...text(foot).matchAll(/([-−]?)Rp([\d.]+)/g)].map((m) => Number(m[2].replace(/\./g, "")) * (m[1] ? -1 : 1));
    expect(n).toEqual([900_000, -500_000, -150_000, 250_000, 850_000]);
    expect(n[0] + n[1] + n[2]).toBe(n[3]);
    expect(text(html)).toContain("paling banyak setengah dari komisi bulan itu");
  });
  it("0352: taking a debt from an employee says that payroll deductions count, whose agreement is missing and whose deduction passes half; a paid batch does not", async () => {
    const lines = [line("Ayu BC", { recovered: 60_000, net_payable: 40_000 }), line("Rani BC", { recovered: 40_000, net_payable: 60_000 })];
    io.debt = [{ id: "Ayu BC", agreed: true }, { id: "Rani BC", agreed: false }];
    io.r = batch("approved", lines);
    const t = text(await render(await page()));
    expect(t).toContain("Potongan lewat gaji ikut dihitung.");
    expect(t).toContain("Kesepakatan tertulis belum dicatat: Rani BC.");
    expect(t).toContain("Potongan lebih dari setengah: Ayu BC,");
    io.r = batch("paid", lines);
    expect(text(await render(await page()))).not.toContain("Potongan lewat gaji");
    io.debt = []; // nobody of them is an employee: the contract decides
    io.r = batch("approved", lines);
    expect(text(await render(await page()))).not.toContain("Potongan lewat gaji");
  });
  it("0269: a draft shows names and amounts as they stand, and says they may still change", async () => {
    io.r = { ...batch("draft", []), preview: [line("Ayu BC", { types: [] })] };
    const t = text(await render(await page()));
    expect(t).toContain("Ayu BC");
    expect(t).toContain("masih bisa berubah sampai batch diajukan");
  });
  it("0278: a draft asks for the pay date and carries what was read; without anything to pay it asks no date", async () => {
    const draft = { ...batch("draft", []), can_submit: true, preview: [line("Ayu BC")], seen: "abc", window: { first: "2026-12-24", last: "2026-12-31", suggested: "2026-12-24", late: false } };
    io.r = draft;
    const html = await render(await page());
    expect(html).toContain('name="seen" value="abc"');
    expect(html).toContain('name="pay_on"');
    expect(text(html)).toContain("Paling lambat 31 Des 2026, satu bulan setelah bulan komisi ditutup.");
    io.r = { ...draft, window: { ...draft.window, late: true } };
    expect(text(await render(await page()))).toContain("Batas satu bulan sudah lewat.");
    io.r = { ...draft, preview: [line("Ayu BC", { lowered: 100_000, net_payable: 0 })] };
    expect(await render(await page())).not.toContain('name="pay_on"');
  });
  it("0278: the pay date stands on the page and says when it has passed; every state leads to each person's breakdown; tax gets its columns", async () => {
    const b = batch("approved", [line("Ayu BC")]);
    io.r = { ...b, batch: { ...b.batch, pay_on: "2026-01-05" } };
    const approved = await render(await page());
    expect(text(approved)).toContain("Tanggal bayar 5 Jan 2026, sudah lewat");
    expect(approved).toContain(`href="/komisi/batch/${ID}/rincian/Ayu BC"`);
    io.r = { ...batch("draft", []), preview: [line("Ayu BC")] };
    expect(await render(await page())).toContain(`href="/komisi/batch/${ID}/rincian/Ayu BC"`);
    io.r = batch("paid", [line("Ayu BC", { withheld: 2_500 })]);
    const html = await render(await page());
    expect(html).toContain(`href="/komisi/batch/${ID}/rincian/Ayu BC"`);
    expect(heads(html)).toEqual(["Penerima", "Jenis kontribusi", "Sebelum pajak", "Pajak dipotong", "Diterima"]);
    expect(text(table(html))).toContain("Rp97.500");
  });
  it("0278: with the accountant's answer the payment has its own page with a field per person; without it the short form stays and that page leads back", async () => {
    const pay = await import("../../src/app/(app)/komisi/batch/[id]/bayar/page");
    const b = { ...batch("approved", [line("Ayu BC"), line("Rani BC", { net_payable: 0, gross: 0 })]), can_pay: true };
    io.r = { ...b, tax_on: false };
    expect(await render(await page())).toContain('aria-label="Tandai dibayar"');
    await expect(render(pay)).rejects.toThrow(`redirect /komisi/batch/${ID}`);
    const person = (staff: string, over: object = {}) => ({ staff_id: staff, staff, employment: "independent", net: 100_000, earned: 100_000, gross_before: 0, ...over });
    const sheet = { month: "2026-12", approved_on: "2026-12-03", rule: { version: "PMK168-2023", from: "2024-01-01", base_percent: 50, source: "PMK 168/2023", steps: [{ percent: 5, up_to: 60_000_000 }, { percent: 15, up_to: null }] },
      people: [person("Ayu BC"), person("Rani BC", { net: 0, earned: 0 })] };
    io.r = { ...b, ...sheet, tax_on: true };
    const html = await render(await page());
    expect([html.includes(`href="/komisi/batch/${ID}/bayar"`), html.includes('aria-label="Tandai dibayar"')]).toEqual([true, false]);
    const form = await render(pay);
    expect([...form.matchAll(/name="(tax_[^"]*)"/g)].map((m) => m[1])).toEqual(["tax_Ayu BC"]);
    for (const role of ["owner", "auditor", "manager", "bc"]) {
      io.role = role;
      io.r = { ...b, role, tax_on: true };
      const t = await render(pay);
      expect(t, role).not.toContain("<form");
      expect(text(t), role).toContain("Anda tidak memiliki akses ke pembayaran komisi.");
    }
  });
  it("0278: the action asks for a date and for each tax before anything is sent, and keeps what was typed", async () => {
    const { submitBatchAction, markPaidAction } = await import("../../src/app/(app)/komisi/actions");
    const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries({ key: ID, batch: ID, ...o })) f.set(k, v); return f; };
    expect((await submitBatchAction({}, form({ seen: "abc", pay_on: "" }))).error).toBe("Isi tanggal bayar.");
    const s = await markPaidAction({}, form({ method: "cash", [`tax_${ID}`]: "", tax_x: "5.000" }));
    expect([s.error, s.values?.tax_x, s.values?.method, s.n]).toEqual(["Isi pajak untuk setiap orang. Isi 0 bila tidak ada pajak yang dipotong.", "5.000", "cash", 0]);
    for (const t of ["-5", "Rp", "Rp.", ".", "12.50", "1e5", "0x10"]) expect((await markPaidAction({}, form({ method: "cash", tax_x: t }))).error, t).toMatch(/^Pajak harus angka bulat/);
    expect((await submitBatchAction({}, form({ seen: "abc", pay_on: "2026-02-30" }))).error).toBe("Isi tanggal bayar.");
  });
  it("0285: tax that became due while the short form was open leads to the page that asks for it; a batch paid meanwhile says so; the pay date is offered again", async () => {
    vi.stubEnv("DEPLOY_ENV", "local");
    const { submitBatchAction, markPaidAction } = await import("../../src/app/(app)/komisi/actions");
    const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries({ ctx_t: "00000000-0000-4000-8000-000000000001", ctx_r: "finance", ctx_b: "", key: ID, batch: ID, ...o })) f.set(k, v); return f; };
    io.fail = "ERR_INVALID_INPUT: tax_missing";
    await expect(markPaidAction({}, form({ method: "cash" }))).rejects.toThrow(`redirect /komisi/batch/${ID}/bayar`);
    io.fail = "ERR_VERSION_CONFLICT: already_paid";
    const paid = await markPaidAction({}, form({ method: "cash", [`tax_${ID}`]: "5.000" }));
    expect([paid.error, paid.values?.method]).toEqual(["Batch ini sudah ditandai dibayar. Buka batchnya untuk melihat pajak yang tercatat.", "cash"]);
    io.fresh.length = 0;
    io.fail = "ERR_INVALID_INPUT: pay_date";
    const late = await submitBatchAction({}, form({ seen: "abc", pay_on: "2026-12-23" }));
    expect([late.error, late.values?.pay_on, io.fresh]).toEqual(["Tanggal bayar di luar batas yang boleh dipilih.", "2026-12-23", ["/komisi"]]);
    io.fail = "ERR_VERSION_CONFLICT: not_approved";
    io.fresh.length = 0;
    await markPaidAction({}, form({ method: "cash" }));
    expect(io.fresh).toEqual([]);
    vi.unstubAllEnvs();
  });
  it("a draft in the list says where its figures are, not that they do not exist", async () => {
    const b = batch("draft", []).batch;
    io.r = { role: "finance", staff_id: ID, can_open: true, can_pay: true, can_approve: false, unbatched: { gross: 0, adjustments: 0 }, receivables: [], batches: [{ ...b, pay_on: null, submitted_by: null, recipients: 0, net_payable: 0 }] };
    const t = text(await render(await import("../../src/app/(app)/komisi/page")));
    expect(t).toContain("Belum pasti, lihat batch");
    expect(t).not.toMatch(/Dihitung saat diajukan/i);
  });
  it("Buat Batch allows this month so a SET-44 closing day before month end can be opened", async () => {
    const { lastMonth, thisMonth } = await import("../../src/app/(app)/komisi/data");
    const { isMonthDisabled } = await import("../../src/components/ui/form-date");
    const mod = await import("../../src/app/(app)/komisi/page");
    io.r = { role: "finance", staff_id: ID, can_open: true, can_pay: true, can_approve: false, unbatched: { gross: 0, adjustments: 0 }, receivables: [], batches: [] };
    const el = mod.default({ searchParams: Promise.resolve({}) }) as unknown as El;
    const body = el.props.children.props.children;
    const listPage = (await body.type(body.props)) as { props: { actionSlot: { props: { period: string; max: string } } } };
    expect(listPage.props.actionSlot.props.period).toBe(lastMonth());
    expect(listPage.props.actionSlot.props.max).toBe(thisMonth());
    expect(isMonthDisabled(thisMonth(), undefined, listPage.props.actionSlot.props.max)).toBe(false);
  });
  it("a paid batch with a tax correction places Diterima before Koreksi pajak so Sebelum pajak + Pajak dipotong = Diterima", async () => {
    io.r = batch("paid", [line("Ayu BC", { withheld: 2_500, tax_corrected: 1_000 })]);
    const html = await render(await page());
    expect(heads(html)).toEqual(["Penerima", "Jenis kontribusi", "Sebelum pajak", "Pajak dipotong", "Diterima", "Koreksi pajak"]);
  });
  it("DebtForm posts the owed amount it showed as hidden seen", async () => {
    const { createElement } = await import("react");
    const { DebtForm } = await import("../../src/app/(app)/komisi/piutang/[id]/form");
    const html = renderToStaticMarkup(createElement(DebtForm, { ctx: {} as never, id: ID, staff: "Ayu BC", owed: 600_000, since: "2026-11-01", today: "2026-12-24", later: true }));
    expect(html).toContain('name="seen" value="600000"');
  });
  it("a refused role gets the title", async () => {
    io.role = "manager";
    expect(await render(await page())).toMatch(/<h1[^>]*>Batch Komisi/);
  });
});

describe("the slip (0278)", () => {
  const slip = (over: object = {}) => ({ clinic: "Klinik Sintetis", staff: "Ayu BC", printed_by: "Fina", printed_at: "2026-12-24T03:00:00Z", timezone: "Asia/Makassar", period: "2026-11", period_start: "2026-10-31T17:00:00Z",
    period_end: "2026-11-30T17:00:00Z", paid_on: "2026-12-05", paid_method: "transfer", gross: 800_000, adjustments: 0, carry_forward_in: 0, net_payable: 350_000, carry_forward_out: 50_000, lowered: 100_000, recovered: 350_000,
    withheld: null, types: [{ type: "closing_bc", count: 2, amount: 500_000 }, { type: "performer", count: 1, amount: 300_000 }], recovered_months: [{ month: "2026-10", amount: 350_000 }], ...over });
  const page = () => import("../../src/app/(app)/komisi/batch/[id]/slip/[staf]/page");
  it("the rows add up to what was paid, with tax to what was received, and on a batch from before 0269 too", async () => {
    const { slipRows } = await import("../../src/app/(app)/komisi/slip-rows");
    const rows = (over: object) => slipRows(slip(over) as never, {}, (k) => k);
    for (const [over, end] of [[{}, 350_000], [{ withheld: 8_750 }, 341_250], [{ lowered: null, recovered: null, adjustments: -500_000, carry_forward_in: 0, recovered_months: [], net_payable: 300_000, carry_forward_out: 0 }, 300_000]] as const) {
      const r = rows(over);
      expect([r.filter((x) => !x.total).reduce((a, x) => a + x.amount, 0), r.at(-1)!.amount]).toEqual([end, end]);
    }
  });
  it("a tax correction the clinic bears takes nothing from the person; one that is paid back does", async () => {
    const { slipRows } = await import("../../src/app/(app)/komisi/slip-rows");
    const after = (method: string, amount: number) => {
      const r = slipRows(slip({ withheld: 8_750, tax_corrections: [{ on: "2026-12-10", amount, method }] }) as never, {}, (k) => k);
      return r.slice(r.findIndex((x) => x.label === "Diterima") + 1).map((x) => [x.label.replaceAll("\u00a0", ""), x.amount]);
    };
    expect(after("clinic", 25_000)).toEqual([["Koreksi pajak 10 Des 2026 Rp25.000, ditanggung klinik", 0]]);
    expect(after("transfer", 25_000)).toEqual([["Koreksi pajak 10 Des 2026, dikembalikan lewat transfer", -25_000]]);
    expect(after("petty_cash", -25_000)).toEqual([["Koreksi pajak 10 Des 2026, dibayarkan tunai", 25_000]]);
  });
  it("names the clinic, the days, the month of what was taken back and that the amount is before tax", async () => {
    io.r = slip();
    const t = text(await render(await page()));
    for (const w of ["Klinik Sintetis", "Slip Komisi November 2026", "5 Des 2026, transfer", "Potongan utang lama (komisi yang dibayar Oktober 2026)", "sebelum pajak penghasilan", "Rp50.000", "WITA"]) expect(t).toContain(w);
  });
  it("a role that may not read others' slips gets no figures; the own slip has no such door and refuses who earns none", async () => {
    for (const role of ["manager", "bc", "admin_pusat"]) {
      io.role = role;
      io.r = slip();
      expect(text(await render(await page())), role).not.toMatch(/Rp/);
    }
    io.role = "bc";
    const mine = await render(await import("../../src/app/(app)/saya/komisi/slip/[batch]/page"));
    expect(mine).toContain('href="/saya/komisi"');
    expect(text(mine)).toContain("Rp350.000");
  });
});

describe("per-person batch breakdown (0669)", () => {
  const page = () => import("../../src/app/(app)/komisi/batch/[id]/rincian/[staf]/page");
  const breakdown = (over: object = {}) => ({
    role: "owner",
    batch: { id: ID, period: "2026-11", state: "paid" },
    staff: "Ayu BC",
    line: { gross: 250_000, adjustments: -120_000, carry_forward_in: 0, net_payable: 100_000, carry_forward_out: 20_000, lowered: 50_000, recovered: 50_000 },
    total: 3,
    page: 1,
    rows: [
      { id: "r1", part: "earned", at: "2026-11-10T03:00:00Z", type: "closing_bc", amount: 200_000, basis: 4_000_000, cause: null, branch: "Kemang", timezone: "Asia/Jakarta", item: "Laser Glow", invoice: { id: "inv1", number: "INV-202611-0001" }, mrn: "RM-001", rule: { kind: "percent", basis_points: 500, fixed_amount: null } },
      { id: "r2", part: "earned", at: "2026-11-11T03:00:00Z", type: "performer", amount: 50_000, basis: 0, cause: null, branch: "Kemang", timezone: "Asia/Jakarta", item: "Facial Paket", invoice: null, mrn: "RM-002", rule: { kind: "fixed", basis_points: null, fixed_amount: 50_000 } },
      { id: "r3", part: "debt", at: "2026-11-12T03:00:00Z", type: "closing_bc", amount: -70_000, basis: null, cause: "refund", branch: "Kemang", timezone: "Asia/Jakarta", item: "Laser Lama", invoice: { id: "inv0", number: "INV-202610-0009" }, mrn: "RM-003", rule: null },
    ],
    ...over,
  });

  it("shows percent and fixed rules, bill links, debt note, list-card and Lihat Slip only when paid", async () => {
    io.role = "owner";
    io.r = breakdown();
    const html = await render(await page());
    const t = text(html);
    expect(html).toContain('data-slot="list-card"');
    expect(html).toContain(`href="/komisi/batch/${ID}/slip/${ID}"`);
    expect(t).toContain("Lihat Slip");
    expect(t).toContain("Rincian Komisi Ayu BC");
    expect(t).toContain("Batch November 2026, 3 transaksi.");
    expect(t).toContain("Rp4.000.000");
    expect(t).toContain("5%");
    expect(t).toContain("Tetap");
    expect(t).toContain("Rp50.000");
    expect(t).toContain("Tanpa tagihan");
    expect(html).toContain('href="/kasir/inv1"');
    expect(t).toContain("Penyesuaian: Refund");
    expect(t).toContain("masuk utang lama");
    expect(t).toContain("Koreksi atas komisi yang sudah pernah dibayar masuk utang lama.");
    expect(t).toContain("paling banyak setengah dari komisi bulan itu");
    expect(t).toContain("Angka di sini sebelum pajak penghasilan.");

    io.r = breakdown({ batch: { id: ID, period: "2026-11", state: "draft" } });
    const draft = await render(await page());
    expect(draft).not.toContain("Lihat Slip");
    expect(text(draft)).toContain("Angka sementara, masih bisa berubah sampai batch diajukan.");
  });

  it("a batch from before 0269 shows the parts of the batch page, which add up to the payment, and no old debt with its own limit", async () => {
    io.role = "owner";
    const amounts = (t: string) => ["Komisi", "Penyesuaian", "Bawaan bulan lalu", "Dibawa ke bulan berikutnya", "Dibayarkan"].map((l) => {
      const m = new RegExp(`${l} ([-−]?)Rp([\\d.]+)`).exec(t);
      return m ? Number(m[2].replace(/\./g, "")) * (m[1] ? -1 : 1) : null;
    });
    io.r = breakdown({ line: { ...old, gross: 1_000_000, adjustments: -70_000, carry_forward_in: 1_200_000, carry_forward_out: 270_000, net_payable: 0 } });
    const t = text(await render(await page()));
    expect(amounts(t)).toEqual([1_000_000, -70_000, -1_200_000, 270_000, 0]);
    expect(t).not.toContain("utang lama");
    io.r = breakdown({ line: { ...old, gross: 1_000_000, adjustments: 0, carry_forward_in: 400_000, carry_forward_out: 0, net_payable: 600_000 } });
    expect(amounts(text(await render(await page())))).toEqual([1_000_000, null, -400_000, null, 600_000]);
  });

  it("empty rows keep figures and show the old-debt sentence; non-batch roles are refused", async () => {
    io.role = "finance";
    io.r = breakdown({ total: 0, rows: [], line: { gross: 0, adjustments: 0, carry_forward_in: 40_000, net_payable: 0, carry_forward_out: 40_000, lowered: 0, recovered: 0 } });
    const empty = text(await render(await page()));
    expect(empty).toContain("Komisi Rp0");
    expect(empty).toContain("Sisa utang Rp40.000"); // the old debt the sentence below speaks of
    expect(empty).toContain("Tidak ada transaksi baru untuk orang ini di batch ini. Angkanya dari utang lama.");

    for (const role of ["manager", "bc", "admin_pusat"]) {
      io.role = role;
      io.r = breakdown();
      const refused = text(await render(await page()));
      expect(refused, role).toContain("Anda tidak memiliki akses ke rincian komisi.");
      expect(refused, role).not.toContain("Laser Glow");
    }
  });
});
