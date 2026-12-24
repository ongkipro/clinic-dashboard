// HYG-AUDIT-117, the front-office screens: a refusal the user may answer has its button (Antrean "Buka kunjungan terpisah", Cabang
// "Tetap Tutup"), a slot answer shows only for the date in the field, and the answers of Akhiri Keanggotaan and Cabut Peran go to the
// page's live region. Rendered on the server with useActionState stubbed (no DOM library in this repo) and ConfirmSubmit replaced by a
// recorder, as tests/ui/w11-admin-forms.test.ts; the actions run with the request, database and booking layers replaced. The database
// side is tests/scheduling/live-appointments.test.ts.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

type QueueState = import("../../src/app/(app)/antrean/actions").QueueState;
type Run = (p: object, f: FormData) => Promise<Record<string, unknown>>;
const stub = vi.hoisted(() => ({ answers: {} as Record<string, object>, runs: [] as unknown[], edited: null as object | null }));
vi.mock("react", async (orig) => {
  const r = await orig<typeof import("react")>();
  // the answer of the action by its name; an inline wrapper (useSaidAbove) has none and is only recorded
  // `edited`: what the Tambah Libur fields say now (its one state with a date and an end), in place of the refused values
  const useState = (init: unknown) => {
    const real = r.useState(init);
    return stub.edited && init && typeof init === "object" && "date" in init && "until" in init ? [{ ...init, ...stub.edited }, () => undefined] : real;
  };
  return { ...r, useState, useActionState: (run: { name: string }) => { stub.runs.push(run); return [stub.answers[run.name] ?? {}, () => undefined, false]; } };
});
const asked = vi.hoisted(() => ({ calls: [] as { label: string; ask: string; name?: string; value?: string }[] }));
vi.mock("../../src/app/(app)/kasir/confirm", async () => {
  const { createElement: h } = await import("react");
  return { ConfirmSubmit: (p: (typeof asked.calls)[number]) => { asked.calls.push(p); return h("button", { type: "submit" }, p.label); } };
});
// a closed menu or dialog renders nothing on the server: drawn open here, so its links and words are read
vi.mock("../../src/components/ui/dropdown-menu", async () => {
  const { createElement: h, Fragment } = await import("react");
  const show = ({ children }: { children?: React.ReactNode }) => h(Fragment, null, children);
  return { DropdownMenu: show, DropdownMenuTrigger: show, DropdownMenuContent: show, DropdownMenuItem: ({ children, disabled }: { children?: React.ReactNode; disabled?: boolean }) => h("div", { "aria-disabled": disabled }, children) };
});
const said = vi.hoisted(() => vi.fn());
vi.mock("../../src/components/ui/announcer", () => ({ useAnnounce: () => said }));
const io = vi.hoisted(() => ({ ctx: null as unknown, tenant: vi.fn(), end: vi.fn(), visit: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => ({ kind: "ok", active: { context: io.ctx } }), appPool: async () => ({}) }));
vi.mock("../../src/db/rls/context", async (orig) => ({ ...(await orig<typeof import("../../src/db/rls/context")>()), withTenantContext: io.tenant }));
vi.mock("../../src/app/(app)/hari-ini/actions", () => ({ checkInAction: io.visit, closeVisitAction: io.visit, closingOpenAction: async () => null }));
vi.mock("../../src/app/(app)/kasir/paket-saldo/data", () => ({ READERS: new Set(["owner", "manager", "fo_cashier"]) }));
vi.mock("../../src/modules/org/staff/actions", () => ({
  assignRoleAction: vi.fn(), cancelInviteAction: vi.fn(), decideRoleRequestAction: vi.fn(), dutyAction: vi.fn(), endMembershipAction: io.end,
  inviteAction: vi.fn(), removeRoleAction: io.end, revokeSessionAction: vi.fn(),
  endMembershipOnAction: vi.fn(), releaseLeftAction: vi.fn(), replaceStaffAction: vi.fn(), withdrawEndAction: vi.fn(),
}));

