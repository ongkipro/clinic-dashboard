// Picture review A16 on the pages of the clinic: a button that has to wait says so (Simpan Hasil, Simpan Janji, Bayar), one strong button per screen, a list of hours
// that shows that it goes on, a shift named by its state, and the printed week of the doctors. Rendered on the server; readers and actions stand in (no DOM library here).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup as html } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ answers: {} as Record<string, object>, week: null as unknown, shift: null as unknown }));
vi.mock("react", async (o) => { const r = await o<typeof import("react")>(); return { ...r, useActionState: (run: { name: string }, first: unknown) => [io.answers[run.name] ?? first, () => {}, false] }; });
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath() {} }));
vi.mock("next/navigation", () => ({ redirect() {}, notFound() {}, usePathname: () => "/", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => null, requestContext: async () => ({ kind: "blocked" }) }));
vi.mock("../../src/app/(app)/active-zone", () => ({ activeZone: async () => "Asia/Jakarta" }));
vi.mock("../../src/app/(app)/jadwal-staf/cetak/data", () => ({ loadJadwalDokter: async () => io.week }));
vi.mock("../../src/app/(app)/kasir/tutup/data", () => ({ loadShift: async () => io.shift, loadShifts: async () => io.shift, loadRecap: async () => io.shift }));

const { FinishForm, TimerControls } = await import("../../src/app/(app)/ruang/forms");
const { NoteFields } = await import("../../src/app/(app)/ruang/note-fields");
const { BookForm, Slots } = await import("../../src/app/(app)/jadwal/janji-forms");
const { BayarForm } = await import("../../src/app/(app)/saya/tagihan-server/forms");
const { ConsultationForms } = await import("../../src/app/(app)/kasir/forms");
const { default: PrintWeek } = await import("../../src/app/(app)/jadwal-staf/cetak/page");
const { default: ShiftPage } = await import("../../src/app/(app)/kasir/tutup/[shiftId]/page");

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ctx = { t: U(1), r: "fo_cashier", b: U(2) } as never;
const src = (f: string) => readFileSync(join(import.meta.dirname, "../../src/app/(app)", f), "utf8");
const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
/** The button with this text: its attributes, and the text its description points at. */
const button = (out: string, name: string) => {
  const b = [...out.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].find((m) => text(m[2]) === name);
  expect(b, name).toBeTruthy();
  const by = /aria-describedby="([^"]+)"/.exec(b![1])?.[1];
  const why = by && new RegExp(`id="${by}"[^>]*>([\\s\\S]*?)</p>`).exec(out)?.[1].replace(/<[^>]+>/g, "");
  return { off: /aria-disabled="true"/.test(b![1]), dead: /\sdisabled=/.test(b![1]), why };
};
/** The async body of a page inside its main and Suspense. */
const body = async (el: unknown) => {
  let b = el as ReactElement<{ children: ReactElement }>;
  while (typeof b.type !== "function" || b.type.constructor.name !== "AsyncFunction") b = b.props.children as never;
  return html(await (b.type as unknown as (p: unknown) => Promise<ReactElement>)(b.props));
};
beforeEach(() => { io.answers = {}; });

