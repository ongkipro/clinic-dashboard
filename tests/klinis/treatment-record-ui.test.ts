// The treatment record on screen (GAPS N04): the word for a choice that was never sent, batch and expiry of a material line, the record view, the
// device past its check before the start, and "Tugas saya" on Ruang. Pure rendering, no database.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { batchText, currentNote, openVialLine, withChoice } from "../../src/app/(app)/ruang/record-text";
import { RecordView } from "../../src/app/(app)/ruang/record-view";
import type { TreatmentNote, TreatmentRecord } from "../../src/modules/treatment/record";

vi.mock("server-only", () => ({}));
const io = vi.hoisted(() => ({ proof: null as object | null, calls: [] as string[], materials: undefined as object | undefined }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => ({ kind: "ok", active: { context: { actingRole: "nurse", activeBranchId: "b1" } } }), appPool: async () => ({}) }));
vi.mock("../../src/modules/org/context/context", async (real) => ({ ...(await real<object>()), staleContext: () => false }));
vi.mock("../../src/db/rls/context", () => ({ withTenantContext: async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({}) }));
vi.mock("../../src/app/(app)/ruang/step-up", () => ({ roomProof: async (code: string, fresh: boolean) => { io.calls.push(`proof:${code}:${fresh}`); return io.proof; } }));
vi.mock("../../src/modules/treatment/treatment", async (real) => ({ ...(await real<object>()), finishTreatment: async (_d: unknown, _k: string, _e: string, x: { materials?: object }) => { io.calls.push("finish"); io.materials = x.materials; } }));
vi.mock("../../src/modules/treatment/record", async (real) => ({ ...(await real<object>()), keepNote: async (_d: unknown, _k: string, _e: string, b: string) => { io.calls.push(`keep:${b}`); }, signNote: async (_d: unknown, _k: string, _e: string, b: string) => { io.calls.push(`sign:${b}`); } }));
const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const note = (x: Partial<TreatmentNote>): TreatmentNote => ({ version: 1, kind: "original", body: "Pipi kanan", reason: null, written_by: "Ns. Ani", written_at: "2026-12-23T03:00:00Z", signed_by: null, signed_as: null, signed_at: null, ...x });
const rec = (x: Partial<TreatmentRecord>): TreatmentRecord => ({
  execution_id: "e1", visit_id: "v1", plan_item_id: "i1", name: "Peeling", branch: "Cabang A", started_at: "2026-12-23T02:00:00Z", finished_at: "2026-12-23T03:00:00Z", timezone: "Asia/Makassar",
  outcome: "completed", stop_reason: null, performer: "Ns. Ani", assistant: null, supervisor: "dr. Budi", room: "Ruang 2",
  materials: [{ name: "Asam glikolat", unit: "ml", amount: 1.5, batch_no: "B-77", expiry: "2027-03-31" }], devices: [], notes: [], ...x,
} as TreatmentRecord);

describe("words of the start", () => {
  it("an unpaid bill whose choice was never sent names the choice; with a bill, or a choice already sent, it stays the bill", () => {
    const s = (selection: string, payment: string) => ({ selection, payment }) as never;
    expect(withChoice(["consent_missing", "payment_unpaid"], s("in_progress", "not_started"))).toEqual(["consent_missing", "selection_missing"]);
    expect(withChoice(["payment_unpaid"], s("not_started", "not_started"))).toEqual(["selection_missing"]);
    expect(withChoice(["payment_unpaid"], s("done", "not_started"))).toEqual(["payment_unpaid"]);
    // the bill is paid in full and this treatment was not on it: nobody has to finish a payment (d-start)
    expect(withChoice(["payment_unpaid"], s("done", "done"))).toEqual(["not_chosen"]);
    // an approved mid-visit addition waits for its own bill or release even while the initial bill is already paid
    expect(withChoice(["payment_unpaid"], s("done", "done"), true)).toEqual(["payment_unpaid"]);
    expect(withChoice(["payment_unpaid"], s("not_needed", "not_started"))).toEqual(["payment_unpaid"]);
    expect(withChoice(["payment_unpaid"], s("in_progress", "in_progress"))).toEqual(["payment_unpaid"]);
  });
  it("a line names the batches it was issued from, not the ones that gave nothing", () => {
    expect(batchText([{ batch_no: "A1", expiry: "2027-01-31", issued: 2 }, { batch_no: "A2", expiry: "2027-02-28", issued: 0 }])).toBe("batch A1, kedaluwarsa 31 Jan 2027");
    expect(batchText([])).toBe("");
  });
  it("an open vial line in the room shows the full branch expiry date as well as the clock", () => {
    const line = openVialLine({ item_name: "Toksin A", batch_no: "TX-1", remaining: 25, unit: "U", use_by: "2026-12-24T16:30:00Z", lapsed: false }, "Asia/Makassar");
    expect(line).toContain("pakai sebelum 25 Des 2026, 00.30 WITA");
  });
});

