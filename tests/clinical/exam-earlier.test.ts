// Row 22 (0662): exam_earlier pagination (5 then 20), branch/tenant/role isolation, treatment-only visit, earlierVisitAction read-only side sheet,
// audit rows, and rendering (both kinds of Timeline lines and trimmed ICD-10 codes in ReadOnlyExam).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ rc: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, usePathname: () => "/pemeriksaan" }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {} }) }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => io.rc, appPool: async () => io.pool }));

const { addPlanItem, createPlan, examEarlier, openExam, saveExam, verifyFact } = await import("../../src/modules/clinical/exam/exam");
const { openIntake, saveIntake, sendIntake } = await import("../../src/modules/clinical/intake/intake");
const { addRecordAddendum, signRecord } = await import("../../src/modules/clinical/records/records");
const { resolveContext } = await import("../../src/modules/org/identity");
const { earlierVisitAction, olderVisitsAction } = await import("../../src/app/(app)/pemeriksaan/earlier-actions");
const { Timeline } = await import("../../src/app/(app)/pemeriksaan/earlier");
const { ReadOnlyExam } = await import("../../src/app/(app)/pemeriksaan/read-only-exam");
const { rowTitle } = await import("../../src/app/(app)/audit/labels");
const { code, key, packageWorld } = await import("../packages/package-world");
const { stepUpForTests } = await import("../support/step-up");
type W = Awaited<ReturnType<typeof packageWorld>>;
type P = W["DOC"];

let w: W;
let DOC1: P;
let DOC2: P;
let BDOC: P;

const q = async (sql: string, args: unknown[] = []) => (await w.h.admin.query(sql, args)).rows;
async function actAs(p: P) {
  const context = await resolveContext(w.app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch });
  io.rc = { kind: "ok", active: { context } };
}
async function mkVisit(pid: string, branch: string, daysAgo: number, close = true) {
  const id = (await q(
    `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at)
     values ($1, $2, $3, 'walk_in', $4, now() - make_interval(days => $5)) returning id`,
    [w.A.tenantId, branch, pid, w.FO.staffId, daysAgo],
  ))[0].id as string;
  if (close) await q(`update visits set closed_at = checked_in_at + interval '1 hour', closed_by = checked_in_by where id = $1`, [id]);
  return id;
}

beforeAll(async () => {
  w = await packageWorld();
  io.pool = w.app;
  DOC1 = { ...w.DOC, branch: w.A.b1 };
  DOC2 = { ...w.DOC, branch: w.A.b2 };
  BDOC = await w.person(w.B, "doctor", w.B.b1);
}, 300_000);
afterAll(async () => { await w?.close(); });