const { WalkIn } = await import("../../src/app/(app)/antrean/forms");
const { walkInAction } = await import("../../src/app/(app)/antrean/actions");
const { purposeNow } = await import("../../src/app/(app)/antrean/labels");
const { CheckIn, CloseVisit } = await import("../../src/app/(app)/hari-ini/forms");
const { AddClosureForm } = await import("../../src/app/(app)/pengaturan/cabang/forms");
const { addClosureAction } = await import("../../src/app/(app)/pengaturan/cabang/actions");
const { MoveForm, RowChanges } = await import("../../src/app/(app)/jadwal/janji-forms");
const { cancelAction, createAction, rescheduleAction, waitlistAddAction } = await import("../../src/app/(app)/jadwal/actions");
const { RemoveRole } = await import("../../src/app/(app)/staf/forms");
const { EndMembership } = await import("../../src/app/(app)/staf/leaving-forms");
const { renderedContext } = await import("../../src/modules/org/context/context");
const { CommandError } = await import("../../src/lib/command");

const U = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const active = { tenantId: U(1), actingRole: "manager", activeBranchId: U(2), staffId: U(3) } as never;
const ctx = renderedContext(active);
const render = (c: unknown, p: object) => {
  asked.calls = [];
  stub.runs = [];
  return renderToStaticMarkup(createElement(c as never, { ctx, ...p } as never));
};
const post = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ ctx_t: ctx.t, ctx_r: ctx.r, ctx_b: ctx.b, ...o })) f.set(k, v);
  return f;
};
beforeEach(() => {
  stub.answers = {};
  stub.edited = null;
  io.ctx = active;
  io.tenant.mockReset();
  io.end.mockReset();
  io.visit.mockReset();
  said.mockReset();
});

describe("Antrean: a walk-in refused because the patient has a booking today", () => {
  const match = (n: number, fullName: string) => ({ id: U(n), fullName, mrn: `RM-00000${n}`, birthYear: 1990, maskedPhone: null });
  const show = (open: boolean, branch: string | null = null) => {
    stub.answers = {
      findPatientAction: { matches: [match(7, "Sari Sintetis"), match(8, "Tono Sintetis")], n: 1 },
      walkInAction: { error: "Pasien ini punya janji hari ini.", n: 1, booking: { patient: U(7), appointment: U(9), time: "10.00", service: "Konsultasi", from: "08.00", open } },
    };
    return render(WalkIn, { branch });
  };
  it("the patient's own row names the booking and offers both answers; another row does not", () => {
    const html = show(true);
    const [, sari, tono] = html.split("<li ");
    expect(sari).toContain("Punya janji hari ini jam 10.00 (Konsultasi).");
    expect(sari).toMatch(/<a [^>]*href="\/hari-ini"[^>]*>Pasien Datang untuk janji ini<\/a>/);
    expect(sari).toContain("Buka kunjungan terpisah");
    expect(tono).not.toMatch(/Punya janji|kunjungan terpisah/);
    expect(asked.calls).toEqual([expect.objectContaining({ label: "Buka kunjungan terpisah", name: "separate", value: "1", ask: expect.stringMatching(/janji jam 10\.00\. .* janjinya tetap terbuka\. Lanjutkan\?$/) })]);
    // separate=1 comes from the confirmed press only
    expect(html).not.toContain('name="separate"');
  });
  it("an Owner's branch travels to Hari Ini; before the window the row says from when, without a link", () => {
    expect(show(true, U(2))).toContain(`href="/hari-ini?cabang=${U(2)}"`);
    const early = show(false);
    expect(early).toContain("Pasien Datang untuk janji ini baru bisa mulai jam 08.00.");
    expect(early).not.toContain("Pasien Datang untuk janji ini</a>");
    expect(early).toContain("Buka kunjungan terpisah");
  });
});

