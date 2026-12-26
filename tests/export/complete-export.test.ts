// The full export (PR-52, 0452) holds every kind of record with the right count and nothing of another clinic; a large one is built, stored and
// downloaded file by file; one that fails is seen by the person, the log, the worker cycle and the vendor. Synthetic data only (MIG-2).
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { KekRing } from "../../src/lib/keys/envelope";
import { setConfiguredObjectsForTests } from "../../src/lib/object-store";
import type { ObjectStore } from "../../src/lib/object-store/client";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { MAX_FILE_BYTES, manifestOf, ROW_FAMILIES, ROW_FAMILY_NAMES, type RowFamily, unzipStore, zipPieces, zipSize } from "../../src/modules/export/export";
import { exportObjectKey } from "../../src/modules/export/store";
import { releaseTenantExport, requestTenantExport, tenantExportFiles, type TenantSnapshot } from "../../src/modules/export/tenant.export";
import { runExportWorkerOnce } from "../../src/workers/export";
import { parseWorkerConfig, runWorkerCycle } from "../../src/workers/runner";
import { type P, png, type T, world, type World } from "../clinical/media-world";
import { stepUpForTests } from "../support/step-up";

const ring: KekRing = { current: 1, keys: new Map([[1, randomBytes(32)]]) };
const objects = new Map<string, Buffer>();
const os: ObjectStore = {
  async put(k, b) { objects.set(k, Buffer.from(b)); },
  async get(k) { return objects.get(k) ?? null; },
  async head(k) { const b = objects.get(k); return b ? { size: b.length } : null; },
  async delete(k) { objects.delete(k); },
  async list() { return { objects: [], next: null }; },
};
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const text = (zip: Map<string, Uint8Array>, path: string) => Buffer.from(zip.get(path)!).toString("utf8").replace(/^\uFEFF/, "");
const together = async (pieces: AsyncIterable<Uint8Array>) => { const all: Uint8Array[] = []; for await (const p of pieces) all.push(p); return new Uint8Array(Buffer.concat(all)); };

let w: World;
let A: T; let B: T; let C: T;
let ownA: P; let ownB: P; let ownC: P;
let signature: Buffer;

/** One row, straight into the table: what the export reads is under test, not the commands that write it. */
async function put(table: string, row: Record<string, unknown>): Promise<string> {
  const keys = Object.keys(row);
  await w.h.admin.query(`set session_replication_role = replica`);
  try {
    return (await w.h.admin.query(`insert into ${table} (${keys.join(", ")}) values (${keys.map((_, i) => `$${i + 1}`).join(", ")}) returning id`, Object.values(row))).rows[0].id;
  } finally {
    await w.h.admin.query(`set session_replication_role = origin`);
  }
}