describe("the head of the room (CW-4)", () => {
  it("shows the clock of every treatment that runs, and none of a finished one", async () => {
    const { RunningNow } = await import("../../src/app/(app)/ruang/running");
    const run = (id: string, state: string, stage: string) => ({ plan_item_id: id, name: `Tindakan ${id}`, execution: { state, stage, room_id: "r1", stage_started_at: "2026-12-25T01:00:00Z", paused_at: null } });
    const view = { now: "2026-12-25T01:05:00Z", rooms: [{ id: "r1", name: "Ruang 1" }], items: [run("satu", "running", "preparation"), run("dua", "paused", "preparation"), run("tiga", "finished", "preparation"), { plan_item_id: "empat", name: "Tindakan empat", execution: null }] };
    const out = renderToStaticMarkup(createElement(RunningNow, { view: view as never }));
    expect((out.match(/role="timer"/g) ?? []).length).toBe(2);
    for (const w of ["Ruang 1 · Tindakan satu", "Ruang 1 · Tindakan dua"]) expect(out).toContain(w);
    expect(out).not.toMatch(/tiga|empat/);
  });
});

describe("the record", () => {
  it("names who gave the care, the supervisor, the room, the amount with batch and expiry, and the branch's own clock", () => {
    const out = text(renderToStaticMarkup(createElement(RecordView, { r: rec({}) })));
    expect(out).toContain("Pelaksana Ns. Ani");
    expect(out).toContain("Dokter supervisi dr. Budi");
    expect(out).toContain("Ruang Ruang 2");
    expect(out).toContain("Asam glikolat, 1,5 ml · batch B-77 · kedaluwarsa 31 Mar 2027");
    expect(out).toContain("23 Des 2026, 10.00 sampai 11.00 WITA");
    expect(text(renderToStaticMarkup(createElement(RecordView, { r: rec({ finished_at: "2026-12-23T16:30:00Z" }) })))).toContain("23 Des 2026, 10.00 WITA sampai 24 Des 2026, 00.30 WITA"); // past midnight
    expect(out).not.toContain("Asisten"); // nobody assisted: no empty row
    expect(out).toContain("Belum ditandatangani Belum ada catatan.");
    expect(text(renderToStaticMarkup(createElement(RecordView, { r: rec({ asked: false }) })))).not.toContain("Belum ditandatangani"); // from before notes were asked
  });
  it("an estimated bulk material stands in the record as an estimate, without an invented batch", () => {
    const out = text(renderToStaticMarkup(createElement(RecordView, { r: rec({ materials: [{ name: "Kapas", unit: "lembar", amount: 3, batch_no: null, expiry: null, estimated: true }] }) })));
    expect(out).toContain("Kapas, 3 lembar (perkiraan)");
    expect(out).not.toMatch(/Tidak ada bahan yang dicatat|batch|null/);
  });
  it("an unsigned note says so; a signed one says who and when, and a correction keeps the first text readable", () => {
    expect(text(renderToStaticMarkup(createElement(RecordView, { r: rec({ notes: [note({})] }) })))).toContain("Ditulis Ns. Ani, belum ditandatangani");
    const signed = [note({ signed_by: "Ns. Ani", signed_as: "nurse", signed_at: "2026-12-23T03:05:00Z" }),
      note({ version: 2, kind: "correction", body: "Pipi kiri", reason: "Sisi salah", signed_by: "Ns. Ani", signed_as: "nurse", signed_at: "2026-12-23T04:00:00Z" })];
    const html = renderToStaticMarkup(createElement(RecordView, { r: rec({ notes: signed }) }));
    const out = text(html);
    expect(out).toMatch(/Pipi kanan Catatan tindakan, ditandatangani Ns\. Ani \(perawat\).*Pipi kiri Koreksi, ditandatangani Ns\. Ani \(perawat\).*Alasan: Sisi salah/);
    expect(out).not.toContain("Belum ditandatangani");
    expect(html).not.toMatch(/—/);
    expect(currentNote(signed)?.body).toBe("Pipi kiri");
    expect(currentNote([...signed, note({ version: 3, kind: "addendum", body: "Tambahan" })])?.body).toBe("Pipi kiri"); // an addendum adds, it does not replace
  });
});