describe("Antrean: Keperluan and the answer of a walk-in (GAPS N02)", () => {
  const show = (answer: object) => {
    stub.answers = { findPatientAction: { matches: [{ id: U(7), fullName: "Sari Sintetis", mrn: "RM-000007", birthYear: 1990, maskedPhone: null }], n: 1 }, walkInAction: answer };
    return render(WalkIn, { branch: null });
  };
  it("asks an optional purpose once above the matches and posts it with the visit; without matches it does not ask", () => {
    const html = show({});
    expect(html).toContain("Keperluan (boleh dikosongkan)");
    expect(html).toMatch(/<input type="hidden" name="purpose" value=""\/>/);
    stub.answers = { findPatientAction: { matches: [], n: 1 } };
    expect(render(WalkIn, { branch: null })).not.toContain("Keperluan");
  });
  it("says with the number what is missing and that a package is active, each with its link", () => {
    const html = show({ ok: "Kunjungan dibuka.", number: "A-003", n: 1, arrived: { patient: U(7), missing: ["agama", "pendidikan"], pack: "active", openPack: true } });
    expect(html).toContain("Nomor antrean A-003");
    expect(html).toContain("Sari Sintetis · Belum diisi: agama, pendidikan. Tanyakan sekarang.");
    expect(html).toContain(`href="/pasien/${U(7)}"`);
    expect(html).toContain(`href="/kasir/paket-saldo/${U(7)}"`);
    expect(html).not.toMatch(/Rp/);
  });
});

describe("Antrean: the purpose never passes to the next patient (review of N02)", () => {
  it("stays after a refusal, is empty after a number, and stays empty when the next patient is refused", async () => {
    expect(purposeNow({ value: "kontrol", at: 0 }, undefined)).toBe("kontrol");
    const run = async (prev: QueueState, answer: () => Promise<unknown>) => { io.tenant.mockImplementationOnce(answer); return walkInAction(prev, post({ key: U(20), patient: U(7), purpose: "kontrol" })); };
    const refused = await run({}, async () => { throw Object.assign(new CommandError("ERR_VERSION_CONFLICT"), { reason: "already_open" }); });
    expect([refused.n, refused.given, purposeNow({ value: "kontrol", at: 0 }, refused.given)]).toEqual([1, undefined, "kontrol"]);
    const given = await run(refused, async () => ({ number: "A-001" }));
    expect([given.number, given.given, purposeNow({ value: "kontrol", at: 0 }, given.given)]).toEqual(["A-001", 2, ""]);
    const next = await run(given, async () => { throw Object.assign(new CommandError("ERR_VERSION_CONFLICT"), { reason: "already_open" }); });
    expect([next.error, next.number, purposeNow({ value: "kontrol", at: 0 }, next.given), purposeNow({ value: "produk", at: 2 }, next.given)])
      .toEqual(["Pasien ini sudah tercatat datang dan kunjungannya belum ditutup. Lihat di Hari Ini.", undefined, "", "produk"]);
  });
});

describe("Tambah Libur over live appointments", () => {
  const conflict = { id: U(9), day: "Sen, 4 Jan", time: "10.00–10.30 WIB", patient: "Sari Sintetis", service: "Konsultasi", staff: "dr. Sintetis", href: "/jadwal?tanggal=2027-01-04" };
  const refused = (conflicts?: unknown[]) => ({ error: "Masih ada janji temu.", n: 1, values: { date: "2027-01-04", reason: "Renovasi" }, conflicts });
  it("lists the appointments and offers Tetap Tutup, which asks first and posts tetap=1; without a refusal there is no such button", () => {
    stub.answers = { addClosureAction: refused([conflict]) };
    const html = render(AddClosureForm, { branch: U(2), today: "2027-01-01" });
    expect(html).toContain("Sari Sintetis · Konsultasi · dr. Sintetis");
    expect(html).toContain('href="/jadwal?tanggal=2027-01-04"');
    expect(asked.calls).toEqual([expect.objectContaining({ label: "Tetap Tutup", name: "tetap", value: "1", ask: expect.stringMatching(/^Janji temu di atas tidak ikut berubah .* Tetap tambahkan libur\?$/) })]);
    expect(html).not.toContain('name="tetap"');
    // Enter in the reason presses the first submit button: the plain one
    expect(html.indexOf(">Tambah Libur<")).toBeLessThan(html.indexOf(">Tetap Tutup<"));
    for (const answer of [{}, { error: "Pilih tanggal libur.", n: 1, values: {} }]) {
      stub.answers = { addClosureAction: answer };
      expect(render(AddClosureForm, { branch: U(2), today: "2027-01-01" })).not.toContain("Tetap Tutup");
    }
  });
  it("Tetap Tutup leaves once the date, a time or the reason differs from what was refused", () => {
    stub.answers = { addClosureAction: refused([conflict]) };
    for (const [edited, stands] of [[{}, true], [{ date: "2027-01-05" }, false], [{ from: "09:00" }, false], [{ until: "24:00" }, false], [{ reason: "Banjir" }, false]] as const) {
      stub.edited = edited;
      expect([edited, render(AddClosureForm, { branch: U(2), today: "2027-01-01" }).includes(">Tetap Tutup<")]).toEqual([edited, stands]);
    }
  });
  it("a list that could not be read leaves the button, so the refusal is never a dead end", async () => {
    io.tenant.mockRejectedValueOnce(Object.assign(new CommandError("ERR_VERSION_CONFLICT"), { reason: "appointment_conflict" })).mockRejectedValueOnce(new Error("read failed"));
    const s = await addClosureAction({}, post({ branch: U(2), date: "2027-01-04", reason: "Renovasi" }));
    expect(s.conflicts).toEqual([]);
    stub.answers = { addClosureAction: s };
    render(AddClosureForm, { branch: U(2), today: "2027-01-01" });
    expect(asked.calls).toEqual([expect.objectContaining({ label: "Tetap Tutup", ask: expect.stringMatching(/^Janji temu pada waktu itu /) })]);
  });
});