/** Two of everything that has a history (consent and refusal, two appointments), marked with `mark`. */
async function fill(t: T, own: P, mark: string): Promise<Record<RowFamily, number>> {
  const tenant_id = t.tenantId, branch_id = t.b1, by = own.staffId;
  const patient_id = await w.patient(t, `Pasien ${mark}`, false);
  const visit_id = await w.visit(t, patient_id);
  const now = new Date();
  const later = new Date(now.getTime() + 3_600_000);
  const item_id = await put("catalog_items", { tenant_id, kind: "product", code: `OB-${mark}`, created_by: by });
  const version = await put("catalog_versions", { tenant_id, item_id, version: 1, state: "active", name: `Obat ${mark}`, tax_category: "taxable_goods", tax_basis: "Uji", normal_price: 10_000, reason: "Uji", created_by: by, created_as: "owner" });
  for (const n of [1, 2]) await put("appointments", { tenant_id, branch_id, patient_id, catalog_version_id: version, performer_staff_id: by, starts_at: now, ends_at: later, state: "booked", channel: "phone", note: `Janji ${n} ${mark}`, created_by: by, created_as: "owner" });
  const consent_text_id = await put("consent_texts", { tenant_id, purpose: "clinical_photo", version: 7, body: `Teks ${mark}`, effective_from: later, created_by: by, created_as: "owner" });
  await put("consents", { tenant_id, patient_id, purpose: "clinical_photo", consent_text_id, granted_by: by, granted_as: "manager", grant_channel: "paper" });
  const consent = { tenant_id, branch_id, patient_id, visit_id, examination_id: randomUUID(), plan_id: randomUUID(), signer: "patient", captured_by: by, captured_as: "doctor", consent_text: `Isi ${mark}`, content_hash: sha(`Isi ${mark}`),
    signature_png: signature, signature_sha256: sha(signature), signature_size: signature.length };
  await put("procedure_consents", { ...consent, version: 1 });
  await put("procedure_consents", { ...consent, version: 2, state: "refused", refuse_reason: `Menolak ${mark}` });
  const fact_id = await put("intake_facts", { tenant_id, branch_id, patient_id, visit_id, kind: "allergy", value: `Alergi ${mark}`, provenance: "staff_reported", author_id: by, author_role: "nurse" });
  await put("intake_verifications", { tenant_id, branch_id, fact_id, decision: "corrected", corrected_value: `Benar ${mark}`, provenance: "clinician_verified", version: 1, verified_by: by });
  const execution_id = await put("treatment_executions", { tenant_id, branch_id, visit_id, plan_item_id: randomUUID(), performer_staff_id: by, identity_confirmed: true, started_by: by, started_as: "doctor", start_command_key: `start-${mark}-1` });
  const device_id = await put("branch_devices", { tenant_id, branch_id, device_type: "laser", label: `Laser ${mark}` });
  await put("treatment_device_lines", { tenant_id, branch_id, execution_id, device_id, area: "Pipi", settings: `12 J ${mark}`, recorded_by: by, recorded_as: "doctor" });
  const stock_item_id = await put("stock_items", { tenant_id, catalog_item_id: item_id, unit: "tablet", created_by: by, updated_by: by });
  const prescription_id = await put("prescriptions", { tenant_id, branch_id, visit_id, patient_id, prescriber_staff_id: by, command_key: `resep-${mark}-1` });
  await put("prescription_items", { tenant_id, branch_id, visit_id, prescription_id, catalog_version_id: version, stock_item_id, signa: `3 x 1 ${mark}`, quantity: 10 });
  const complaint_id = await put("complaint_tasks", { tenant_id, branch_id, patient_id, visit_id, kind: "layanan", source: "staff_flag", category: "waktu_tunggu", summary: `Keluhan ${mark}`, due_at: later, flagged_by: by, flagged_as: "manager" });
  await put("clinical_incidents", { tenant_id, branch_id, classification: "ktd", occurred_at: now, patient_id, visit_id, complaint_id, summary: `Insiden ${mark}`, immediate_response: "Dikompres", reported_by: by, reported_as: "doctor", command_key: `insiden-${mark}-1` });
  const batch_id = await put("stock_batches", { tenant_id, branch_id, item_id: stock_item_id, batch_no: `B-${mark}`, expiry: "2030-01-01", quantity: 5 });
  await put("stock_movements", { tenant_id, branch_id, item_id: stock_item_id, batch_id, kind: "receive", quantity: 5, balance_after: 5, source_kind: "opening", source_id: randomUUID(), created_by: by, created_as: "owner", depot_id: randomUUID(), depot_balance_after: 5 });
  const old = await put("import_batches", { tenant_id, source_system: "legacy_clinic_system", cutover_date: "2026-01-01", state: "applying", row_count: 2, staged_by: by, purge_after: later, approved_by: by, approved_at: now, approved_revision: 1, approved_manifest_sha256: "0".repeat(64) });
  await put("patient_old_records", { tenant_id, patient_id, batch_id: old, visit_count: 8, note: `Lama ${mark}` });
  await put("patient_old_treatments", { tenant_id, branch_id, patient_id, batch_id: old, treated_on: "2025-01-01", treatment: `Peeling ${mark}` });
  const attendance_id = await put("staff_attendance", { tenant_id, branch_id, staff_id: by, work_date: "2026-01-05" });
  await put("attendance_entries", { tenant_id, attendance_id, came_at: now, reason: `Lupa menekan ${mark}`, entered_by: by, entered_as: "manager" });
  const sheet_id = await put("pay_sheets", { tenant_id, period_key: "2026-01", created_by: by });
  await put("pay_items", { tenant_id, sheet_id, staff_id: by, branch_id, kind: "bonus", amount: 50_000, reason: `Bonus ${mark}`, entered_by: by });
  return { cabang: 2, staf: 1, katalog: 1, janji_temu: 2, persetujuan_data: 1, persetujuan_tindakan: 2, keterangan_pasien: 1, alat_tindakan: 1, resep: 1, keluhan: 1, insiden: 1, stok: 1, mutasi_stok: 1, riwayat_sistem_lama: 2, kehadiran: 1, bayaran: 1 };
}

