// T13 (0326): the finance gates open on the app's own proposal, signed with a typed name and position by a person of the clinic and switched on by
// another one where another one exists. Refusals: other clinic, other role, no sentence, old version; a double press signs once; no expiry by itself,
// a second look every January. Nothing in the text says that an adviser approved it.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { adoptProposal, decideEvidence, downloadEvidence, gateOpen, itemDetail, proposalOf, register, reviewReason, reviewsDue } from "../../src/modules/compliance/compliance";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { createHarness, type Harness, testPool } from "../rls/harness";

let h: Harness, app: pg.Pool, owner: pg.Pool;
let n = 0;
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const WIDE = ["owner", "finance", "admin_pusat", "auditor"];
async function clinic() {
  const tenantId = (await h.admin.query(`insert into tenants_registry default values returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Sintetis', 'ep')`, [tenantId]);
  const b1 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'B1', 'B1', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string;
  return { tenantId, b1 };
}
async function person(t: { tenantId: string; b1: string }, role: Role): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`u${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf U${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: t.b1 });
  return { acc, staffId, tenantId: t.tenantId, role, branch: WIDE.includes(role) ? undefined : t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) => withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => e.code ?? e.message);
const sign = (p: P, key = "tax_advice", o: Partial<{ version: number; name: string; position: string; accept: boolean }> = {}) =>
  as(p, (db) => adoptProposal(db, { obligationKey: key, version: 1, name: "Sari Wulandari", position: "Kepala Keuangan", accept: true, ...o }));
const item = async (p: P, key = "tax_advice") => (await as(p, register)).find((r) => r.obligationKey === key)!;
const decide = async (p: P, key = "tax_advice", d: "approved" | "revoked" = "approved", reason?: string) => { const i = await item(p, key); return as(p, (db) => decideEvidence(db, i.itemId!, i.latestFileId!, d, reason)); };

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
});
afterAll(async () => { await owner?.end(); await app?.end(); await h?.close(); });

const GATES: Record<string, string[]> = {
  vat_on_invoices: ["tax_advice"], deposit_vat: ["tax_advice_deposit"], coretax_export: ["tax_advice", "coretax_retail_advice"], commission_tax_withheld: ["commission_tax_advice"],
  commission_same_money: ["commission_same_money_advice"], journal_export: ["posting_map_signoff"], ledger_opening: ["ledger_opening_signoff"],
};

describe("the app's proposal as evidence", () => {
  it("every finance gate has a complete proposal that claims nobody's approval, and opens with two people of the clinic", async () => {
    const t = await clinic();
    const own = await person(t, "owner"), own2 = await person(t, "owner");
    for (const [gate, keys] of Object.entries(GATES)) {
      expect(await as(own, (db) => gateOpen(db, gate)), gate).toBe(false); // nothing opens by itself
      for (const key of keys) {
        const p = (await as(own, (db) => proposalOf(db, key)))!;
        for (const part of [p.body.rule, p.body.effect, p.body.duties, p.body.sources]) expect(part.length, key).toBeGreaterThan(0);
        expect(JSON.stringify(p), key).not.toMatch(/disetujui (akuntan|konsultan|dokter|apoteker|pengacara)/i);
        if ((await item(own, key)).status === "approved") continue;
        await sign(own, key);
        expect(await as(own, (db) => gateOpen(db, gate)), gate).toBe(false); // signed is not yet switched on
        await decide(own2, key);
      }
      expect(await as(own, (db) => gateOpen(db, gate)), gate).toBe(true);
    }
  });

  it("keeps the exact text, name, position and day; a double press signs once; the signer does not switch it on while somebody else can", async () => {
    const t = await clinic();
    const fin = await person(t, "finance"), own = await person(t, "owner");
    const [a, b] = await Promise.all([sign(fin), sign(fin)]);
    expect(a).toBe(b);
    const i = await item(own);
    const d = await as(own, (db) => itemDetail(db, i.itemId!));
    expect(d.files).toHaveLength(1);
    expect(d.files[0]).toMatchObject({ proposalVersion: 1, expertName: "Sari Wulandari", signerPosition: "Kepala Keuangan", uploadedAs: "finance" });
    const text = (await as(own, (db) => downloadEvidence(db, a))).content.toString("utf8");
    expect(text).toContain("Belum diperiksa akuntan, konsultan pajak, atau instansi.");
    expect(text).toContain("Saya memeriksa usulan ini dan bertanggung jawab atas penerapannya di klinik ini.\nNama: Sari Wulandari\nJabatan: Kepala Keuangan");
    for (const r of (await as(own, (db) => proposalOf(db, "tax_advice")))!.body.rule) expect(text).toContain(r);
    expect(await code(decide(fin))).toBe("ERR_APPROVER_IS_REQUESTER");
    await decide(own);
    expect((await item(own)).validUntil).toBeNull(); // no expiry nobody chose, where a file gets 12 months
    expect(await code(sign(fin))).toBe("ERR_VERSION_CONFLICT"); // already in force
    await decide(own, "tax_advice", "revoked", "Klinik batal menjadi PKP");
    expect(await as(own, (db) => gateOpen(db, "vat_on_invoices"))).toBe(false);
    expect(await sign(fin)).not.toBe(a); // signed again after a withdrawal: a new row, the old one stays
  });

  it("a clinic with one responsible person can do both, and the audit says so", async () => {
    const own = await person(await clinic(), "owner");
    const file = await sign(own);
    await decide(own);
    expect(await as(own, (db) => gateOpen(db, "vat_on_invoices"))).toBe(true);
    const i = await item(own);
    expect((await h.admin.query(`select reason_code from audit_events where object_id = any($1) order by seq`, [[file, i.itemId]])).rows.map((r) => r.reason_code))
      .toEqual(["evidence_proposal_signed", "self_evidence_approved"]);
  });

  it("refuses other roles, a missing name, position or sentence, an older version and an obligation without a proposal", async () => {
    const t = await clinic();
    const fin = await person(t, "finance");
    for (const role of ["admin_pusat", "auditor", "facility_head", "manager", "fo_cashier"] as const) expect(await code(sign(await person(t, role))), role).toBe("ERR_FORBIDDEN");
    expect(await code(sign(fin, "commission_same_money_advice"))).toBe("ERR_FORBIDDEN"); // the owner's area
    expect(await code(sign(fin, "tax_advice", { name: " " }))).toBe("ERR_INVALID_INPUT");
    expect(await code(sign(fin, "tax_advice", { position: "-" }))).toBe("ERR_INVALID_INPUT");
    expect(await code(sign(fin, "tax_advice", { name: "123" }))).toBe("ERR_INVALID_INPUT");
    expect(await code(sign(fin, "tax_advice", { accept: false }))).toBe("ERR_INVALID_INPUT");
    expect(await code(sign(fin, "tax_advice", { version: 2 }))).toBe("ERR_VERSION_CONFLICT");
    expect(await code(sign(await person(t, "owner"), "vendor_pse"))).toBe("ERR_NOT_FOUND");
    expect((await item(fin)).status).toBe("missing"); // a refusal leaves nothing
  });

  it("another clinic neither sees nor decides it, and a role outside the area does not read the proposal", async () => {
    const a = await clinic(), b = await clinic();
    const own = await person(a, "owner"), other = await person(b, "owner");
    const file = await sign(own);
    const i = await item(own);
    expect(await code(as(other, (db) => decideEvidence(db, i.itemId!, file, "approved")))).toBe("ERR_NOT_FOUND");
    expect(await code(as(other, (db) => downloadEvidence(db, file)))).toBe("ERR_NOT_FOUND");
    expect(await as(other, (db) => gateOpen(db, "vat_on_invoices"))).toBe(false);
    expect(await as(await person(a, "fo_cashier"), (db) => proposalOf(db, "tax_advice"))).toBeNull();
  });

  it("asks for a second look in a new year and at a newer version, without closing the feature", async () => {
    const t = await clinic();
    const fin = await person(t, "finance"), own = await person(t, "owner");
    await sign(fin);
    await decide(own);
    expect(await as(fin, (db) => reviewsDue(db))).toEqual([]);
    const next = new Date(`${Number(new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }).slice(0, 4)) + 1}-01-02T03:00:00Z`);
    expect(await as(fin, (db) => reviewsDue(db, next))).toEqual([{ key: "tax_advice", label: "PPN per jenis layanan dan produk", why: "year" }]);
    expect(reviewReason({ proposalVersion: 1 }, new Date(), 2)).toBe("version");
    expect(reviewReason({ proposalVersion: null }, new Date("2020-01-01"), 2)).toBeNull(); // an uploaded paper has its own validity
    expect(await code(decide(own))).toBe("ERR_VERSION_CONFLICT"); // this year already decided
    await h.admin.query(`alter table evidence_approvals disable trigger evidence_approvals_guard`);
    await h.admin.query(`update evidence_approvals set decided_at = decided_at - interval '1 year' where tenant_id = $1`, [t.tenantId]);
    await h.admin.query(`alter table evidence_approvals enable trigger evidence_approvals_guard`);
    expect(await as(fin, (db) => gateOpen(db, "vat_on_invoices"))).toBe(true);
    await decide(own); // "Tetap Berlaku"
    expect(await as(fin, (db) => reviewsDue(db))).toEqual([]);
  });

  it("is never changed or deleted", async () => {
    await expect(h.admin.query(`update compliance_proposals set title = 'lain' where version = 1`)).rejects.toThrow();
    await expect(h.admin.query(`delete from compliance_proposals`)).rejects.toThrow();
  });
});