describe("the slot picker and its answers name the date", () => {
  // `asked`: the question (service, performer, date) an answer belongs to
  const found = (date: string) => ({ date, asked: `${U(4)}||${date}`, next: [], n: 1, slots: [{ value: `${date}T03:00:00.000Z|${U(3)}`, start: "", label: "10.00", staffId: U(3), staff: "dr. Sintetis", expired: false }] });
  const props = { id: U(9), branch: U(2), tz: "Asia/Jakarta", versionId: U(4), performerId: U(3), performers: [], date: "2027-01-04", today: "2027-01-01", shown: "none", depositText: "Tidak ada DP.", clinicNote: null, back: "/jadwal" };
  it("shows the slots of the date in the field, posted by the form that saves, and none that belong to another date", () => {
    stub.answers = { slotsAction: found("2027-01-04") };
    const html = render(MoveForm, props);
    expect(html).toContain("Slot kosong Senin, 4 Jan 2027");
    const radio = /<input(?=[^>]*type="radio")(?=[^>]*name="start")[^>]*\bform="([^"]+)"/.exec(html);
    expect(radio).not.toBeNull();
    expect(html).toContain(`<form id="${radio![1]}"`);
    for (const s of [found("2027-01-05"), { date: "2027-01-05", asked: `${U(4)}||2027-01-05`, slots: [], next: [{ date: "2027-01-06", label: "Rab, 6 Jan" }], n: 1 }]) {
      stub.answers = { slotsAction: s };
      const other = render(MoveForm, props);
      expect(other).not.toMatch(/Slot kosong|type="radio"|Tidak ada slot kosong|Tanggal terdekat/);
    }
  });
  it("Simpan Janji and Simpan Jadwal Baru answer with the date and time in the branch's zone", async () => {
    io.tenant.mockResolvedValue(undefined);
    const start = `2027-01-04T03:00:00.000Z|${U(3)}`;
    const key = crypto.randomUUID();
    expect((await createAction({}, post({ key, branch: U(2), patient: U(7), version: U(4), channel: "phone", start, tz: "Asia/Jakarta" }))).ok).toBe("Janji dibuat untuk Sen, 4 Jan 2027 jam 10.00.");
    expect((await rescheduleAction({}, post({ key, id: U(9), shown: "none", start: `2027-01-04T15:30:00.000Z|${U(3)}`, tz: "Asia/Jayapura" }))).ok).toBe("Jadwal diubah ke Sel, 5 Jan 2027 jam 00.30.");
  });
  it("a moved booking's old row keeps only its link: the change is said on the new appointment's page", () => {
    const row = (state: string) => render(RowChanges, { id: U(9), state, label: "Sari", noShowReady: false, noShowLabel: "10.15 WIB", ask: "", children: "Buka Janji" });
    expect(row("rescheduled")).toBe("Buka Janji");
    const open = row("booked");
    expect(open).toMatch(new RegExp(`Konfirmasi.*href="/jadwal/${U(9)}"[^>]*>.*Buka Janji.*href="/jadwal/${U(9)}\\?aksi=ubah".*href="/jadwal/${U(9)}\\?aksi=batal"`, "s"));
    expect(open).toMatch(/aria-disabled="true"[^>]*>[\s\S]*Tandai Tidak Datang/);
    expect(open).toContain("Tidak Datang tersedia mulai 10.15 WIB.");
  });
});