const request = async (own: P) => (await w.as(own, (db) => requestTenantExport(db, `lengkap-${randomUUID()}`, stepUpForTests()))).id;
let countA: Record<RowFamily, number>;

beforeAll(async () => {
  signature = png(300, 100, 40);
  w = await world();
  // the guards of the stock tables fire for a replica too; in this file's own database they are off, no stock is moved here
  for (const t of ["stock_batches", "stock_movements"]) await w.h.admin.query(`alter table ${t} disable trigger user`);
  [A, B, C] = [await w.tenant(), await w.tenant(), await w.tenant()]; // C: the big one, so that nobody asks for more than five exports in five minutes
  [ownA, ownB, ownC] = [await w.person(A, "owner"), await w.person(B, "owner"), await w.person(C, "owner")];
  countA = await fill(A, ownA, "SARI");
  await fill(B, ownB, "BUDI");
  setKekRingForTests(ring);
}, 300_000);
afterEach(() => { setConfiguredObjectsForTests(undefined); vi.restoreAllMocks(); });
afterAll(async () => {
  setKekRingForTests(undefined);
  await w?.close();
});

describe("a complete export", () => {
  it.each(["database", "object store"])("%s: every kind with its count, the drawn signature, nothing of the other clinic", async (where) => {
    setConfiguredObjectsForTests(where === "database" ? null : { os, ring });
    const id = await request(ownA);
    expect(await runExportWorkerOnce(w.app)).toMatchObject({ kind: "ready", exportId: id });
    const zip = unzipStore((await releaseTenantExport(w.app, await w.context(ownA), id, stepUpForTests())).zip);
    const rows = Object.fromEntries(ROW_FAMILY_NAMES.map((f) => [f, text(zip, `csv/${f}.csv`).split("\r\n").filter(Boolean).length - 1]));
    expect(rows).toEqual(countA);
    // read right by a spreadsheet, and every row as wide as its header
    for (const [path, b] of zip) if (path.endsWith(".csv")) expect(Buffer.from(b).subarray(0, 3).toString("hex"), path).toBe("efbbbf");
    expect(text(zip, "csv/cabang.csv").split("\r\n").filter(Boolean).map((l) => l.split(",").length)).toEqual([7, 7, 7]);
    for (const f of ROW_FAMILY_NAMES) expect(text(zip, `csv/${f}.csv`).split("\r\n")[0]).toBe(ROW_FAMILIES[f].join(","));
    for (const [f, words] of Object.entries({ persetujuan_tindakan: ["refused", "Menolak SARI", "Isi SARI"], keterangan_pasien: ["Alergi SARI", "Benar SARI"], alat_tindakan: ["Laser SARI", "12 J SARI"], resep: ["Obat SARI", "3 x 1 SARI"],
      keluhan: ["Keluhan SARI"], insiden: ["Insiden SARI", "Dikompres"], stok: ["Obat SARI", "B-SARI"], janji_temu: ["Janji 1 SARI", "Janji 2 SARI"], persetujuan_data: ["Teks SARI"], riwayat_sistem_lama: ["Lama SARI", "Peeling SARI"], kehadiran: ["Lupa menekan SARI"], bayaran: ["Bonus SARI"] }))
      for (const x of words) expect(text(zip, `csv/${f}.csv`), f).toContain(x);
    const drawn = [...zip].filter(([p]) => /tanda-tangan-/.test(p));
    expect(drawn.map(([, b]) => Buffer.from(b).equals(signature))).toEqual([true, true]);
    for (const [path, b] of zip) expect(Buffer.from(b).toString("latin1"), path).not.toContain("BUDI");
  });

  it("export_rows and export_signature answer only the running export of the own clinic", async () => {
    const id = await request(ownA);
    const c = await w.app.connect();
    try {
      const bound = async (tenant: string, staff: string, sql: string, args: unknown[]) => {
        await c.query("begin");
        await c.query(`select set_config('app.tenant_id', $1, true), set_config('app.staff_id', $2, true), set_config('app.allowed_branch_ids', '*', true)`, [tenant, staff]);
        try { return (await c.query(sql, args)).rows; } finally { await c.query("rollback"); }
      };
      const read = `select r from public.export_rows($1, 1, 'keluhan') r`;
      await expect(bound(A.tenantId, "", read, [id])).rejects.toThrow("lease_lost"); // queued, not running
      expect((await c.query(`select public.export_claim(60) as r`)).rows[0].r.id).toBe(id);
      expect(await bound(A.tenantId, "", read, [id])).toHaveLength(1);
      await expect(bound(B.tenantId, "", read, [id])).rejects.toThrow("lease_lost");
      await expect(bound(A.tenantId, ownA.staffId, read, [id])).rejects.toThrow("staffless");
      await expect(bound(A.tenantId, "", `select r from public.export_rows($1, 1, 'staff_salaries') r`, [id])).rejects.toThrow("export_kind");
      const of = async (t: T) => (await w.h.admin.query(`select id from procedure_consents where tenant_id = $1 limit 1`, [t.tenantId])).rows[0].id;
      const sig = `select public.export_signature($1, 1, $2) as b`;
      expect((await c.query(sig, [id, await of(A)])).rows[0].b).not.toBeNull();
      expect((await c.query(sig, [id, await of(B)])).rows[0].b).toBeNull();
      await expect(bound(A.tenantId, "", sig, [id, await of(A)])).rejects.toThrow("unbound");
      // The lease of a long build is renewed, never for a run that lost it.
      const lease = async () => (await w.h.admin.query(`select extract(epoch from lease_until - clock_timestamp())::int s from tenant_exports where id = $1`, [id])).rows[0].s as number;
      await c.query(`select public.export_keep($1, 1, 900)`, [id]);
      expect(await lease()).toBeGreaterThan(800);
      await expect(c.query(`select public.export_keep($1, 2, 900)`, [id])).rejects.toThrow("lease_lost");
      await c.query(`select public.export_fail($1, 1, 'test_done')`, [id]);
    } finally {
      c.release();
    }
  });

  it("a column that the archive does not know stops the export instead of getting lost", () => {
    const snap = { tenant: { id: A.tenantId, legal_name: "PT" }, tenant_keys: [], patients: [], visits: [], record_versions: [], media: [], invoices: [], invoice_lines: [], payments: [], packages: [], balance_entries: [],
      receivables: [], journal_entries: [], journal_lines: [], leads: [], conversations: [], messages: [], rows: { staf: [{ id: "1", name: "A", roles: "bc", created_at: "x", email: "y" }] } } as unknown as TenantSnapshot;
    expect(() => [...tenantExportFiles(snap)]).toThrow("export_columns");
    // A list longer than one file goes on in the next one, header first, no row lost.
    const long = "x".repeat(1024 * 1024);
    const many = { ...snap, rows: { cabang: Array.from({ length: 45 }, (_, i) => ({ id: String(i), code: "", name: long, timezone: "", address: "", whatsapp_number: "", licence_number: "" })) } };
    const parts = [...tenantExportFiles(many)].filter((f) => f.path.startsWith("csv/cabang"));
    expect(parts.map((f) => f.path)).toEqual(["csv/cabang.csv", "csv/cabang-2.csv", "csv/cabang-3.csv"]);
    const bodies = parts.map((f) => Buffer.from((f as { bytes: Uint8Array }).bytes));
    for (const b of bodies) { expect(b.length).toBeLessThanOrEqual(MAX_FILE_BYTES); expect(b.subarray(3, 12).toString()).toBe("id,code,n"); }
    expect(bodies.reduce((n, b) => n + b.toString("utf8").split("\r\n").filter(Boolean).length - 1, 0)).toBe(45);
  });
});