describe("a button that has to wait", () => {
  it("Simpan Hasil while the pharmacist still has to issue a material: in reach, off, with its reason; the form can be filled in (NH-08)", () => {
    io.answers = { finishAction: { error: "x", n: 1 } }; // an answer that keeps the form open
    const form = (waits: boolean) => html(h(FinishForm, { ctx, execution: U(3), lines: [], signer: false, waits }));
    expect(button(form(true), "Simpan Hasil")).toEqual({ off: true, dead: false, why: "Menunggu bahan dari apoteker. Isian ini boleh ditulis dulu." });
    expect(button(form(false), "Simpan Hasil")).toEqual({ off: false, dead: false, why: undefined });
    expect(form(true)).toMatch(/<textarea(?![^>]*\sdisabled=)[^>]*name="note"/);
    // the page asks again by itself, else the button would stay off after the material was issued
    expect(src("ruang/[visitId]/page.tsx")).toContain("{held && <WorklistRefresh />}");
  });
  it("while the form of the end is open, its button is the only strong one (NH-08)", () => {
    const step = (p: object) => html(h(TimerControls, { ctx, execution: U(3), stage: "preparation", paused: false, stages: ["preparation", "procedure"], ...p } as never));
    for (const [out, name] of [[step({}), "Lanjut ke Tindakan"], [step({ paused: true }), "Lanjutkan"]]) {
      expect(text(out)).toContain(name);
      expect(out).toMatch(/<button[^>]*group-has-\[\[data-finish\]\]\/care:not-aria-busy:bg-background/);
    }
    io.answers = { finishAction: { error: "x", n: 1 } };
    expect(html(h(FinishForm, { ctx, execution: U(3), lines: [], signer: false }))).toMatch(/<form[^>]*data-finish=""/);
    expect(src("ruang/[visitId]/page.tsx")).toContain("group/care");
  });
  it("Simpan Janji of Janji Baru names what is still missing, in the order of the page (NH-09)", () => {
    const form = (p: object = {}) => html(h(BookForm, { ctx, branch: U(2), tz: "Asia/Jakarta", date: "2026-12-28", today: "2026-12-28", services: [{ versionId: U(4), itemId: U(5), name: "Facial" }], performers: [], patient: null, canSearch: true, register: false, back: "/jadwal", ...p }));
    const patient = { id: U(7), mrn: "RM-7", fullName: "Sari", birthYear: 1990, maskedPhone: null };
    expect(button(form(), "Simpan Janji")).toEqual({ off: true, dead: false, why: "Pilih pasien, layanan, jam, dan lewat apa janji dibuat lebih dulu." });
    expect(button(form({ patient, service: U(4) }), "Simpan Janji").why).toBe("Pilih jam dan lewat apa janji dibuat lebih dulu.");
  });
  it("Bayar of Tagihan Server without a method (NH-32)", () => {
    const out = html(h(BayarForm, { ctx, invoice: U(6), number: "VND-1", channels: ["QRIS"] }));
    expect(button(out, "Bayar")).toEqual({ off: true, dead: false, why: "Pilih metode bayar lebih dulu." });
  });
});

it("Buat Janji Tahap Berikutnya is not a second strong button beside Buat Janji of the profile (NH-05)", () => {
  expect(src("pasien/[id]/rencana-part.tsx")).toMatch(/<Button asChild variant="outline"><Link href=\{`\/jadwal\/baru\?pasien=\$\{patient\}`\}/);
});

it("a long list of hours fades at its end, in every form that has one (NH-12)", () => {
  io.answers = { slotsAction: { asked: `${U(4)}||2026-12-28`, slots: [{ start: "2026-12-28T03:00:00.000Z", label: "10.00", free: [{ id: U(8), name: "Rini" }] }] } };
  const out = html(h(Slots, { form: "f", ctx, branch: U(2), tz: "Asia/Jakarta", version: U(4), staff: "", date: "2026-12-28", value: "", onPick() {}, onDate() {}, answers: 0 }));
  expect(out).toMatch(/<div class="[^"]*overflow-y-auto[^"]*pb-6[^"]*mask-image:linear-gradient/);
  for (const f of ["jadwal/janji-forms.tsx", "jadwal/bersama/fit-slots.tsx", "jadwal/bersama/friends.tsx"]) { expect(src(f)).toContain("HOURS_BOX}"); expect(src(f)).not.toContain("max-h-[22rem]"); }
});

it("Reaksi kulit stands in the same columns as the fields of the treatment (NH-27)", () => {
  const out = html(h(NoteFields, { category: "facial", value: {}, onChange: () => {}, missing: false, signing: false }));
  expect(out.match(/grid-cols-2/g)).toHaveLength(1);
  expect(out.indexOf("Ekstraksi")).toBeLessThan(out.indexOf("Reaksi kulit"));
});

it("Tagih Konsultasi: why nothing is free stands before the button, on its line (NH-19)", () => {
  const out = html(h(ConsultationForms, { ctx, tz: "Asia/Jakarta", visit: U(3), controls: [] }));
  expect(out.indexOf("Tidak ada kontrol gratis")).toBeLessThan(out.indexOf("Tagih Konsultasi"));
  expect(out.match(/Tidak ada kontrol gratis/g)).toHaveLength(1);
});