describe("Row 22: exam_earlier and earlierVisitAction", () => {
  it("paginates 8 visits into 5 then 3 (more=false), includes treatment-only visits, marks other-branch here=false, audits, and refuses wrong actors", async () => {
    const pid = await w.patient(w.A, w.A.b1, "Pasien Riwayat");
    const otherPid = await w.patient(w.A, w.A.b1, "Pasien Lain");
    const otherVisit = await mkVisit(otherPid, w.A.b1, 20, true);

    // 8 earlier visits (daysAgo: 10 down to 3) + 1 current visit today (daysAgo: 0)
    // Visit 1 (daysAgo 10): b1, signed exam + plan item + intake with corrected fact + addendum
    const v1 = await mkVisit(pid, w.A.b1, 10, false);
    const { intakeId: in1 } = await w.as(w.BC, (db) => openIntake(db, key(), v1));
    await w.as(w.BC, (db) => saveIntake(db, key(), in1, { complaint: "Keluhan satu", facts: [{ kind: "medication", value: "Obat awal" }], observation: { chips: ["kering"], note: "Pipi" } }));
    await w.as(w.BC, (db) => sendIntake(db, key(), in1));
    const { examId: ex1 } = await w.as(DOC1, (db) => openExam(db, key(), v1));
    const factId = (await q(`select id from intake_facts where intake_id = $1 and kind = 'medication'`, [in1]))[0].id as string;
    await w.as(DOC1, (db) => verifyFact(db, key(), ex1, factId, "corrected", "Obat dikoreksi"));
    await w.as(DOC1, (db) => saveExam(db, key(), ex1, { subjective: "Subjektif 1", assessment: "Asesmen 1", icd10_codes: ["L70.0"] }));
    const { planId } = await w.as(DOC1, (db) => createPlan(db, key(), ex1, "Program Riwayat", "Kondisi riwayat"));
    const { itemId: planItemId } = await w.as(DOC1, (db) => addPlanItem(db, key(), ex1, planId, { stage: 1, catalog_version_id: w.facialV, qty: 2 }));
    await w.as(DOC1, (db) => signRecord(db, key(), ex1, stepUpForTests()));
    await w.as(DOC1, (db) => addRecordAddendum(db, key(), ex1, "Catatan adendum uji", "Klarifikasi uji", stepUpForTests()));
    await q(`update visits set closed_at = checked_in_at + interval '1 hour', closed_by = checked_in_by where id = $1`, [v1]);

    // Visits 2..6 (daysAgo 9..5): b1 examinations
    const midVisits: string[] = [];
    for (const d of [9, 8, 7, 6, 5]) {
      const v = await mkVisit(pid, w.A.b1, d, false);
      const { examId } = await w.as(DOC1, (db) => openExam(db, key(), v));
      await w.as(DOC1, (db) => saveExam(db, key(), examId, { assessment: `Asesmen hari ${d}` }));
      await q(`update visits set closed_at = checked_in_at + interval '1 hour', closed_by = checked_in_by where id = $1`, [v]);
      midVisits.push(v);
    }

    // Visit 7 (daysAgo 4): OTHER branch (b2) with an examination
    const vOtherBranch = await mkVisit(pid, w.A.b2, 4, false);
    const { examId: exB2 } = await w.as(DOC2, (db) => openExam(db, key(), vOtherBranch));
    await w.as(DOC2, (db) => saveExam(db, key(), exB2, { assessment: "Asesmen cabang dua" }));
    await q(`update visits set closed_at = checked_in_at + interval '1 hour', closed_by = checked_in_by where id = $1`, [vOtherBranch]);

    // Visit 8 (daysAgo 3): b1 with ONLY a finished treatment (no intake, no exam)
    const vTxOnly = await mkVisit(pid, w.A.b1, 3, true);
    await q(`alter table treatment_executions disable trigger treatment_executions_guard`);
    try {
      await q(
        `insert into treatment_executions (tenant_id, branch_id, visit_id, plan_item_id, performer_staff_id, identity_confirmed, state, stage, started_by, started_as, start_command_key, finished_at, finished_by, finished_as, finish_command_key, outcome)
         values ($1, $2, $3, $4, $5, true, 'finished', 'recovery', $5, 'doctor', $6, now() - interval '3 days', $5, 'doctor', $7, 'completed')`,
        [w.A.tenantId, w.A.b1, vTxOnly, planItemId, DOC1.staffId, `start-${key()}`, `finish-${key()}`],
      );
    } finally {
      await q(`alter table treatment_executions enable always trigger treatment_executions_guard`);
    }

    // Current visit today (daysAgo 0) with its own open draft (must NOT appear under itself)
    const vToday = await mkVisit(pid, w.A.b1, 0, false);
    await w.as(DOC1, (db) => openExam(db, key(), vToday));

    // First page: 5 rows + more = true, newest first, today's draft excluded
    const page1 = await w.as(DOC1, (db) => examEarlier(db, vToday));
    expect(page1.visits).toHaveLength(5);
    expect(page1.more).toBe(true);
    expect(page1.visits.map((x) => x.visit_id)).not.toContain(vToday);
    expect(page1.visits[0]).toMatchObject({ visit_id: vTxOnly, here: true, exam_state: null, treatments: ["Facial Paket"] });
    expect(page1.visits[1]).toMatchObject({ visit_id: vOtherBranch, here: false, exam_state: "draft" });

    // Second page via olderVisitsAction: 3 remaining rows + more = false, writes earlier_visits_viewed audit row
    await actAs(DOC1);
    const page2 = await olderVisitsAction(vToday, page1.visits.at(-1)!.visit_id);
    expect(page2).not.toBeNull();
    expect(page2!.visits).toHaveLength(3);
    expect(page2!.more).toBe(false);
    expect(page2!.visits.at(-1)).toMatchObject({ visit_id: v1, here: true, exam_state: "signed", complaint: "Keluhan satu", assessment: "Asesmen 1" });
    expect((await q(`select reason_code from audit_events where object_kind = 'visit' and object_id = $1 and reason_code = 'earlier_visits_viewed'`, [vToday]))).toHaveLength(1);
    expect(rowTitle({ action: "clinical_read", objectKind: "visit", reasonCode: "earlier_visits_viewed" })).toBe("Kunjungan sebelumnya dilihat");

    // p_last from another patient is refused
    expect(await code(w.as(DOC1, (db) => examEarlier(db, vToday, otherVisit)))).toBe("ERR_NOT_FOUND");
    expect(await olderVisitsAction(vToday, otherVisit)).toBeNull();

    // Opening same-branch visit v1 via earlierVisitAction returns trimmed detail (with corrected value & addendum) and writes exam_sheet audit row
    const auditBefore = (await q(`select count(*)::int n from audit_events where object_kind = 'examination' and object_id = $1 and reason_code = 'exam_viewed'`, [ex1]))[0].n as number;
    const detail = await earlierVisitAction(v1);
    expect(detail).not.toBeNull();
    expect(detail).toMatchObject({
      visit_id: v1,
      complaint: "Keluhan satu",
      facts: [{ kind: "medication", value: "Obat dikoreksi" }],
      observation: { chips: ["kering"], note: "Pipi" },
      examination: { state: "signed", subjective: "Subjektif 1", assessment: "Asesmen 1", icd10_codes: ["L70.0"] },
    });
    expect(detail!.addenda).toHaveLength(1);
    expect(detail!.addenda![0].body).toBe("Catatan adendum uji");
    expect("plans" in detail!).toBe(false);
    expect("cautions" in detail!).toBe(false);
    const auditAfter = (await q(`select count(*)::int n from audit_events where object_kind = 'examination' and object_id = $1 and reason_code = 'exam_viewed'`, [ex1]))[0].n as number;
    expect(auditAfter).toBe(auditBefore + 1);

    // Opening treatment-only visit vTxOnly returns examination: null and the finished treatment
    const txDetail = await earlierVisitAction(vTxOnly);
    expect(txDetail).not.toBeNull();
    expect(txDetail!.examination).toBeNull();
    expect(txDetail!.treatments).toHaveLength(1);
    expect(txDetail!.treatments![0].name).toBe("Facial Paket");

    // Other-branch visit gives null from earlierVisitAction
    expect(await earlierVisitAction(vOtherBranch)).toBeNull();

    // Another branch, another clinic, and cashier are refused by exam_earlier
    for (const p of [DOC2, BDOC, w.FO]) {
      expect(await code(w.as(p, (db) => examEarlier(db, vToday))), p.role).not.toBe("ok");
    }

    // The treatment reader gives the 50 newest: a visit behind them says its treatments could not be read (null), never that there were none
    expect((await earlierVisitAction(v1))!.treatments).toEqual([]);
    await q(`update visits set closed_at = checked_in_at + interval '1 second', closed_by = checked_in_by where id = $1`, [vToday]);
    const many: string[] = [];
    for (let n = 0; n < 50; n++) many.push(await mkVisit(pid, w.A.b1, 2));
    await q(`alter table treatment_executions disable trigger treatment_executions_guard`);
    try {
      await q(
        `insert into treatment_executions (tenant_id, branch_id, visit_id, plan_item_id, performer_staff_id, identity_confirmed, state, stage, started_by, started_as, start_command_key, finished_at, finished_by, finished_as, finish_command_key, outcome)
         select $1, $2, v, $4, $5, true, 'finished', 'recovery', $5, 'doctor', 'start-' || v, now() - interval '2 days', $5, 'doctor', 'finish-' || v, 'completed' from unnest($3::uuid[]) v`,
        [w.A.tenantId, w.A.b1, many, planItemId, DOC1.staffId],
      );
    } finally {
      await q(`alter table treatment_executions enable always trigger treatment_executions_guard`);
    }
    expect((await earlierVisitAction(v1))!.treatments).toBeNull();
  }, 120_000);
});