describe("Akhiri Keanggotaan and Cabut Peran", () => {
  it("say their success, with the appointments left behind, above the control that disappears; a refusal is not said there", async () => {
    for (const [c, p] of [[EndMembership, { staffId: U(3) }], [RemoveRole, { staffId: U(3), role: "doctor", label: "Dokter", branches: [], left: [] }]] as const) {
      render(c, p);
      const run = stub.runs[0] as Run;
      said.mockReset();
      io.end.mockResolvedValueOnce({ error: "Data tidak ditemukan." });
      await run({}, post({ staff: U(3) }));
      expect(said).not.toHaveBeenCalled();
      const ok = "Peran dicabut. Masih ada 1 janji temu mendatang atas nama staf ini.";
      io.end.mockResolvedValueOnce({ ok });
      expect(await run({}, post({ staff: U(3) }))).toEqual({ ok });
      expect(said.mock.calls).toEqual([[ok]]);
    }
  });
});

describe("Hari Ini: the answer is said once and stands on the row", () => {
  it("Pasien Datang names the parts of the record that are missing", async () => {
    render(CheckIn, { id: U(9), label: "Sari Sintetis", ready: true, missing: ["agama", "pekerjaan"] });
    io.visit.mockResolvedValueOnce({ ok: "Tersimpan.", n: 1 });
    await (stub.runs[0] as Run)({}, post({}));
    expect(said).toHaveBeenCalledExactlyOnceWith("Sari Sintetis dicatat datang. Data belum lengkap: agama, pekerjaan. Tanyakan sekarang.");
  });
  it.each([
    ["Pasien Datang", CheckIn, { id: U(9), label: "Sari Sintetis", ready: true }, /Sari Sintetis dicatat datang/],
    ["Tutup Kunjungan", CloseVisit, { id: U(9), label: "Sari Sintetis" }, /Kunjungan Sari Sintetis ditutup/],
  ] as const)("%s: a success is said above the lists, a refusal stays beside the button", async (_, form, props, text) => {
    render(form, props);
    const run = stub.runs[0] as Run;
    io.visit.mockResolvedValueOnce({ error: "Data sudah berubah.", n: 1 });
    expect((await run({}, post({}))).error).toBe("Data sudah berubah.");
    expect(said).not.toHaveBeenCalled();
    io.visit.mockResolvedValueOnce({ ok: "Tersimpan.", n: 2 });
    await run({}, post({}));
    expect(said).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(text));
  });
});

describe("Jadwal: a missing field is named once, at the field (walk of the front desk, 24 Dec 2026)", () => {
  it("the waiting list never takes a service nobody chose", async () => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ branch: U(1), patient: U(2), item: "" })) f.set(k, v);
    expect(await waitlistAddAction({}, f)).toMatchObject({ error: "Pasien belum masuk daftar tunggu.", fields: { item: "Pilih layanan." } });
    expect(io.tenant).not.toHaveBeenCalled();
  });
  it("a cancellation without a reason says what did not happen, and the field says what to write", async () => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ id: U(3), cause: "pasien", reason: "x" })) f.set(k, v);
    const out = await cancelAction({}, f);
    expect(out).toMatchObject({ error: "Janji belum dibatalkan.", fields: { reason: "Tulis alasan pembatalan (minimal 3 huruf)." } });
    expect(io.tenant).not.toHaveBeenCalled();
  });
});

describe("Pasien Baru after a search that found nobody", () => {
  it.each([
    ["0812-3456 789", { name: "", phone: "0812-3456 789" }], ["+62 812 3456", { name: "", phone: "+62 812 3456" }], ["  Sari Dewi ", { name: "Sari Dewi", phone: "" }],
    ["RM-000100", { name: "", phone: "" }], ["", { name: "", phone: "" }],
  ])("%j is carried to the field it belongs in", async (q, want) => {
    const { typedPatient } = await import("../../src/app/(app)/jadwal/baru/caller-form");
    expect(typedPatient(q)).toEqual(want);
  });
});
