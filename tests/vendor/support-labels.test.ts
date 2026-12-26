// GAPS P26 (0226): what a vendor support session may open, and what it is called.
// - ACCESS-23: a patient's record, photo, consent and chat are 'never': no policy, no session, no reading in a session approved before.
// - Every kind of support_object_kinds has one Indonesian name; no two readable kinds share one, and no table name reaches the screen.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { supportKindLabel, SUPPORT_KIND_LABEL } from "../../src/modules/vendor/support/labels";
import { createHarness, type Harness } from "../rls/harness";

let h: Harness;
beforeAll(async () => { h = await createHarness(); });
afterAll(async () => { await h?.close(); });

const kinds = async () => (await h.admin.query<{ t: string; c: string }>(`select replace(table_name, 'public.', '') t, support_class c from support_object_kinds order by 1`)).rows;

describe("names", () => {
  it("every kind has an Indonesian name and no name is left over", async () => {
    const rows = await kinds();
    expect(rows.filter((r) => !SUPPORT_KIND_LABEL[r.t]).map((r) => r.t)).toEqual([]);
    const known = new Set(rows.map((r) => r.t));
    expect(Object.keys(SUPPORT_KIND_LABEL).filter((t) => !known.has(t))).toEqual([]);
  });
  it("names differ, carry no code and no store word; an unknown table reads as other data", async () => {
    const all = Object.values(SUPPORT_KIND_LABEL);
    expect(all.filter((x, i) => all.indexOf(x) !== i)).toEqual([]);
    for (const x of all) expect(x, x).not.toMatch(/_|\u2014|keranjang|checkout|pesanan|pembeli\b|pengiriman barang/i);
    expect(supportKindLabel("public.staff")).toBe("Data staf");
    expect(supportKindLabel("public.something_new")).toBe("Data lain");
  });
});

describe("ACCESS-23: nothing of a patient's record", () => {
  // Every table with an examination, a visit's treatment, a photo, a prescription, a consent or a message in it.
  it("no readable kind is a clinical, consent or chat table; none of them has an operator policy", async () => {
    const rows = await kinds();
    const closed = rows.filter((r) => /^(exam|record_|intake|clinical_|medical_|prescription|dispens|procedure_|treatment_exec|complaint_|care_plans|plan_items|skin_|face_|labels|consents|conversations|messages|outbound_messages|aftercare_|logbook_|contraindication|media_|patient_revisions)/.test(r.t));
    expect(closed.length).toBeGreaterThan(38);
    expect(closed.filter((r) => r.c !== "never")).toEqual([]);
    expect(rows.filter((r) => r.c === "clinical").map((r) => r.t)).toEqual(["catalog_versions"]); // the clinic's own service texts
    const policies = (await h.admin.query(`select tablename from pg_policies where 'clinic_operator' = any (roles) and tablename = any($1)`, [closed.map((r) => r.t)])).rows;
    expect(policies).toEqual([]);
  });
  it("clinic_operator holds SELECT, on a table or a column, only where a policy lets it read a row (0263)", async () => {
    const rows = (await h.admin.query(`select c.relname t from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p','v','m')
        and has_any_column_privilege('clinic_operator', c.oid, 'select, insert, update, references')
        and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname and 'clinic_operator' = any (p.roles)) order by 1`)).rows;
    expect(rows).toEqual([]);
  });
});