describe("a large export", () => {
  it("is sent file by file; a file that was changed breaks the download off and is written in the log", async () => {
    setConfiguredObjectsForTests({ os, ring });
    const id = await request(ownA);
    expect(await runExportWorkerOnce(w.app)).toMatchObject({ kind: "ready" });
    const ctx = await w.context(ownA);
    const whole = await releaseTenantExport(w.app, ctx, id, stepUpForTests());
    const large = await releaseTenantExport(w.app, ctx, id, stepUpForTests(), undefined, 1000); // everything above 1000 bytes counts as large
    expect(large.zip).toHaveLength(0);
    const sent = await together(large.pieces!);
    expect(sent.byteLength).toBe(large.sizeBytes);
    expect(Buffer.from(sent).equals(Buffer.from(whole.zip))).toBe(true);
    // Another clinic, and a proof that was not given, get nothing.
    await expect(releaseTenantExport(w.app, await w.context(ownB), id, stepUpForTests(), undefined, 1000)).rejects.toThrow("ERR_NOT_FOUND");

    const k = exportObjectKey({ tenantId: A.tenantId, exportId: id, generation: 1, path: "csv/stok.csv" });
    objects.set(k, objects.get(exportObjectKey({ tenantId: A.tenantId, exportId: id, generation: 1, path: "csv/resep.csv" }))!);
    const broken = await releaseTenantExport(w.app, ctx, id, stepUpForTests(), undefined, 1000);
    await expect(together(broken.pieces!)).rejects.toThrow("export_bytes_tampered");
    expect((await w.audits(id)).at(-1)).toMatchObject({ outcome: "denied", reason_code: "export_bytes_tampered" });
    // A row that no longer fits the manifest is refused before anything is sent or counted.
    await w.h.admin.query(`alter table tenant_export_files disable trigger user`);
    await w.h.admin.query(`update tenant_export_files set sha256 = repeat('0', 64) where export_id = $1 and path = 'csv/lead.csv'`, [id]);
    await w.h.admin.query(`alter table tenant_export_files enable always trigger tenant_export_files_guard`);
    const before = (await w.audits(id)).filter((a) => a.reason_code === "export_released").length;
    await expect(releaseTenantExport(w.app, ctx, id, stepUpForTests(), undefined, 1000)).rejects.toThrow("manifest_integrity");
    expect((await w.audits(id)).filter((a) => a.reason_code === "export_released")).toHaveLength(before);
  });

  it("256 MB is the limit of the database only", async () => {
    const add = async (id: string, inStore: boolean) => {
      await w.h.admin.query(`insert into tenant_export_files (tenant_id, export_id, generation, path, kind, sha256, size, bytes, in_object_store)
        select $1, $2, 1, 'media/f' || n || '.bin', 'media', repeat('a', 64), 20971520, null, $3 from generate_series(1, 14) n`, [C.tenantId, id, inStore]);
    };
    const finish = async (inStore: boolean) => {
      const id = await request(ownC);
      const c = await w.app.connect();
      try {
        await c.query(`select public.export_claim(60)`);
        await add(id, inStore);
        const m = "{}";
        const r = await c.query(`select public.export_finish($1, 1, clock_timestamp(), $2, $3)`, [id, m, sha(m)]).then(() => "ready", (e: Error) => e.message);
        if (r !== "ready") await c.query(`select public.export_fail($1, 1, 'test_done')`, [id]);
        return r;
      } finally {
        c.release();
      }
    };
    expect(await finish(false)).toContain("export_total_too_large");
    expect(await finish(true)).toBe("ready");
  });

  it("exactly 65,535 entries: the count that says \"see the ZIP64 record\" comes with that record", async () => {
    const entries = Array.from({ length: 65_534 }, (_, i) => ({ path: `media/f${i}.txt`, kind: "media" as const, sha256: sha(String(i)), size: String(i).length }));
    const m = manifestOf({ tenantId: A.tenantId, exportId: randomUUID(), generation: 1, completedAt: new Date(), entries });
    const zip = Buffer.from(await together(zipPieces(m, async (path) => Buffer.from(/\d+/.exec(path)![0]), new Date("2026-12-25T00:00:00Z"))));
    expect(zip.readUInt16LE(zip.length - 12)).toBe(0xffff);
    expect(zip.readUInt32LE(zip.length - 42)).toBe(0x07064b50); // the ZIP64 locator, right before the end record
    expect(zip.byteLength).toBe(zipSize(m));
  }, 60_000);

  it("more than 65,535 files: an archive that another program reads whole", async () => {
    const n = 66_000;
    const entries = Array.from({ length: n }, (_, i) => ({ path: `media/f${i}.txt`, kind: "media" as const, sha256: sha(String(i)), size: String(i).length }));
    const m = manifestOf({ tenantId: A.tenantId, exportId: randomUUID(), generation: 1, completedAt: new Date(), entries });
    const zip = await together(zipPieces(m, async (path) => Buffer.from(/\d+/.exec(path)![0]), new Date("2026-12-25T00:00:00Z")));
    expect(zip.byteLength).toBe(zipSize(m));
    const dir = mkdtempSync(join(homedir(), ".cache", "clinic-export-"));
    try {
      writeFileSync(join(dir, "a.zip"), zip);
      const read = `import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1])\nassert z.testzip() is None\nprint(len(z.namelist()), z.read('media/f65999.txt').decode())`;
      expect(execFileSync("python3", ["-I", "-c", read, join(dir, "a.zip")]).toString().trim()).toBe(`${n + 1} 65999`);
    } finally {
      rmSync(dir, { recursive: true });
    }
  }, 60_000);
});