describe("before the start", () => {
  const notes = (over: object) => ({
    items: [{ plan_item_id: "i1", uses_device: true, device_types: ["laser"], ...over }],
    devices: [{ id: "d1", label: "Laser Satu", type: "laser", due: [{ kind: "calibration", on: "2026-11-30" }] }, { id: "d2", label: "RF Dua", type: "rf", due: [{ kind: "maintenance", on: "2026-12-01" }] }, { id: "d3", label: "Laser Baik", type: "laser", due: [] }, { id: "d4", label: "Facial Tiga", type: "facial_machine", due: [{ kind: "calibration", on: "2026-12-01" }] }],
  }) as never;
  const show = async (over: object, item = "i1") => {
    const { DeviceDue } = await import("../../src/app/(app)/ruang/room-notes");
    return text(renderToStaticMarkup(createElement(DeviceDue, { notes: notes(over), item })));
  };
  it("names the device past its check with the date, only of a kind the service uses, and does not block", async () => {
    const out = await show({});
    expect(out).toContain("Laser Satu: Kalibrasi seharusnya 30 Nov 2026.");
    expect(out).toContain("Tindakan tetap bisa dimulai");
    expect(out).not.toMatch(/RF Dua|Laser Baik/);
    expect(await show({ device_types: [] })).toMatch(/Laser Satu.*RF Dua/); // neither a kind nor a sort: every device past its check
    expect(await show({ device_types: [], category: "laser_non_ablative" })).toMatch(/Laser Satu.*RF Dua/); // only a sort: the kinds that fit it
    expect(await show({ device_types: [], category: "laser_non_ablative" })).not.toContain("Facial Tiga");
    expect(await show({ uses_device: false })).toBe(""); // no device, no warning
    expect(await show({}, "other")).toBe("");
  });
  it("names a device reported as unusable, with the way to its card, and still does not block (0406)", async () => {
    const { DeviceDue } = await import("../../src/app/(app)/ruang/room-notes");
    const n = notes({}) as { devices: { id: string; down?: boolean }[] };
    n.devices = n.devices.map((d) => ({ ...d, down: d.id === "d3" || d.id === "d2" }));
    const html = renderToStaticMarkup(createElement(DeviceDue, { notes: n as never, item: "i1" }));
    expect(text(html)).toMatch(/Laser Baik dilaporkan tidak bisa dipakai.*Laser Satu: Kalibrasi seharusnya/);
    expect(text(html)).not.toContain("RF Dua"); // a kind this service does not use
    expect(html).toContain("/logbook/alat/d3");
    expect(text(html)).toContain("Tindakan tetap bisa dimulai");
    // every fitting device is down: no other device is offered
    const all = { ...n, devices: n.devices.map((d) => ({ ...d, down: true })) };
    const out = text(renderToStaticMarkup(createElement(DeviceDue, { notes: all as never, item: "i1" })));
    expect(out).toContain("Cabang ini tidak punya alat lain yang cocok");
    expect(out).not.toMatch(/Pakai alat lain|dengan alat lain/);
  });
});

