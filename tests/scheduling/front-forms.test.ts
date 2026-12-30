// HYG-AUDIT-117, the front-office screens: a refusal the user may answer has its button (Antrean "Buka kunjungan terpisah", Cabang
// "Tetap Tutup"), a slot answer shows only for the date in the field, and the answers of Akhiri Keanggotaan and Cabut Peran go to the
// page's live region. Rendered on the server with useActionState stubbed (no DOM library in this repo) and ConfirmSubmit replaced by a
// recorder, as tests/ui/w11-admin-forms.test.ts; the actions run with the request, database and booking layers replaced. The database
// side is tests/scheduling/live-appointments.test.ts. The last part posts four forms to the test database: leaving the waiting list, the outcome of an offered
// slot, planning a free control and moving it.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { addDays, dayAt, key, type P, packageWorld, type PackageWorld } from "../packages/package-world";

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
vi.mock("next/navigation", async (orig) => ({ ...(await orig<object>()), useRouter: () => ({ push: () => {}, refresh: () => {} }) }));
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
const { RowChanges } = await import("../../src/app/(app)/jadwal/row-actions");
const { MoveForm, Slots } = await import("../../src/app/(app)/jadwal/janji-forms");
const { FindPatient } = await import("../../src/app/(app)/jadwal/forms");
const { MORE_PATIENTS } = await import("../../src/components/patients/label");
const { cancelAction, createAction, findPatientAction, rescheduleAction, slotsAction, waitlistAddAction } = await import("../../src/app/(app)/jadwal/actions");
const { Besok, reachColumn } = await import("../../src/app/(app)/jadwal/daftar/besok");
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
    expect(html).toContain(`href="/pasien/${U(7)}?bagian=data-diri"`); // where the missing answers are filled in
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

describe("Daftar Reservasi, Besok, for who sees no number (AU-front-11)", () => {
  const row = (n: number, patientName: string) => ({ id: U(n), patientId: U(n + 50), patientName, patientMrn: `RM-${n}`, serviceName: "Facial", performerName: "Rina", state: "booked", startsAt: new Date("2027-01-05T03:00:00Z"), endsAt: new Date("2027-01-05T04:00:00Z"), rooms: [], devices: [], links: [] });
  const page = (role: string, chat: string | null, phone: string | null) => {
    const rows = [row(31, "Sari Satu"), row(32, "Sari Dua")], masked = role === "central_cs";
    return renderToStaticMarkup(createElement(Besok, { done: false, p: { kind: "ok", ctx, role, branch: { id: U(2), name: "Kemang", timezone: "Asia/Jakarta" }, branches: [], today: "2027-01-04", day: "2027-01-05", tomorrow: "2027-01-05", rows, calls: {}, again: [],
      about: { wish: {}, last: {} }, contact: { [U(81)]: { conversation: chat, phone, masked }, [U(82)]: { conversation: null, phone, masked } } } } as never));
  };
  const head = (html: string, word: string) => html.includes(`>${word}</th>`);
  it("Central CS: no number, no missed call to record, a message only with a chat, and the sentence says who calls", () => {
    const none = page("central_cs", null, null);
    expect(none).toContain("Front office cabang menelepon pasien ini.");
    expect(none).not.toMatch(/Salin Pesan|Tidak Diangkat|Lengkapi nomor|Belum ada chat|Hubungi pasien, lalu/);
    expect([head(none, "Nomor"), head(none, "WhatsApp"), none.includes("Konfirmasi")]).toEqual([false, false, true]);
    const one = page("central_cs", U(70), null);
    expect([head(one, "WhatsApp"), one.includes(`href="/pesan/${U(70)}"`), one.includes("Salin Pesan"), one.includes("Belum ada chat"), one.includes("Tidak Diangkat")]).toEqual([true, true, true, true, false]);
  });
  it("the front office keeps the number, the message and the missed call", () => {
    const fo = page("fo_cashier", null, "+6281234567890");
    expect(fo).toContain('href="tel:+6281234567890"');
    expect(fo).toMatch(/Salin Pesan[\s\S]*Tidak Diangkat/);
    expect(reachColumn("fo_cashier", {})).toBe("Nomor");
  });
});

