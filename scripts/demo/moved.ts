// The clinic moves four patients over from its old book, a week before today (PF-3): the files a clinic fills, through the real import (dry run, approval, apply).
// One has allergies, old treatments, a package with two treatments and an appointment with its DP; one vanished long ago, so the CS gets a task. Made-up people.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { applyApprovedImportBatch, approveImportBatch, checkOpeningAppointments, stageValidatedImportBatch } from "../../src/modules/import/db.ts";
import { readOpeningSheets } from "../../src/modules/import/opening-sheet.ts";
import { dryRunValidateImport } from "../../src/modules/import/parser.ts";
import { key, type timeline, wib, type World } from "./life.ts";

export const MOVED = ["Ratna Kusumaningtyas", "Yuniarti Wibisono", "Melati Prabandari", "Gita Larasmaya"] as const;
const csv = (...rows: (string | number)[][]) => rows.map((r) => r.map((x) => (/[,;]/.test(String(x)) ? `"${x}"` : x)).join(",")).join("\n");

export function planMoved(w: World, t: ReturnType<typeof timeline>) {
  t.plan(wib(w.day(-6), "08:10"), async () => {
    const [cut, home] = [w.day(-7), (await w.owner.query<{ code: string; tenant_id: string }>(`select code, tenant_id from branches where id = $1`, [w.b1])).rows[0]];
    const d = (n: number) => w.day(n);
    const files = (date: string, at: string): Record<string, string> => ({
      sheet_patients: csv(["kode_pasien", "nama", "tanggal_lahir", "jenis_kelamin", "nik", "no_hp", "kode_cabang", "kunjungan_terakhir", "jumlah_kunjungan", "alergi", "catatan"],
        ["L-0117", MOVED[0], "1988-03-14", "P", "", "081200009101", home.code, d(-41), 9, "Lidokain; Lateks", "Lebih suka jadwal sore"], ["L-0230", MOVED[1], "1979-08-02", "P", "", "081200009102", home.code, d(-205), 4, "", ""],
        ["L-0251", MOVED[2], "1995-11-23", "P", "", "081200009103", home.code, d(-12), 2, "tidak ada", ""], ["L-0263", MOVED[3], "1991-05-30", "P", "", "", home.code, "", "", "", ""]),
      sheet_treatments: csv(["kode_pasien", "kode_cabang", "tanggal", "tindakan", "pelaksana"],
        ["L-0117", home.code, d(-41), "Facial Brightening", "Bidan Sri"], ["L-0117", home.code, d(-72), "Laser Toning", "dr. Anwar"], ["L-0117", home.code, d(-103), "Laser Toning", "dr. Anwar"],
        ["L-0230", home.code, d(-205), "Peeling Wajah", "dr. Anwar"], ["L-0251", home.code, d(-12), "Facial Brightening", "Bidan Sri"]),
      sheet_packages: csv(["kode", "kode_pasien", "kode_cabang", "kode_layanan", "total_sesi", "sesi_terpakai", "nilai_paket", "sudah_dibayar", "sudah_terpakai"],
        ["P-51", "L-0117", home.code, "SVC-FAC-GLOW", 6, 2, "5.400.000", "5.400.000", "1.800.000"], ["P-51", "L-0117", home.code, "SVC-PEEL-BRIGHT", 3, 1, "", "", ""]),
      sheet_booking_dps: csv(["kode", "kode_pasien", "kode_cabang", "jumlah"], ["DP-88", "L-0117", home.code, "150.000"]),
      sheet_appointments: csv(["kode_pasien", "kode_cabang", "tanggal", "jam", "kode_layanan", "pelaksana", "kode_dp"], ["L-0117", home.code, date, at, "SVC-FAC-GLOW", "", "DP-88"]),
    });
    const [hmac, dek] = [randomBytes(32), randomBytes(32)]; // only this batch: the clinic of the demo imports no second file by these codes
    const own = w.staff.OWN;
    const read = (date: string, at: string) => {
      const r = readOpeningSheets((f) => files(date, at)[f] ?? "");
      if (!r.ok) throw new Error(`demo seed: the files of the move are wrong (${JSON.stringify(r.issues)})`);
      return { sourceSystem: "legacy_clinic_system", cutoverDate: cut, ...r.rows };
    };
    let input: ReturnType<typeof read> | null = null;
    for (const [n, at] of [[1, "14.00"], [1, "16.00"], [2, "10.00"], [2, "14.00"], [2, "16.00"], [3, "10.00"], [3, "13.00"], [3, "16.00"], [4, "11.00"]] as const) {
      const x = read(d(n), at);
      const dry = dryRunValidateImport({ ...x, tenantHmacKey: hmac, knownBranchCodes: new Set([home.code]), knownServiceCodes: new Set(w.services.keys()) });
      if (!dry.ok) throw new Error(`demo seed: the dry run of the move found ${JSON.stringify(dry.issues)}`);
      if ((await w.as(own, (db) => checkOpeningAppointments(db, hmac, x.sourceSystem, dry.rows))).length === 0) { input = x; break; }
    }
    if (!input) throw new Error("demo seed: no free hour for the imported appointment");
    const tx = async <R>(fn: (db: pg.PoolClient) => Promise<R>) => {
      const c = await w.owner.connect();
      try { await c.query("begin"); const r = await fn(c); await c.query("commit"); return r; } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
    };
    const who = { tenantId: home.tenant_id, actorStaffId: own.staffId, dek };
    const s = await tx((db) => stageValidatedImportBatch(db, { ...who, tenantHmacKey: hmac, dekVersion: 1, branchIdByCode: new Map([[home.code, w.b1]]), input: input!, commandKey: key() }));
    await w.as(own, (db) => approveImportBatch(db, s.batchId, s.validationRevision, s.validatedManifestSha256));
    await tx((db) => applyApprovedImportBatch(db, { ...who, batchId: s.batchId, validationRevision: s.validationRevision, manifestSha256: s.validatedManifestSha256 }));
  });
}
