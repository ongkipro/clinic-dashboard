// One clinic name (AU-people-settings-8; 0593, 0605): the display name of the settings, else that of the site, else the PT; a bill of an earlier day keeps the names of that day.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { packageWorld } from "../packages/package-world";

let w: Awaited<ReturnType<typeof packageWorld>>;
const sql = async (q: string, a: unknown[] = []) => (await w.h.admin.query(q, a)).rows;
const ago = (days: number) => new Date(Date.now() - days * 86_400_000);
const now = () => w.as(w.OWN, async (db) => (await db.query(`select brand, legal from clinic_names()`)).rows[0]);
const at = (days: number, who = w.OWN) => w.as(who, async (db) => (await db.query(`select brand, legal from clinic_names_at($1)`, [ago(days)])).rows[0]);

beforeAll(async () => { w = await packageWorld(); }, 120_000);
afterAll(async () => { await w?.close(); });

describe("clinic name", () => {
  it("is the PT until a display name is set, and a bill from before keeps the name of its day", async () => {
    const [{ legal_name: legal }] = await sql(`select legal_name from tenants where id = $1`, [w.A.tenantId]);
    expect(await now()).toEqual({ brand: legal, legal });
    const set = (days: number, nama: string) => sql(`insert into setting_versions (tenant_id, key, value, state, effective_from, changed_by, changed_as, changed_name, reason) values ($1, 'SET-1', $2, 'active', $3, $4, 'owner', 'Ibu Uji', 'nama klinik')`,
      [w.A.tenantId, JSON.stringify({ nama, aksen: "#0f766e" }), ago(days), w.OWN.staffId]);
    await set(20, "Klinik Melati");
    await set(5, "Melati Aesthetic");
    expect(await now()).toEqual({ brand: "Melati Aesthetic", legal });
    expect([(await at(30)).brand, (await at(10)).brand, (await at(1)).brand]).toEqual([legal, "Klinik Melati", "Melati Aesthetic"]);
    expect((await at(1, w.BOWN)).brand).not.toMatch(/Melati/); // another clinic reads its own
    // a changed PT: a bill from before the day it was applied keeps the old legal name; one that still waits changes nothing
    const [asker, decider] = await Array.fromAsync([1, 2], async (i) => (await sql(`with u as (insert into auth_user (name, email) values ('X', $1) returning id) insert into vendor_staff (account_id, display_name) select id, 'Vendor Uji' from u returning id`,
      [`nama${i}@vendor-sintetis.test`]))[0].id as string);
    await sql(`insert into tenant_name_changes (tenant_id, old_name, new_name, reason, state, requested_by, requested_as, decided_by, decided_at) values ($1, 'PT Nama Lama', $2, 'akta baru perusahaan', 'applied', $3, 'platform_owner', $4, $5)`,
      [w.A.tenantId, legal, asker, decider, ago(15)]);
    await sql(`insert into tenant_name_changes (tenant_id, old_name, new_name, reason, requested_by, requested_as) values ($1, $2, 'PT Belum Berlaku', 'akta baru perusahaan', $3, 'platform_owner')`, [w.A.tenantId, legal, asker]);
    expect([(await at(30)).legal, (await at(10)).legal, (await now()).legal]).toEqual(["PT Nama Lama", legal, legal]);
  });
});
