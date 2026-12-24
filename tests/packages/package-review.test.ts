// Outside review of the packages (P18): a package extended while the expiry scan waits stays open; a restore offers only money nobody else holds;
// a request about the session of somebody who left reaches the facility head. Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { requestRefund } from "../../src/modules/cashier/receivables/receivables";
import { publish } from "../../src/modules/catalog/catalog";
import { createRequest, decideRequest } from "../../src/modules/clinical/requests/requests";
import { cancelPackage, decideSubstitution, requestSubstitution, reserveSession } from "../../src/modules/packages/packages";
import { extendPackage, packageExtension, restorePackage } from "../../src/modules/packages/extension";
import { runPackageExpiryScan } from "../../src/modules/packages/expiry";
import { captureConsent, consentText } from "../../src/modules/clinical/consent/consent";
import { finishTreatment, startTreatment } from "../../src/modules/treatment/treatment";
import { requestReversal, sessionReversal } from "../../src/modules/packages/reversal";
import { confirmSelection } from "../../src/modules/pharmacy/pharmacy";
import { dayAt, key, type PackageWorld, packageWorld, why } from "./package-world";

let w: PackageWorld;
let item: string;
beforeAll(async () => {
  w = await packageWorld();
  item = await w.packageItem("P18R", 3_000_000, [{ serviceItemId: w.facial, count: 5 }]);
}, 300_000);
afterAll(() => w?.close());
const bought = async () => { const pid = await w.patient(w.A, w.A.b1, "Pasien Uji"); return { pid, ...(await w.sell(w.FO, pid, item, 3_000_000)) }; };
function png(): Buffer {
  const b = Buffer.alloc(80);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(640, 16);
  b.writeUInt32BE(240, 20);
  return b;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("review repairs", () => {
  it("extended while the scan waits for the clinic's lock: the package stays open", async () => {
    const s = await bought();
    const last = (await w.h.admin.query(`select package_last_day(p)::text d from packages p where id = $1`, [s.pkg])).rows[0].d as string;
    let scan: Promise<number> | undefined;
    await w.as(w.MGR, async (db) => {
      await extendPackage(db, key(), s.pkg, { kind: "patient", days: 20, reason: "Pasien ke luar kota" });
      scan = runPackageExpiryScan(w.worker, last); // reads the old last day, then waits
      await sleep(1500);
    });
    await scan;
    expect((await w.pkgRow(s.pkg)).state).toBe("active");
  });
  it("money held for the payout of a DP is not offered for a restore; the sessions the rest covers come back; the restored package can be cancelled", async () => {
    const s = await bought();
    await w.backdate(s.pkg, 60);
    await w.setEnd(s.pkg, `${dayAt(-1)} 12:00:00`);
    await runPackageExpiryScan(w.worker);
    expect(await w.balance(s.pid)).toBe(3_000_000);
    const r = crypto.randomUUID(); // a waiting payout of Rp1.000.000 for a DP, written past the triggers: only the hold matters here
    const db = w.h.admin;
    await db.query("begin; set local session_replication_role = replica; alter table refunds disable trigger user; alter table deposit_claims disable trigger user");
    await db.query(`insert into refunds (id, tenant_id, branch_id, patient_id, amount, destination, state, delivered, reason, approval_id, requested_by, requested_as, command_key, cause, kind)
      values ($1, $2, $3, $4, 1000000, 'cash', 'requested', false, 'DP janji: kendala klinik', gen_random_uuid(), $5, 'fo_cashier', $6, 'clinic', 'balance')`, [r, w.A.tenantId, w.A.b1, s.pid, w.FO.staffId, `ref-${r}`]);
    await db.query(`insert into deposit_claims (tenant_id, branch_id, deposit_id, refund_id, cause, state, opened_by, opened_as, confirmed_by, confirmed_as, confirmed_at) values ($1, $2, gen_random_uuid(), $3, 'clinic', 'balance', $4, 'manager', $4, 'manager', now())`,
      [w.A.tenantId, w.A.b1, r, w.MGR.staffId]);
    await db.query("alter table refunds enable trigger user; alter table deposit_claims enable trigger user; commit");
    for (const t of ["refunds", "deposit_claims"]) await db.query(
      `do $$ declare r record; begin for r in select tgname from pg_trigger where tgrelid = '${t}'::regclass and not tgisinternal loop execute format('alter table ${t} enable always trigger %I', r.tgname); end loop; end $$`);
    const shown = (await w.as(w.MGR, (c) => packageExtension(c, s.pkg))).restore;
    expect(shown).toMatchObject({ available: true, sessions: 3, value: 1_800_000 });
    const out = await w.as(w.MGR, (c) => restorePackage(c, key(), s.pkg, { from: dayAt(-5), until: dayAt(-4), reason: "Alat rusak dua hari", sessions: 3, value: 1_800_000 })).catch((e) => e);
    expect(out).toMatchObject({ sessions: 3, value: 1_800_000 });
    await w.as(w.MGR, (c) => cancelPackage(c, key(), out.package_id, "Batal uji"));
    expect(await w.balance(s.pid)).toBe(3_000_000);
  });
  it("the performer's work here has ended: the facility head is asked", async () => {
    const s = await bought();
    const e = await w.perform(s.pid, s.pkg);
    const gone = await w.person(w.A, "doctor", w.A.b1);
    const db = w.h.admin;
    await db.query(`alter table treatment_executions disable trigger all`);
    await db.query(`update treatment_executions set performer_staff_id = $2 where id = $1`, [e.executionId, gone.staffId]);
    await db.query(`alter table treatment_executions enable trigger all`);
    await db.query(`update memberships set effective_to = now() where id = (select membership_id from staff where id = $1)`, [gone.staffId]);
    await w.as(w.FO, (c) => requestReversal(c, key(), e.sessionId, "Salah pasien"));
    expect((await db.query(`select recipient_role r, recipient_staff_id s from notifications where type = 'session_reversal_asked' and subject_id = $1`, [e.sessionId])).rows).toEqual([{ r: "facility_head", s: null }]);
  });
});

describe("what was written about it is read at the branch it belongs to", () => {
  it("the reason of an extension and of a correction: own branch and owner, not the manager of another branch", async () => {
    const s = await bought();
    await w.as(w.MGR, (db) => extendPackage(db, key(), s.pkg, { kind: "patient", days: 5, reason: "Pasien sakit" }));
    const e = await w.perform(s.pid, s.pkg);
    await w.as(w.FO, (db) => requestReversal(db, key(), e.sessionId, "Salah pasien"));
    const seen = async (p: typeof w.MGR) => [
      (await w.as(p, (db) => packageExtension(db, s.pkg))).history[0].reason, (await w.as(p, (db) => sessionReversal(db, e.sessionId))).request!.reason];
    expect(await seen(w.MGR)).toEqual(["Pasien sakit", "Salah pasien"]);
    expect(await seen(w.OWN)).toEqual(["Pasien sakit", "Salah pasien"]);
    expect(await seen(w.MGR2)).toEqual([null, null]);
  });
});

describe("swaps and what a session covers", () => {
  const swap = async (session: string, to: string) => (await w.as(w.FO, (db) => requestSubstitution(db, key(), session, to, "Kulit sensitif"))).substitutionId;
  const decide = (id: string, ok: boolean | null = true) => w.as(w.DOC, (db) => decideSubstitution(db, key(), id, ok as boolean, null));
  const cheap = async () => { // a service of Rp100.000
    const v = await w.as(w.OWN, (db) => publish(db, { kind: "service", code: "PK-MUR" }, {
      name: "Masker Uji", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 100_000, category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10,
      indications: "Indikasi", consent_template: "Templat persetujuan.", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
    } as never, "Layanan baru"));
    if (v.approvalId) await w.as(w.FH, (db) => decideApproval(db, v.approvalId!, true));
    return v.itemId;
  };
  const bill = async (pid: string, visitId: string | undefined, line: Record<string, unknown>, pay: number) => {
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), visitId ? { visitId, patientId: pid } : { patientId: pid }));
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [line as never]));
    if (pay) await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: pay, cashTendered: pay }]));
    return (await w.h.admin.query(`select id from invoice_lines where invoice_id = $1`, [invoiceId])).rows[0].id as string;
  };

  it("two cheaper swaps on a package with one session paid: only what is paid can come back", async () => {
    const to = await cheap();
    const pid = await w.patient(w.A, w.A.b1, "Pasien Uji");
    const { pkg } = await w.sell(w.FO, pid, item, 600_000); // one session of five
    const ss = await w.sessions(pkg);
    const [u1, u2] = [await swap(ss[0].id, to), await swap(ss[1].id, to)];
    expect(await why(decide(u1))).toBe("ok");
    expect(await why(decide(u2))).toBe("ERR_SESSION_NOT_UNLOCKED:substitution");
    expect(await w.balance(pid)).toBe(500_000);
  });
  it("an answer that is neither yes nor no changes nothing", async () => {
    const s = await bought();
    const id = await swap((await w.sessions(s.pkg))[0].id, w.laser);
    expect(await why(decide(id, null))).toMatch(/^ERR_INVALID_INPUT/);
    expect((await w.h.admin.query(`select state from package_substitutions where id = $1`, [id])).rows[0].state).toBe("pending");
  });
  it("a reserved session swapped to a service the visit's bill already holds: refused", async () => {
    const s = await bought();
    const { v, items } = await w.visitWith(s.pid, w.A.b1, [w.facialV, w.laserV]);
    await w.as(w.BC, (db) => confirmSelection(db, key(), v, { items: items.map((planItemId) => ({ planItemId })) }));
    const { sessionId } = await w.as(w.FO, (db) => reserveSession(db, key(), s.pkg, v));
    await bill(s.pid, v, { itemId: w.laser, quantity: 1 }, 1_200_000);
    const id = await swap(sessionId, w.laser);
    expect(await why(decide(id))).toBe("ERR_VERSION_CONFLICT:session_changed");
  });
  it("one facial billed and paid, a second added for a session: the billed one takes no session, the added one does", async () => {
    const s = await bought();
    const { v, items } = await w.visitWith(s.pid, w.A.b1, [w.facialV]);
    await w.as(w.BC, (db) => confirmSelection(db, key(), v, { items: items.map((planItemId) => ({ planItemId })) }));
    await bill(s.pid, v, { itemId: w.facial, quantity: 1 }, 600_000);
    const planId = (await w.h.admin.query(`select plan_id from plan_items where id = $1`, [items[0]])).rows[0].plan_id as string;
    const { requestId } = await w.as(w.NUR, (db) => createRequest(db, key(), v, { kind: "addition", planId, catalogVersionId: w.facialV, stage: 1, qty: 1, reason: "Pasien ingin sekalian" }));
    const d = await w.as(w.DOC, (db) => decideRequest(db, key(), requestId, true, null));
    if (d.state !== "approved") throw new Error("not approved");
    const { sessionId } = await w.as(w.FO, (db) => reserveSession(db, key(), s.pkg, v));
    const cover = (await w.h.admin.query(`select plan_item_id p, session_id s from visit_session_cover($1, $2)`, [w.A.tenantId, v])).rows;
    expect(cover).toEqual([{ p: d.item_id, s: sessionId }]);
    const at = async (id: string) => (await w.h.admin.query(`select (package_covering_session(v.tenant_id, v.id, $2)).id s, treatment_payment_blocker(v, $2) b from visits v where v.id = $1`, [v, id])).rows[0];
    expect(await at(items[0])).toEqual({ s: null, b: null }); // paid with money, in either order
    expect(await at(d.item_id!)).toEqual({ s: sessionId, b: null });
  });
  // A facial chosen, a session reserved for it, a second one added later and billed on its own line.
  const addedBilled = async () => {
    const s = await bought();
    const { v, items } = await w.visitWith(s.pid, w.A.b1, [w.facialV]);
    await w.as(w.BC, (db) => confirmSelection(db, key(), v, { items: items.map((planItemId) => ({ planItemId })) }));
    const { sessionId } = await w.as(w.FO, (db) => reserveSession(db, key(), s.pkg, v));
    const planId = (await w.h.admin.query(`select plan_id from plan_items where id = $1`, [items[0]])).rows[0].plan_id as string;
    const { requestId } = await w.as(w.NUR, (db) => createRequest(db, key(), v, { kind: "addition", planId, catalogVersionId: w.facialV, stage: 1, qty: 1, reason: "Pasien ingin sekalian" }));
    const d = await w.as(w.DOC, (db) => decideRequest(db, key(), requestId, true, null));
    if (d.state !== "approved") throw new Error("not approved");
    const line = await bill(s.pid, v, { itemId: w.facial, quantity: 1, planItemId: d.item_id }, 600_000);
    const at = async (id: string) => (await w.h.admin.query(`select (package_covering_session(v.tenant_id, v.id, $2)).id s, treatment_payment_blocker(v, $2) b from visits v where v.id = $1`, [v, id])).rows[0];
    return { pkg: s.pkg, v, planId, chosen: items[0], added: d.item_id!, sessionId, line, at };
  };
  it("the added facial is the billed one: the session of the chosen one is not taken by it, at the start neither", async () => {
    const x = await addedBilled();
    expect(await x.at(x.added)).toEqual({ s: null, b: null }); // its own line pays it
    expect(await x.at(x.chosen)).toEqual({ s: x.sessionId, b: null });
    const t = await w.as(w.DOC, (db) => consentText(db, x.v, x.planId));
    await w.as(w.DOC, (db) => captureConsent(db, key(), { visitId: x.v, planId: x.planId, signer: "patient", expectedHash: t.content_hash, signature: png() }));
    const run = async (item: string) => {
      const e = await w.as(w.DOC, (db) => startTreatment(db, key(), x.v, { planItemId: item, performerId: w.DOC.staffId, identityConfirmed: true }));
      const got = (await w.h.admin.query(`select id from package_sessions where reserved_execution_id = $1`, [e.executionId])).rows.map((r) => r.id);
      await w.as(w.DOC, (db) => finishTreatment(db, key(), e.executionId, { outcome: "completed" }));
      return got;
    };
    expect(await run(x.added)).toEqual([]);
    expect(await run(x.chosen)).toEqual([x.sessionId]);
  });
  it("the line of an added facial is refunded in full: a second session can pay it", async () => {
    const x = await addedBilled();
    await w.as(w.FO, (db) => requestRefund(db, key(), x.line, { amount: 600_000, destination: "balance", reason: "Bayar pakai sesi" } as never));
    const second = await w.as(w.FO, (db) => reserveSession(db, key(), x.pkg, x.v));
    expect(await x.at(x.added)).toEqual({ s: second.sessionId, b: null });
  });
});