describe("Tambah Libur over live appointments", () => {
  const TOLD = ""; // the form wraps the action (useTold), so it has no name
  const conflict = { id: U(9), day: "Sen, 4 Jan", time: "10.00–10.30 WIB", patient: "Sari Sintetis", service: "Konsultasi", staff: "dr. Sintetis", href: "/jadwal?tanggal=2027-01-04" };
  const refused = (conflicts?: unknown[]) => ({ error: "Masih ada janji temu.", n: 1, values: { date: "2027-01-04", reason: "Renovasi" }, conflicts });
  it("lists the appointments and offers Tetap Tutup, which asks first and posts tetap=1; without a refusal there is no such button", () => {
    stub.answers = { [TOLD]: refused([conflict]) };
    const html = render(AddClosureForm, { branch: U(2), today: "2027-01-01" });
    expect(html).toContain("Sari Sintetis · Konsultasi · dr. Sintetis");
    expect(html).toContain('href="/jadwal?tanggal=2027-01-04"');
    expect(asked.calls).toEqual([expect.objectContaining({ label: "Tetap Tutup", name: "tetap", value: "1", ask: expect.stringMatching(/^Janji temu di atas tidak ikut berubah .* Tetap tambahkan libur\?$/) })]);
    expect(html).toContain(`name="shown" value="${U(9)}"`); // the closure is made only over what was listed
    expect(html).not.toContain('name="tetap"');
    // Enter in the reason presses the first submit button: the plain one
    expect(html.indexOf(">Tambah Libur<")).toBeLessThan(html.indexOf(">Tetap Tutup<"));
    for (const answer of [{}, { error: "Pilih tanggal libur.", n: 1, values: {} }]) {
      stub.answers = { [TOLD]: answer };
      expect(render(AddClosureForm, { branch: U(2), today: "2027-01-01" })).not.toContain("Tetap Tutup");
    }
  });
  it("Tetap Tutup leaves once the date, a time or the reason differs from what was refused", () => {
    stub.answers = { [TOLD]: refused([conflict]) };
    for (const [edited, stands] of [[{}, true], [{ date: "2027-01-05" }, false], [{ from: "09:00" }, false], [{ until: "24:00" }, false], [{ reason: "Banjir" }, false]] as const) {
      stub.edited = edited;
      expect([edited, render(AddClosureForm, { branch: U(2), today: "2027-01-01" }).includes(">Tetap Tutup<")]).toEqual([edited, stands]);
    }
  });
  it("a list that could not be read leaves the button, so the refusal is never a dead end", async () => {
    io.tenant.mockRejectedValueOnce(Object.assign(new CommandError("ERR_VERSION_CONFLICT"), { reason: "appointment_conflict" })).mockRejectedValueOnce(new Error("read failed"));
    const s = await addClosureAction({}, post({ branch: U(2), date: "2027-01-04", reason: "Renovasi" }));
    expect(s.conflicts).toEqual([]);
    stub.answers = { [TOLD]: s };
    render(AddClosureForm, { branch: U(2), today: "2027-01-01" });
    expect(asked.calls).toEqual([expect.objectContaining({ label: "Tetap Tutup", ask: expect.stringMatching(/^Janji temu pada waktu itu /) })]);
  });
});