describe("Selesai Tindakan with its note", () => {
  const send = async (over: Record<string, string>, proof: object | null = null) => {
    io.calls = []; io.proof = proof;
    const { finishAction } = await import("../../src/app/(app)/ruang/actions");
    const f = new FormData();
    for (const [k, v] of Object.entries({ key: crypto.randomUUID(), execution: crypto.randomUUID(), outcome: "completed", ...over })) f.set(k, v);
    return { s: await finishAction({ n: 0 }, f), calls: io.calls };
  };
  it("no note: finished, and the answer says that the note still waits", async () => {
    const { s, calls } = await send({});
    expect(calls).toEqual(["finish"]);
    expect(s.ok).toContain("Catatan masih menunggu tanda tangan pelaksana.");
  });
  it("a note without a code is kept, never signed by itself; with a right code it is signed", async () => {
    expect((await send({ note: "Pipi kanan" })).calls).toEqual(["finish", "keep:Pipi kanan"]);
    const r = await send({ note: "Pipi kanan", totp_code: "123456" }, { verified: true });
    expect(r.calls).toEqual(["proof:123456:false", "finish", "sign:Pipi kanan"]);
    expect(r.s.ok).toContain("Catatan ditandatangani.");
  });
  it("a posted outcome that is only a name of every object is refused in words (outside review 038)", async () => {
    const { s, calls } = await send({ outcome: "toString", reason: "Uji isian" });
    expect(s.error).toBe("Pilih hasil tindakan.");
    expect(calls).toEqual([]);
  });
  it("a material from two batches is sent per batch; an empty batch field finishes nothing", async () => {
    const [r, i, a, b] = [1, 2, 3, 4].map((x) => `00000000-0000-4000-8000-00000000000${x}`);
    expect((await send({ [`m:${r}:${i}:${a}`]: "1,5", [`m:${r}:${i}:${b}`]: "0" })).calls).toEqual(["finish"]);
    expect(io.materials).toEqual({ [r]: [{ itemId: i, quantity: "1.5", batchId: a }, { itemId: i, quantity: "0", batchId: b }] });
    const empty = await send({ [`m:${r}:${i}:${a}`]: "1,5", [`m:${r}:${i}:${b}`]: "" });
    expect([empty.calls, empty.s.error]).toEqual([[], "Isi jumlah terpakai untuk setiap batch. Tulis 0 untuk batch yang tidak dipakai."]);
    expect([(await send({ [`m:${r}:${i}`]: "" })).calls, io.materials]).toEqual([["finish"], undefined]); // one batch: empty is as issued
  });
  it("a wrong code, or a code without a note, finishes nothing", async () => {
    const wrong = await send({ note: "Pipi kanan", totp_code: "000000" });
    expect(wrong.calls).toEqual(["proof:000000:false"]);
    expect(wrong.s.error).toContain("Kode autentikator salah");
    const bare = await send({ totp_code: "123456" }, { verified: true });
    expect([bare.calls, bare.s.error]).toEqual([[], "Tulis catatan tindakan yang akan ditandatangani, atau kosongkan kodenya."]);
  });
});

describe("the note under a finished treatment", () => {
  const forms = async (may: "sign" | "write" | "correct" | null, notes: TreatmentNote[] = []) => {
    const { NoteForm } = await import("../../src/app/(app)/ruang/record-forms");
    return text(renderToStaticMarkup(createElement(NoteForm, { ctx: {} as never, r: { execution_id: "e1", name: "Peeling", may, notes, outcome: "completed", materials: [] } })));
  };
  it("who gave the care may sign or keep the note without a code; the others only write; nobody else sees a button", async () => {
    expect(await forms("sign")).toBe("Tulis dan Tanda Tangani Tulis Tanpa Tanda Tangan");
    expect(await forms("sign", [note({})])).toBe("Tanda Tangani Catatan Ubah Catatan");
    expect(await forms("write")).toBe("Tulis Catatan");
    expect(await forms("write", [note({})])).toBe("Ubah Catatan");
    expect(await forms("correct", [note({ signed_at: "2026-12-23T03:05:00Z", signed_by: "Ns. Ani", signed_as: "nurse" })])).toBe("Koreksi Catatan");
    expect(await forms(null)).toBe("");
  });
});