describe("Row 22: rendering", () => {
  it("renders both kinds of Timeline line and trims ICD-10 codes without names in ReadOnlyExam", () => {
    const html = renderToStaticMarkup(createElement(Timeline, {
      visitId: "00000000-0000-4000-8000-000000000001",
      tz: "Asia/Jakarta",
      initial: {
        more: true,
        visits: [
          {
            visit_id: "00000000-0000-4000-8000-000000000002", checked_in_at: "2026-12-20T03:00:00Z", branch_name: "Kemang", here: true,
            complaint: "Jerawat", assessment: "Akne", icd10_codes: ["L70.0"], author_name: "dr. Sari", exam_state: "draft", treatments: ["Facial Paket"],
          },
          {
            visit_id: "00000000-0000-4000-8000-000000000003", checked_in_at: "2026-12-10T03:00:00Z", branch_name: "Senopati", here: false,
            complaint: null, assessment: null, icd10_codes: null, author_name: "dr. Budi", exam_state: "unfinished", treatments: [],
          },
        ],
      },
    }));
    expect(html).toContain("Buka Kunjungan");
    expect(html).toContain("Catatan lengkapnya dibuka dari cabang itu.");
    expect(html).toContain("Belum ditandatangani");
    expect(html).toContain("Ditutup tanpa tanda tangan");
    expect(html).toContain("Tindakan: Facial Paket");
    expect(html).toContain("Tampilkan Kunjungan Lebih Lama");

    const ro = renderToStaticMarkup(createElement(ReadOnlyExam, {
      exam: {
        subjective: null, objective: null, assessment: null, plan_note: null,
        template_key: null, template_values: {}, vitals: {}, icd10_codes: ["L65.9", "L70.0"],
      },
    }));
    expect(ro).toContain("L65.9, L70.0 Akne vulgaris");
    expect(ro).not.toContain("L65.9 ,");
    const ro2 = renderToStaticMarkup(createElement(ReadOnlyExam, {
      exam: {
        subjective: null, objective: null, assessment: null, plan_note: null,
        template_key: null, template_values: {}, vitals: {}, icd10_codes: ["L65.9", "Z99.9"],
      },
    }));
    expect(ro2).toContain("L65.9, Z99.9");
  });
});
