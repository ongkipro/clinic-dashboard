// CF-3: the fields of a treatment note, the injection without a product, Pantauan and what follows a heavy reaction. The list of the form equals the list
// of the database; a signature covers the fields and the rows; notes signed before stay as they were.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SERVICE_CATEGORIES } from "../../src/modules/catalog/schema";
import { NEEDS_PRODUCT, noteDetails, noteFields } from "../../src/modules/treatment/note-fields";
import { followReaction, keepNote, lastSessions, recordObservation, signNote, visitRecord } from "../../src/modules/treatment/record";
import { key, roomWorld, STEP, why, type P, type World } from "./room-world";

let w: World;
beforeAll(async () => { w = await roomWorld(); }, 300_000);
afterAll(async () => { await w?.close(); });
const NOTE = "Dahi dan glabela, tanpa kendala";
const done = async (version: string, who: P, outcome: "completed" | "medical_stop" = "completed", pid?: string) => {
  const s = await w.ready([version], { pid });
  const e = await w.start(who, s.visit, s.items[0]);
  await w.finish(who, e, outcome);
  return { ...s, e };
};
const sign = (who: P, e: string, details?: Record<string, string>, change?: Parameters<typeof signNote>[5], body = NOTE, seen?: string) => w.as(who, (db) => signNote(db, key(), e, body, STEP, change, seen, undefined, details));
const record = async (who: P, visit: string, e: string) => (await w.as(who, (db) => visitRecord(db, visit))).items.find((x) => x.execution_id === e)!;

describe("the list", () => {
  it("is the same in the form and in the database, for every kind", async () => {
    for (const c of SERVICE_CATEGORIES) {
      const rows = (await w.h.admin.query(`select key, label, kind, options, unit, decimals from note_field_list($1) order by n`, [c])).rows;
      expect(rows.map((r) => ({ key: r.key, label: r.label, kind: r.kind, ...(r.options ? { options: r.options } : {}), ...(r.kind === "number" ? { unit: r.unit, decimals: r.decimals } : {}) })), c).toEqual(noteFields(c));
      expect((await w.h.admin.query(`select note_needs_product($1) as r`, [c])).rows[0].r, c).toBe(NEEDS_PRODUCT.includes(c));
    }
  });
  it("the form names the wrong field and asks for the product of a missing stock", () => {
    const read = (c: string, d: object) => noteDetails(c, JSON.stringify(d));
    expect(read("toxin", { dilution: "2,5", reaction: "none" })).toEqual({ details: { dilution: "2.5", reaction: "none" } });
    expect(read("toxin", { dilution: "0" })).toEqual({ error: "Pengenceran per vial ditulis dengan angka di atas nol." });
    expect(read("threads", { threads_left: "2,5" })).toHaveProperty("error");
    expect(read("toxin", { no_product: "stock_missing" })).toEqual({ error: "Tulis nama produk dan nomor batch dari kemasannya." });
    expect(read("toxin", { no_product: "not_used", product_text: "sisa" })).toEqual({ details: { no_product: "not_used" } });
    expect(read("facial", { dilution: "2" })).toEqual({ details: {} }); // a field of another kind is not sent
    expect(noteDetails("facial", "[")).toHaveProperty("error");
  });
});

describe("the note", () => {
  it("an injection without a product is kept but not signed, until a listed reason stands there", async () => {
    const s = await done(w.toxin, w.DOC);
    await w.as(w.DOC, (db) => keepNote(db, key(), s.e, NOTE, undefined, { dilution: "2.5" }));
    const kept = await record(w.DOC, s.visit, s.e);
    expect(kept.notes[0]).toMatchObject({ details: { dilution: "2.5", category: "toxin" }, details_text: "Pengenceran per vial: 2,5 ml.", signed_at: null });
    const seen = kept.notes[0].written_at;
    expect(await why(sign(w.DOC, s.e, { dilution: "2.5" }, undefined, NOTE, seen))).toBe("ERR_VERSION_CONFLICT:product_missing");
    expect(await why(sign(w.DOC, s.e, undefined, undefined, NOTE, seen))).toBe("ERR_VERSION_CONFLICT:product_missing"); // an older screen, without fields
    expect(await why(sign(w.DOC, s.e, { no_product: "stock_missing" }, undefined, NOTE, seen))).toBe("ERR_INVALID_INPUT:product_text");
    expect(await why(sign(w.DOC, s.e, { no_product: "lupa" }, undefined, NOTE, seen))).toBe("ERR_INVALID_INPUT:details");
    expect(await why(sign(w.DOC, s.e, { mask: "Masker" }, undefined, NOTE, seen))).toBe("ERR_INVALID_INPUT:details");
    await sign(w.DOC, s.e, { no_product: "stock_missing", product_text: "Toksin A, batch 0101", reaction: "none" }, undefined, NOTE, seen);
    const row = (await w.h.admin.query(`select content, content_hash = record_hash(content) as whole from treatment_notes where execution_id = $1`, [s.e])).rows[0];
    expect(row.whole).toBe(true);
    expect(row.content).toMatchObject({ category: "toxin", details: { reaction: "none", product_text: "Toksin A, batch 0101" } });
    expect(row.content.details_text).toContain("Produk dan batch: Toksin A, batch 0101.");
  });

  it("a medical stop is signed without a product", async () => {
    const s = await done(w.toxin, w.DOC, "medical_stop");
    expect(await why(sign(w.DOC, s.e))).toBe("ok");
  });

  it("a correction of a field alone is a new version, the first one stays; the same again is no change; an addendum has no fields", async () => {
    const s = await done(w.laser, w.NUR);
    await sign(w.NUR, s.e, { endpoint: "erythema", reaction: "mild" });
    const change = { kind: "correction" as const, version: 1, reason: "Reaksi salah dipilih" };
    expect(await why(sign(w.NUR, s.e, { endpoint: "erythema", reaction: "mild" }, change))).toBe("ERR_INVALID_INPUT:no_change");
    await sign(w.NUR, s.e, { endpoint: "erythema", reaction: "blister", care: "Kompres dingin" }, change);
    await sign(w.NUR, s.e, { reaction: "none" }, { kind: "addendum", version: 2, reason: "Kabar pasien" }, "Pasien menelepon"); // the fields are left out by the module
    expect(await why(w.as(w.NUR, (db) => db.query(`select treatment_note_write($1, $2::jsonb)`, [s.e, JSON.stringify({ body: "Tambahan", sign: true, kind: "addendum", version: "3", reason: "Coba", details: {} })])))).toMatch(/22023|ERR_INVALID_INPUT/);
    const notes = (await record(w.NUR, s.visit, s.e)).notes;
    expect(notes.map((n) => [n.version, n.details_text ?? null])).toEqual([[1, "Tanda di kulit saat selesai: kemerahan. Reaksi kulit: kemerahan ringan."], [2, "Tanda di kulit saat selesai: kemerahan. Reaksi kulit: lepuh. Yang dilakukan: Kompres dingin."], [3, null]]);
    // and the next session reads it (CF-1)
    await w.closeVisit(s.visit);
    const now = await w.ready([w.laser], { pid: s.pid });
    expect(JSON.stringify((await w.as(w.TH, (db) => lastSessions(db, now.visit))).recent)).toContain("Reaksi kulit: lepuh");
  });
});

