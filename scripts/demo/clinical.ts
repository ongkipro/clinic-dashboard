// The clinical side of the demo clinics that the eight weeks do not hold (CF-1 to CF-11): the plan with its goal, Pola Titik, Paket Resep, Dokter Utama, Rutinitas di
// Rumah, a test spot and a Gambar Hasil. Called by fill.ts under the same rules: the application's own writers, each as the person who does it, and only what is not there yet.
import { randomUUID } from "node:crypto";
import type pg from "pg";
import { setMainDoctor } from "../../src/modules/clinical/doctors/doctors.ts";
import { addPlanItem, closePlan, createPlan } from "../../src/modules/clinical/exam/exam.ts";
import { type PatternPlace, savePattern } from "../../src/modules/clinical/exam/patterns.ts";
import { setPlanDetails } from "../../src/modules/clinical/plans/plans.ts";
import { addResult } from "../../src/modules/clinical/results/results.ts";
import { type LineInput, saveRoutine } from "../../src/modules/clinical/routine/routine.ts";
import { currentText, grantConsent } from "../../src/modules/patients/consents/consents.ts";
import { savePreset } from "../../src/modules/pharmacy/presets.ts";
import { addSpot } from "../../src/modules/treatment/test-spots.ts";

type ClinicalWho = "larasati" | "bc" | "frontOffice";
export type ClinicalFill = { patterns: number; presets: number; mainDoctors: number; routines: number; plans: number; spots: number; results: number };
type Tools = {
  as: <R>(who: ClinicalWho, fn: (db: pg.PoolClient) => Promise<R>, branchId?: string) => Promise<R>;
  rows: <T extends pg.QueryResultRow>(sql: string, args: unknown[]) => Promise<T[]>;
  asset: (path: string) => Buffer;
  tenantId: string; branchId: string; doctorId: string; items: Map<string, string>; today: string; skipped: string[];
};
const key = () => randomUUID();
const at = (template: PatternPlace["template"], points: [number, number, string][]): PatternPlace[] => points.map(([x, y, label]) => ({ template, x, y, label }));
const PATTERNS: { name: string; points: PatternPlace[] }[] = [
  { name: "Dahi 5 titik", points: at("face_front", [[380, 230, "Dahi kanan luar"], [440, 210, "Dahi kanan"], [500, 205, "Dahi tengah"], [560, 210, "Dahi kiri"], [620, 230, "Dahi kiri luar"]]) },
  { name: "Antara alis 3 titik", points: at("face_front", [[455, 330, "Alis kanan"], [500, 345, "Antara alis"], [545, 330, "Alis kiri"]]) },
];
const ROUTINE: Omit<LineInput, "id">[] = [
  { name: "Sabun muka lembut", medicine: false, morning: true, evening: true, use: "Basuh wajah, pijat pelan, lalu bilas sampai bersih.", every: "daily" },
  { name: "Pelembap ringan", medicine: false, morning: true, evening: true, use: "Oles tipis merata setelah wajah kering.", every: "daily" },
  { name: "Tabir surya SPF 50", medicine: false, morning: true, evening: false, use: "Oles sebagai langkah terakhir, ulangi bila banyak di luar ruangan.", every: "daily" },
  { name: "Serum eksfoliasi", medicine: false, morning: false, evening: true, use: "Dua tetes untuk seluruh wajah, sebelum pelembap.", every: "twice_week", stop_days: 5 },
];