describe("an export that fails", () => {
  const cfg = parseWorkerConfig({ WORKER_ID: "w-export", WORKER_ONCE: "1" });
  const quiet = () => ({ tick: 0, lastMaintenanceAt: Date.now(), lastDailyAt: Date.now() });

  it("is in the log with its ids, in the cycle and beside the clinic's name at the vendor, until one succeeds", async () => {
    const reasons = async (t: T) => (await w.h.admin.query(`select public.vendor_tenant_health_reasons($1, clock_timestamp()) r`, [t.tenantId])).rows[0].r as { code: string; tone: string; count: number }[];
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    setConfiguredObjectsForTests({ os: { ...os, async put() { throw Object.assign(new Error("PT Rahasia"), { code: "ECONNREFUSED" }); } }, ring });
    const id = await request(ownB);
    const one = await runWorkerCycle(w.app, cfg, quiet());
    expect(one).toMatchObject({ ok: false, exportsProcessed: 1, errors: [{ phase: "fast", job: "export.build", code: "export_build_failed" }] });
    expect(log.mock.calls).toEqual([["export: build failed", { export: id, tenant: B.tenantId, attempt: 1, code: "export_build_failed", sqlstate: "ECONNREFUSED" }]]);
    expect(await reasons(B)).toContainEqual(expect.objectContaining({ code: "export_failed", tone: "warning", count: 1 }));
    expect((await reasons(C)).map((r) => r.code)).not.toContain("export_failed");

    setConfiguredObjectsForTests({ os, ring });
    await request(ownB);
    expect(await runWorkerCycle(w.app, cfg, quiet())).toMatchObject({ ok: true, exportsProcessed: 1 });
    expect((await reasons(B)).map((r) => r.code)).not.toContain("export_failed");
  });

  it("a long one does not hold up the other jobs; a later cycle takes its result", async () => {
    let open = () => {};
    const gate = new Promise<void>((r) => { open = r; });
    setConfiguredObjectsForTests({ os: { ...os, async put(k, b) { await gate; objects.set(k, Buffer.from(b)); } }, ring });
    await request(ownB);
    const beside = { ...cfg, runOnce: false, exportWaitMs: 50 };
    expect(await runWorkerCycle(w.app, beside, quiet())).toMatchObject({ ok: true, exportsProcessed: 0 });
    expect(await runWorkerCycle(w.app, beside, quiet())).toMatchObject({ ok: true, exportsProcessed: 0 }); // still the same one, not a second
    open();
    expect(await runWorkerCycle(w.app, { ...beside, exportWaitMs: 20_000 }, quiet())).toMatchObject({ ok: true, exportsProcessed: 1 });
  });
});