describe("Pantauan", () => {
  it("start, rows and end once each; a correction keeps the time; closed by the signature", async () => {
    const s = await w.ready([w.laser]);
    const e = await w.start(w.NUR, s.visit, s.items[0]);
    const add = (o: Parameters<typeof recordObservation>[3], p = w.NUR) => w.as(p, (db) => recordObservation(db, key(), e, o));
    expect(await why(add({ kind: "end" }))).toBe("ERR_VERSION_CONFLICT:infusion_not_started");
    await add({ kind: "start", drip: 40 });
    expect(await why(add({ kind: "start" }))).toBe("ERR_VERSION_CONFLICT:infusion_started");
    for (const o of [{}, { systolic: 120 }, { systolic: 80, diastolic: 120 }, { pulse: 999 }, { complaint: "x" }]) expect(await why(add({ kind: "reading", ...o })), JSON.stringify(o)).toMatch(/^ERR_INVALID_INPUT/);
    const k = key(), o = { kind: "reading" as const, systolic: 120, diastolic: 80, pulse: 72 };
    const one = await w.as(w.NUR, (db) => recordObservation(db, k, e, o));
    expect(await w.as(w.NUR, (db) => recordObservation(db, k, e, o))).toMatchObject({ observationId: one.observationId, replayed: true });
    await add({ ...o, systolic: 110, corrects: one.observationId }, w.TH);
    expect(await why(add({ ...o, corrects: one.observationId }))).toBe("ERR_VERSION_CONFLICT:observation_corrected");
    await w.finish(w.NUR, e);
    await add({ kind: "end", complaint: "Tidak ada keluhan" });
    const rows = (await record(w.NUR, s.visit, e)).observations!;
    expect(rows.map((r) => [r.kind, r.systolic, r.corrected])).toEqual([["start", undefined, undefined], ["reading", 110, true], ["end", undefined, undefined]]);
    for (const p of [w.BC, w.FO, w.MGR]) expect(await why(add({ kind: "reading", pulse: 70 }, p)), p.role).toMatch(/^ERR_FORBIDDEN/);
    for (const p of [w.NUR2, w.BNUR]) expect(await why(add({ kind: "reading", pulse: 70 }, p)), p.role).toMatch(/^ERR_NOT_FOUND/);
    await sign(w.NUR, e, { reaction: "none" });
    expect(await why(add({ kind: "reading", pulse: 70 }))).toBe("ERR_VERSION_CONFLICT:observation_signed");
    expect((await w.h.admin.query(`select jsonb_array_length(content -> 'observations') as n from treatment_notes where execution_id = $1`, [e])).rows[0].n).toBe(3);
    await expect(w.h.admin.query(`update treatment_observations set pulse = 60`)).rejects.toThrow();
    await expect(w.h.admin.query(`delete from treatment_observations`)).rejects.toThrow();
  });

  it("a heavy reaction: the supervising doctor is told, the patient is called tomorrow, once", async () => {
    const s = await done(w.laser, w.NUR);
    const go = (p: P, what: "doctor" | "call") => w.as(p, (db) => followReaction(db, key(), s.e, what));
    await go(w.NUR, "doctor");
    expect((await w.h.admin.query(`select recipient_staff_id, recipient_role from notifications where type = 'room_needs_doctor' and subject_id = $1`, [s.visit])).rows).toEqual([{ recipient_staff_id: w.DOC.staffId, recipient_role: null }]);
    expect(await why(go(w.DOC, "doctor"))).toMatch(/^ERR_FORBIDDEN/);
    await go(w.NUR, "call"); await go(w.TH, "call");
    const calls = (await w.h.admin.query(`select watched, due_on = (now() at time zone 'Asia/Jakarta')::date + 1 as tomorrow from followup_calls where visit_id = $1`, [s.visit])).rows;
    expect(calls.filter((c) => c.tomorrow)).toEqual([{ watched: true, tomorrow: true }]);
    for (const p of [w.BC, w.PH]) expect(await why(go(p, "call")), p.role).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(go(w.BNUR, "call"))).toMatch(/^ERR_NOT_FOUND/);
  });
});