export async function fillClinical({ as, rows, asset, tenantId, branchId, doctorId, items, today, skipped }: Tools): Promise<ClinicalFill> {
  const out: ClinicalFill = { patterns: 0, presets: 0, mainDoctors: 0, routines: 0, plans: 0, spots: 0, results: 0 };
  const later = (days: number) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  const none = async (table: string) => !(await rows(`select 1 from ${table} where tenant_id = $1 limit 1`, [tenantId])).length;
  const hers = async (from: string) => !(await rows(`select 1 from ${from} where x.tenant_id = $1 and x.patient_id = $2 limit 1`, [tenantId, novi.id])).length; // more-front.ts gives other patients these too
  const novi = (await rows<{ id: string; visit: string | null }>(
    `select p.id, (select v.id from visits v where v.patient_id = p.id and v.branch_id = $2 and v.closed_at is null limit 1) as visit from patients p where p.tenant_id = $1 and p.full_name = 'Novi Andriani'`, [tenantId, branchId]))[0];

  // ── Pola Titik ── places only; the dose is written for each patient
  if (await none("point_patterns")) for (const p of PATTERNS) { await as("larasati", (db) => savePattern(db, key(), p.name, p.points), branchId); out.patterns++; }

  // ── Paket Resep ── from the newest prescription this doctor signed
  if (await none("rx_presets")) {
    const [rx] = await rows<{ id: string }>(`select x.id from prescriptions x where x.tenant_id = $1 and x.branch_id = $2 and x.prescriber_staff_id = $3 and x.state = 'signed'
      and exists (select 1 from prescription_items i where i.tenant_id = x.tenant_id and i.prescription_id = x.id) order by x.created_at desc, x.id limit 1`, [tenantId, branchId, doctorId]);
    if (rx) { await as("larasati", (db) => savePreset(db, key(), rx.id, "Perawatan malam 30 hari", true), branchId); out.presets++; }
    else skipped.push("prescription preset: this doctor has no signed prescription in this demo");
  }
  if (!novi) { skipped.push("clinical demo: the patient is not in this demo"); return out; }

  // ── Dokter Utama ── the patient's own wish, written down at the desk
  if (await hers("patient_doctors x")) { await as("frontOffice", (db) => setMainDoctor(db, key(), novi.id, doctorId, "wish", null), branchId); out.mainDoctors++; }

  // ── Rutinitas di Rumah ──
  if (await hers("patient_routines x")) { await as("bc", (db) => saveRoutine(db, key(), novi.id, 0, ROUTINE.map((l) => ({ id: key(), ...l })), "Disusun bersama pasien"), branchId); out.routines++; }

  // ── The plan of today's open examination ── what to expect, and when its second step may begin
  const versionOf = async (code: string) => (await rows<{ id: string }>(`select id from catalog_versions where tenant_id = $1 and item_id = $2 and state = 'active'`, [tenantId, items.get(code)]))[0]!.id;
  if (await hers("plan_details d join care_plans x on x.tenant_id = d.tenant_id and x.id = d.plan_id")) {
    const [exam] = await rows<{ id: string }>(`select e.id from examinations e where e.tenant_id = $1 and e.visit_id = $2 and e.state = 'draft' and e.author_id = $3 and not exists (select 1 from care_plans c where c.tenant_id = e.tenant_id and c.created_exam_id = e.id)`, [tenantId, novi.visit, doctorId]);
    if (!exam) skipped.push("plan goal: no open examination of this patient");
    else {
      const [peel, tone] = [await versionOf("SVC-PEEL-ACNE"), await versionOf("SVC-LASER-TONE")];
      // The doctor closes the plan of the last visit first: a patient has one open plan at most.
      const before = await rows<{ id: string }>(`select id from care_plans where tenant_id = $1 and patient_id = $2 and state = 'active'`, [tenantId, novi.id]);
      await as("larasati", async (db) => {
        for (const plan of before) await closePlan(db, key(), exam.id, plan.id, "completed");
        const { planId } = await createPlan(db, key(), exam.id, "Jerawat Tenang, Bekas Memudar", "Radang jerawat ringan di dagu dan rahang, dengan bekas kecokelatan.");
        const { itemId: first } = await addPlanItem(db, key(), exam.id, planId, { stage: 1, catalog_version_id: peel, qty: 3 });
        const { itemId: second } = await addPlanItem(db, key(), exam.id, planId, { stage: 2, catalog_version_id: tone, qty: 2 });
        await setPlanDetails(db, key(), exam.id, planId, { expected_result: "Radang berkurang dalam enam minggu, lalu bekasnya memudar perlahan. Hasil tiap orang berbeda.", stage_weeks: { "1": 0, "2": 8 }, session_days: { [first]: 21, [second]: 28 } });
      }, branchId);
      out.plans++;
    }
  }

  // ── Titik Uji ── before the laser of the second step
  if (await hers("test_spots x")) {
    const [device] = await rows<{ id: string }>(`select id from branch_devices where tenant_id = $1 and branch_id = $2 and device_type = 'laser' and is_active order by label limit 1`, [tenantId, branchId]);
    if (!device || !novi.visit) skipped.push("test spot: no laser or no open visit in this demo");
    else {
      const versionId = await versionOf("SVC-LASER-TONE");
      await as("larasati", (db) => addSpot(db, key(), novi.visit!, { versionId, deviceId: device.id, area: "Bawah rahang kanan", settings: "1064 nm, spot 7 mm, 1,2 J/cm2, 1 kali lewat", lookOn: later(3) }), branchId);
      out.spots++;
    }
  }

  // ── Gambar Hasil ── she agrees to this one picture, eyes covered, in the clinic and on social media for a year
  if (await none("result_pictures")) {
    const photos = await rows<{ id: string }>(`select id from clinical_media where tenant_id = $1 and patient_id = $2 and angle = 'depan' and removed_at is null order by taken_at`, [tenantId, novi.id]);
    const [done] = await rows<{ item: string }>(`select cv.item_id as item from treatment_executions e join visits v on v.tenant_id = e.tenant_id and v.id = e.visit_id join plan_items t on t.tenant_id = e.tenant_id and t.id = e.plan_item_id
      join catalog_versions cv on cv.tenant_id = t.tenant_id and cv.id = t.catalog_version_id where e.tenant_id = $1 and v.patient_id = $2 and e.counted order by e.id desc limit 1`, [tenantId, novi.id]);
    if (photos.length < 2 || !done) skipped.push("result picture: no two photos or no finished treatment of this patient in this demo");
    else {
      if (!(await rows(`select 1 from consents where tenant_id = $1 and patient_id = $2 and purpose = 'publication' and withdrawn_at is null`, [tenantId, novi.id])).length)
        await as("frontOffice", async (db) => {
          const g = await grantConsent(db, key(), { patientId: novi.id, purpose: "publication", textId: (await currentText(db, "publication"))!.id, channel: "in_person" });
          if (!g.ok) throw new Error(`demo content: publication consent refused (${g.code})`);
        }, branchId);
      await as("bc", (db) => addResult(db, key(), novi.id, { before: photos[0].id, after: photos.at(-1)!.id, itemId: done.item, eyesCovered: true, places: ["social"], endsOn: later(365), agreed: true }, asset("klinis/novi-hasil.jpg")), branchId);
      out.results++;
    }
  }
  return out;
}