describe("one shift", () => {
  const shift = (state: string, o: { closed?: string | null; counted?: string } = {}) => ({ kind: "ok", role: "finance", ctx, unbilled: [], cash: { explain_only: null, handover: null, dp_tomorrow: [], float: null }, machines: { machines: [], can_write: false },
    handover: { branch_id: U(2), can_write: false, staff_id: U(9), people: [], notes: [], matters: { open_bills: 0, unbilled: 0, to_hand: 0, corrections: 0, recount: 0, unconfirmed_tomorrow: 0 } },
    d: { staff_id: U(9), can_count: false, manager_decides: false, undecided: null, threshold: 0, payments: [], expected: [], open_tagihan: { count: 0, total: 0 }, k23: { sales: 0, received: 0 },
      counts: [{ id: "c1", seq: 1, counted_cash: 100_000, expected_cash: 100_000, variance: 0, counted_at: o.counted ?? "2026-12-28T10:05:00Z", counted_by: "Rina", counted_as: "fo_cashier", threshold: 0, escalated: false, reason: null, approval: null }],
      shift: { id: U(3), state, cashier: { id: U(8), name: "Rina" }, branch: { id: U(2), name: "Kemang" }, opened_at: "2026-12-28T02:00:00Z", closed_at: o.closed === undefined ? "2026-12-28T10:00:00Z" : o.closed, opening_float: 100_000, auto_opened: false } } });
  const draw = async (s: object) => { io.shift = s; return body(ShiftPage({ params: Promise.resolve({ shiftId: U(3) }), searchParams: Promise.resolve({}) })); };
  it("finance opens the recap of the closing day at the shift branch, not in Jakarta", async () => {
    const out = await draw({ ...shift("closed", { closed: "2026-12-28T15:30:00Z" }), tz: "Asia/Jayapura" });
    expect(out).toContain("hari=2026-12-29");
    expect(text(out)).toContain("Ditutup 29 Des 2026, 00.30 WIT");
  });
  it("the selected branch finds a shift opened just past midnight in Bali, and all-branches uses each shift's own zone", async () => {
    const { default: List } = await import("../../src/app/(app)/kasir/tutup/page");
    const row = { ...shift("closed").d.shift, opened_at: "2026-12-27T16:30:00Z" };
    io.shift = { kind: "ok", ctx, branch: U(2), tz: "Asia/Makassar", undivided: [], l: { role: "finance", branches: [row.branch], rows: [row] } };
    const out = await body(List({ searchParams: Promise.resolve({ cabang: U(2), tanggal: "2026-12-28" }) }));
    expect(out).toContain(`/kasir/tutup/${row.id}`);
    expect(text(out)).toContain("00.30 WITA");
    io.shift = { kind: "ok", ctx, branch: null, tz: "Asia/Jakarta", zones: { [U(2)]: "Asia/Makassar" }, undivided: [], l: { role: "finance", branches: [row.branch], rows: [row] } };
    const all = await body(List({ searchParams: Promise.resolve({ tanggal: "2026-12-28" }) }));
    expect(all).toContain(`/kasir/tutup/${row.id}`);
    expect(text(all)).toContain("00.30 WITA");
  });
  it("is Ditutup once it is closed, also after a second count, and Mulai ditutup while somebody still decides (NH-21)", async () => {
    expect(text(await draw(shift("closed")))).toContain("Ditutup 28 Des 2026");
    expect(text(await draw(shift("closed")))).not.toContain("Mulai ditutup");
    for (const s of ["pending_approval", "recount"]) expect(text(await draw(shift(s, { counted: "2026-12-28T09:59:00Z" }))), s).toContain("Mulai ditutup 28 Des 2026");
    expect(text(await draw(shift("open", { closed: null })))).toContain("Ditutup Belum ditutup");
  });
  it("what does not close it stands in the wide column, not in the side that made the page long (NH-03)", async () => {
    const rest = (await draw(shift("closed"))).split('data-slot="rest"')[1];
    const at = ["Untuk shift berikutnya", "Riwayat hitungan", "Pembayaran di shift ini"].map((x) => rest.indexOf(x));
    expect(at.every((x) => x > -1)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });
});

it("Rekap Harian labels both local dates when Jayapura is already a day ahead", async () => {
  const { default: Recap } = await import("../../src/app/(app)/kasir/rekap/page");
  const recap = { today: true, as_of: "2026-12-28T15:30:00Z", role: "finance", blind: false, money: [], refunds: 0, received: 0, top_ups: 0, deposits_in: 0, balance_used: 0, deposits_used: 0,
    sales: 0, delivered: 0, patients: { new: 0, returning: 0 }, no_show: 0, late_cancel: 0, treatments: [], treatments_done: 0, products: [], medicines_handed: 0, staff: [], open_bills: { n: 0, total: 0 }, visits_inside: 0, shifts: [] };
  io.shift = { kind: "ok", ctx, branches: null, recaps: [
    { ...recap, branch: { id: U(1), name: "Abepura" }, day: "2026-12-29", timezone: "Asia/Jayapura" },
    { ...recap, branch: { id: U(2), name: "Kemang" }, day: "2026-12-28", timezone: "Asia/Jakarta" },
  ] };
  const out = await body(Recap({ searchParams: Promise.resolve({}) }));
  expect(text(out)).toContain("Abepura · Selasa, 29 Desember 2026");
  expect(text(out)).toContain("Kemang · Senin, 28 Desember 2026");
});

it("a refund after midnight WIT keeps its own seventh day and does not show as overdue in Jakarta", async () => {
  const { RefundTable } = await import("../../src/app/(app)/piutang/refund-table");
  const row = { id: U(4), kind: "line" as const, type: "undelivered", cause: null, patient: null, invoice: null, branch: "Jayapura", amount: 100_000,
    destination: "cash" as const, state: "approved" as const, failure_code: null, requested_at: "2026-12-21T15:30:00Z", timezone: "Asia/Jayapura", covered: 0 };
  const out = text(html(h(RefundTable, { rows: [row], tz: "Asia/Jakarta", now: "2026-12-29T01:00:00Z", branches: true })));
  expect(out).toContain("22 Des 2026");
  expect(out).toContain("29 Des 2026");
  expect(out).not.toContain("Terlambat");
});

describe("Cetak Jadwal Dokter", () => {
  it("never breaks inside a range of hours, and on a narrow screen the table scrolls by keyboard and says so; none of that is printed (DT-04)", async () => {
    io.week = { kind: "ok", paper: "doctor", clinic: "PT Uji", printedBy: "Rani", now: new Date("2026-12-28T03:00:00Z"), branch: { id: U(2), name: "Kemang", address: null, timezone: "Asia/Jakarta" }, week: "2026-12-28", all: false, idle: [],
      days: Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(2026, 11, 28 + i)).toISOString().slice(0, 10)), doctors: [{ id: U(8), name: "dr. Ayu", hours: ["08.00–12.00, 13.00–16.00", "Tidak praktik", "", "", "", "", ""] }] };
    const out = await body(PrintWeek({ searchParams: Promise.resolve({}) }));
    expect(out).toContain('<td><span class="whitespace-nowrap">08.00–12.00,</span> <span class="whitespace-nowrap">13.00–16.00</span></td>');
    expect(out).toContain("<td><span>Tidak praktik</span></td>"); // words may break
    expect(out).toMatch(/<div role="region" aria-label="Tabel jadwal praktik dokter" tabindex="0" class="[^"]*overflow-x-auto[^"]*print:overflow-visible[^"]*"><table>/);
    expect(out).toMatch(/<p class="[^"]*print:hidden[^"]*">Geser tabel ke samping untuk melihat hari lain\.<\/p>/);
  });
  it("one doctor at work and one without hours: the week is not empty, and the second can be added", async () => {
    const week = io.week as { doctors: object[] };
    io.week = { ...week, idle: ["dr. Bima"] };
    const out = await body(PrintWeek({ searchParams: Promise.resolve({}) }));
    expect(text(out)).not.toContain("Belum ada jam praktik");
    expect(text(out)).toContain("Tidak ikut dicetak: dr. Bima.");
    expect(text(out)).toContain("Tanpa dokter yang tidak praktik minggu ini");
  });
});