describe("the slot picker and its answers name the date", () => {
  // `asked`: the question (service, performer, date) an answer belongs to
  const found = (date: string) => ({ date, asked: `${U(4)}||${date}`, next: [], n: 1, slots: [{ start: `${date}T03:00:00.000Z`, label: "10.00", free: [{ id: U(3), name: "dr. Sintetis", permit: null }] }] });
  const props = { id: U(9), branch: U(2), tz: "Asia/Jakarta", versionId: U(4), performerId: U(3), performers: [], date: "2027-01-04", today: "2027-01-01", shown: "none", depositText: "Tidak ada DP.", clinicNote: null, back: "/jadwal" };
  it("shows the slots of the date in the field, posted by the form that saves, and none that belong to another date", () => {
    stub.answers = { slotsAction: found("2027-01-04") };
    const html = render(MoveForm, props);
    expect(html).toContain("Jam kosong Senin, 4 Jan 2027");
    const radio = /<input(?=[^>]*type="radio")(?=[^>]*name="start")[^>]*\bform="([^"]+)"/.exec(html);
    expect(radio).not.toBeNull();
    expect(html).toContain(`<form id="${radio![1]}"`);
    for (const s of [found("2027-01-05"), { date: "2027-01-05", asked: `${U(4)}||2027-01-05`, slots: [], next: [{ date: "2027-01-06", label: "Rab, 6 Jan" }], n: 1 }]) {
      stub.answers = { slotsAction: s };
      const other = render(MoveForm, props);
      expect(other).not.toMatch(/Jam kosong|type="radio"|Tidak ada jam kosong|Tanggal terdekat/);
    }
  });
  it("says how many people are free at a time and, for the chosen one, asks who does it with their names (FF-1)", () => {
    const free = [{ id: U(3), name: "dr. Sintetis", permit: null }, { id: U(5), name: "Wulan Sintetis", permit: "expired" }];
    const at = (h: string, people: object[]) => ({ start: `2027-01-04T${h}:00:00.000Z`, label: `${Number(h) + 7}.00`, free: people });
    stub.answers = { slotsAction: { date: "2027-01-04", asked: `${U(4)}||2027-01-04`, next: [], n: 1, slots: [at("03", free), at("04", [free[1]])] } };
    const pick = (value: string, wanted = "") => render(Slots as never, { form: "f", ctx: { t: U(1), r: "fo_cashier", b: U(2) }, branch: U(2), tz: "Asia/Jakarta", version: U(4), staff: "", date: "2027-01-04", value, wanted, onPick: vi.fn(), onDate: vi.fn(), answers: 0 });
    const open = pick("");
    expect(open).toContain("2 petugas kosong");
    expect(open).toContain("Wulan Sintetis (izin sudah lewat)"); // alone at 11.00: named at once
    expect(open).not.toContain("Siapa yang mengerjakan");
    // chosen: the names, the first one ticked; the form posts the time and that person
    const chosen = pick(`2027-01-04T03:00:00.000Z|${U(5)}`);
    expect(chosen).toContain("Siapa yang mengerjakan jam 10.00?");
    expect(chosen).toMatch(new RegExp(`form="f"[^>]*name="start"[^>]*checked=""[^>]*value="2027-01-04T03:00:00.000Z\\|${U(5)}"`));
    expect(chosen).toContain("Izin praktik Wulan Sintetis sudah lewat masa berlakunya");
    // the hour pressed on Papan is not possible for this service: said, and nothing is chosen
    expect(pick("", "14.15")).toContain("Jam 14.15 tidak cukup untuk layanan ini, atau petugasnya sudah ada janji. Pilih jam lain.");
  });
  it("the empty slot state shows reason, fix link and Muat Ulang Jam, and stays plain without why", () => {
    const empty = (why?: { text: string; ask?: string; fix?: { label: string; href: string } }) => {
      stub.answers = { slotsAction: { date: "2027-01-07", asked: `${U(4)}||2027-01-07`, next: [], slots: [], ...(why ? { why } : {}), n: 1 } };
      return render(Slots as never, { form: "f", ctx: { t: U(1), r: "manager", b: U(2) }, branch: U(2), tz: "Asia/Jakarta", version: U(4), staff: "", date: "2027-01-07", value: "", onPick: vi.fn(), onDate: vi.fn(), answers: 0 });
    };
    const withWhy = empty({ text: "Belum ada petugas layanan ini yang dijadwalkan pada tanggal itu.", fix: { label: "Isi Jadwal Praktik", href: `/jadwal-staf?cabang=${U(2)}&minggu=2027-01-07` } });
    expect(withWhy).toContain("Tidak ada jam kosong pada Kamis, 7 Jan 2027.");
    expect(withWhy).toContain("Belum ada petugas layanan ini yang dijadwalkan pada tanggal itu.");
    expect(withWhy).toContain(`href="/jadwal-staf?cabang=${U(2)}&amp;minggu=2027-01-07"`);
    expect(withWhy).toContain('target="_blank"');
    expect(withWhy).toContain("Isi Jadwal Praktik");
    expect(withWhy).toContain("Muat Ulang Jam");
    const plain = empty();
    expect(plain).toContain("Tidak ada jam kosong pada Kamis, 7 Jan 2027.");
    expect(plain).toContain("Muat Ulang Jam");
    expect(plain).not.toContain('target="_blank"');
  });
  it("slotsAction asks for the reason only on a day without hours; a failed reason leaves the answer, a failed list never says there is no hour", async () => {
    const run = async (rows: object[], reason: () => object | null) => {
      const sent: string[] = [];
      io.tenant.mockImplementationOnce((_pool: unknown, _ctx: unknown, fn: (db: unknown) => unknown) => fn({ query: async (sql: string, values?: unknown[]) => {
        sent.push(sql);
        if (sql.includes("booking_none_why")) { expect(values).toEqual([U(2), U(4), "2027-01-07", null, null]); return { rows: [{ w: reason() }] }; }
        return { rows: [{ s: rows, r: [] }] };
      } }));
      return { answer: await slotsAction({}, post({ branch: U(2), version: U(4), date: "2027-01-07", tz: "Asia/Jakarta" })), sent };
    };
    const none = await run([], () => ({ why: "nobody_on" }));
    expect(none.answer).toMatchObject({ slots: [], why: { text: "Belum ada petugas layanan ini yang dijadwalkan pada tanggal itu.", fix: { label: "Isi Jadwal Praktik" } } });
    const broken = await run([], () => { throw new Error("read failed"); });
    expect(broken.answer).toMatchObject({ date: "2027-01-07", slots: [], next: [] });
    expect(broken.answer).not.toHaveProperty("why");
    expect(broken.answer).not.toHaveProperty("error");
    expect(broken.sent).toContain("rollback to savepoint jadwal_none_why");
    const free = await run([{ starts_at: "2027-01-07T03:00:00Z", ends_at: "2027-01-07T04:00:00Z", staff_id: U(3), free: [U(3)], rooms: [], devices: [] }], () => null);
    expect(free.answer.slots).toHaveLength(1);
    expect(free.sent.join()).not.toContain("booking_none_why");

    io.tenant.mockRejectedValueOnce(new Error("read failed"));
    const failed = await slotsAction({}, post({ branch: U(2), version: U(4), date: "2027-01-07", tz: "Asia/Jakarta" }));
    expect(failed.slots).toBeUndefined();
    stub.answers = { slotsAction: failed };
    const html = render(Slots as never, { form: "f", branch: U(2), tz: "Asia/Jakarta", version: U(4), staff: "", date: "2027-01-07", value: "", onPick: vi.fn(), onDate: vi.fn(), answers: 0 });
    expect(html).toContain("Jam kosong belum bisa dimuat.");
    expect(html).toContain("Muat Ulang Jam");
    expect(html).not.toContain("Tidak ada jam kosong");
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
  it("FindPatient shows 20 rows and MORE_PATIENTS when 21 are found, and omits the note when 20 are found", async () => {
    const matches = (n: number) => Array.from({ length: n }, (_, i) => ({
      id: U(200 + i), mrn: `RM-${String(i).padStart(6, "0")}`, fullName: `Pasien ${i}`, birthYear: 1990, maskedPhone: null,
    }));
    io.tenant.mockResolvedValueOnce(matches(21)).mockResolvedValueOnce(matches(20));
    const over = await findPatientAction({}, post({ q: "pasien" }));
    expect(over.matches).toHaveLength(20);
    expect(over.more).toBe(true);
    stub.answers = { findPatientAction: over };
    const overHtml = render(FindPatient as never, { onPick: vi.fn() });
    expect(overHtml.match(/<li\b/g)).toHaveLength(20);
    expect(overHtml).toContain(MORE_PATIENTS);

    const exact = await findPatientAction({}, post({ q: "pasien" }));
    expect(exact.matches).toHaveLength(20);
    expect(exact.more).toBe(false);
    stub.answers = { findPatientAction: exact };
    const exactHtml = render(FindPatient as never, { onPick: vi.fn() });
    expect(exactHtml.match(/<li\b/g)).toHaveLength(20);
    expect(exactHtml).not.toContain(MORE_PATIENTS);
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

describe("four forms on the test database: one press stores one row, the same press again stores nothing new", () => {
  let w: PackageWorld;
  // The file replaces withTenantContext by io.tenant: here it is the real one, on the pool it gets, or on the application's when the action asks for its own.
  const live = async () => {
    const real = await vi.importActual<typeof import("../../src/db/rls/context")>("../../src/db/rls/context");
    io.tenant.mockImplementation((pool: { connect?: unknown }, bound: never, fn: never) => real.withTenantContext(pool.connect ? (pool as never) : w.app, bound, fn));
  };
  let item: string; // a service with one free control within 14 days
  beforeAll(async () => {
    const { decideApproval } = await import("../../src/modules/approvals/approvals");
    const { publish } = await import("../../src/modules/catalog/catalog");
    const { setServices } = await import("../../src/modules/org/branches/branches");
    await live();
    w = await packageWorld();
    const v = await w.as(w.OWN, (db) => publish(db, { kind: "service", code: "KONTROL-4" }, {
      name: "Facial Kontrol", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 300_000, category: "facial", prep_min: 0, treatment_min: 30, buffer_min: 0, control_count: 1, control_validity_days: 14,
      indications: "Indikasi", consent_template: "Templat", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }] } as never, "Layanan baru"));
    if (v.approvalId) await w.as(w.FH, (db) => decideApproval(db, v.approvalId!, true));
    item = v.itemId;
    await w.as(w.OWN, (db) => setServices(db, w.A.b1, [w.facial, item]));
  }, 300_000);
  beforeEach(live); // after the reset of the file's own beforeEach
  afterAll(() => w?.close());
  const rows = async (sql: string, args: unknown[]) => (await w.h.admin.query(sql, args)).rows;
  // The action as `p` posts it: its own rendered context, its own transaction on the pool of the application role.
  async function send(p: P, action: (prev: object, f: FormData) => Promise<{ ok?: string; error?: string }>, fields: Record<string, string>) {
    const { resolveContext } = await import("../../src/modules/org/identity");
    const c = await resolveContext(w.app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch });
    io.ctx = c;
    const f = new FormData(), r = renderedContext(c);
    for (const [k, v] of Object.entries({ ctx_t: r.t, ctx_r: r.r, ctx_b: r.b, ...fields })) f.set(k, v);
    const a = await action({}, f);
    return a.ok ?? `ditolak: ${a.error}`;
  }
  const events = async (id: string) => Number((await rows(`select count(*) from domain_events where aggregate_id = $1`, [id]))[0].count);
  const entry = async (id: string) => (await rows(`select state, offered_appointment_id offered, booked_appointment_id booked from waitlist_entries where id = $1`, [id]))[0];
  const inDays = (d: number) => new Date(Math.floor(Date.now() / 900_000) * 900_000 + d * 86_400_000);
  const booked = async (patient: string, at: Date) => (await rows(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
     values ($1, $2, $3, $4, $5, $6, $7, 'booked', 'phone', $5, 'fo_cashier') returning id`, [w.A.tenantId, w.A.b1, patient, w.facialV, w.DOC.staffId, at, new Date(at.getTime() + 1_800_000)]))[0].id as string;
  async function waiting(name: string) {
    const { addToWaitlist } = await import("../../src/modules/scheduling/waitlist/waitlist");
    const patient = await w.patient(w.A, w.A.b1, name);
    return { patient, id: (await w.as(w.FO, (db) => addToWaitlist(db, key(), { branchId: w.A.b1, patientId: patient, itemId: w.facial }))).entryId };
  }
  async function offered(name: string, at: Date) {
    const { cancelAppointment } = await import("../../src/modules/scheduling/appointments/appointments");
    const e = await waiting(name);
    const slot = await booked(await w.patient(w.A, w.A.b1, "Pasien Batal"), at);
    await w.as(w.FO, (db) => cancelAppointment(db, key(), slot, "Pasien berhalangan"));
    expect(await entry(e.id)).toMatchObject({ state: "offered", offered: slot });
    return { ...e, slot };
  }

  it("Keluarkan dari Daftar Tunggu", async () => {
    const { waitlistRemoveAction } = await import("../../src/app/(app)/jadwal/actions");
    const e = await waiting("Pasien Keluar Daftar"), fields = { key: key(), entry: e.id };
    expect(await send(w.FO2, waitlistRemoveAction, { ...fields, key: key() })).toMatch(/^ditolak/); // another branch
    expect(await send(w.FO, waitlistRemoveAction, fields)).toBe("Pasien dikeluarkan dari daftar tunggu.");
    const after = [await entry(e.id), await events(e.id)];
    expect(after[0]).toMatchObject({ state: "removed" });
    expect(await send(w.FO, waitlistRemoveAction, fields)).toBe("Pasien dikeluarkan dari daftar tunggu.");
    expect([await entry(e.id), await events(e.id)]).toEqual(after);
  });

  it("the outcome of an offered slot: declined waits on, booked leaves with the appointment", async () => {
    const { waitlistOutcomeAction } = await import("../../src/app/(app)/jadwal/actions");
    const no = await offered("Pasien Menolak", inDays(3)), decline = { key: key(), entry: no.id, offered: no.slot };
    for (let press = 0, seen = 0; press < 2; press++) {
      expect(await send(w.FO, waitlistOutcomeAction, decline)).toBe("Pasien menolak slot ini dan tetap menunggu di daftar.");
      expect(await entry(no.id)).toEqual({ state: "waiting", offered: null, booked: null });
      seen ||= await events(no.id);
      expect(await events(no.id)).toBe(seen);
    }
    const { waitlistRemoveAction } = await import("../../src/app/(app)/jadwal/actions");
    await send(w.FO, waitlistRemoveAction, { key: key(), entry: no.id }); // so that the next free slot is offered to the next patient
    const yes = await offered("Pasien Setuju", inDays(4)), own = await booked(yes.patient, inDays(4)), accept = { key: key(), entry: yes.id, offered: yes.slot, booked: own };
    for (let press = 0, seen = 0; press < 2; press++) {
      expect(await send(w.FO, waitlistOutcomeAction, accept)).toBe("Pasien setuju. Janjinya tercatat dan pasien keluar dari daftar tunggu.");
      expect(await entry(yes.id)).toMatchObject({ state: "booked", booked: own });
      seen ||= await events(yes.id);
      expect(await events(yes.id)).toBe(seen);
    }
  });

  it("Jadwalkan Kontrol and Ganti Tanggal of a free control", async () => {
    const { planAction, moveAction } = await import("../../src/app/(app)/jadwal/kontrol/gratis/actions");
    const { issueKasirInvoice, openKasirInvoice, receivePayment } = await import("../../src/modules/cashier/kasir/kasir");
    const patient = await w.patient(w.A, w.A.b1, "Pasien Kontrol Gratis");
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: patient }));
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: item, quantity: 1 }]));
    await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: 300_000, cashTendered: 300_000 }]));
    const line = (await rows(`select id from invoice_lines where invoice_id = $1`, [invoiceId]))[0].id as string;
    const controls = () => rows(`select id, state, control_date::text as date from consultation_controls where invoice_line_id = $1 order by seq, scheduled_at, id`, [line]);
    const plan = { key: key(), line, date: addDays(dayAt(), 3) };
    expect(await send(w.FO2, planAction, { ...plan, key: key() })).toMatch(/^ditolak/); // another branch
    expect(await send(w.FO, planAction, plan)).toBe("Kontrol gratis dijadwalkan.");
    const [first, ...none] = await controls();
    expect([first.state, first.date, none]).toEqual(["scheduled", plan.date, []]);
    expect(await send(w.FO, planAction, plan)).toBe("Kontrol gratis dijadwalkan.");
    expect(await controls()).toEqual([first]);
    const move = { key: key(), control: first.id as string, date: addDays(dayAt(), 5) };
    expect(await send(w.FO, moveAction, move)).toBe("Tanggal kontrol diganti.");
    const moved = await controls();
    expect(moved.filter((c) => c.state === "scheduled").map((c) => c.date)).toEqual([move.date]);
    expect(await send(w.FO, moveAction, move)).toBe("Tanggal kontrol diganti.");
    expect(await controls()).toEqual(moved);
  });
});
