// HYG-AUDIT-61: in-repo seed for tests/ui/jadwal-staf.spec.ts (pnpm ui:run; not part of pnpm test).
// T-043 browser check seed (synthetic; run by scripts/ui-run.sh). A live clinic with two
// branches (Kemang WIB, Makassar WITA) open every day, an Owner, a Manager of Kemang, two doctors and a
// nurse at Kemang, a FO (no Jadwal Staf access). Beside it a busy branch (Bintaro, JDW-02): a manager and 69 people whose roster stands in the week before
// this one and this one and nowhere after it; one of its doctors also works in Sentul three weeks from now. Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { addDays, mondayOf } from "../../../src/app/(app)/jadwal-staf/week-copy";
import { setHours } from "../../../src/modules/org/branches/branches";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the T-043 browser check", { timeout: 300_000 }, async () => {
  const out = process.env.UI_OUT!;
  const h = await createHarness();
  const authUrl = h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE]));
  const appUrl = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  const pool = await openAppPool({ connectionString: authUrl, max: 2 }, AUTH_GROUP_ROLE);
  const appPool = await openAppPool({ connectionString: appUrl, max: 2 });
  const auth = createAuth({ pool, baseURL: process.env.UI_BASE!, secret: process.env.UI_SECRET!, roles: roleSource(appPool) });
  const password = "kuda-laut berenang 2026"; // synthetic
  const ownerPool = testPool({ connectionString: h.ownerUrl(), max: 2 });
  const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Cabang Sintetis', 'emkm')`, [t]);
  const br = async (code: string, name: string, tz: string) =>
    (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $3, $4) returning id`, [t, code, name, tz])).rows[0].id as string;
  const kemang = await br("KMG", "Cabang Kemang", "Asia/Jakarta");
  const makassar = await br("MKS", "Cabang Makassar", "Asia/Makassar");
  const people: Record<string, { email: string; staffId: string; acc: string }> = {};
  for (const [key, role, name] of [["owner", "owner", "Owner Sintetis"], ["mgr", "manager", "Manajer Sintetis"], ["doc1", "doctor", "dr. Ayu Lestari"],
    ["doc2", "doctor", "dr. Bima Pratama"], ["nur", "nurse", "Ners Citra"], ["fo", "fo_cashier", "FO Sintetis"]] as const) {
    const email = `${key}.t043@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (role !== "owner") await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: kemang });
    people[key] = { email, staffId, acc: u.id };
  }
  const asOwner = async <R>(fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people.owner.acc, { tenantId: t, actingRole: "owner" }), fn);
  for (const b of [kemang, makassar]) await asOwner((db) => setHours(db, b, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "07:00", closes: "22:00" }))));
  const bintaro = await br("BTR", "Cabang Bintaro", "Asia/Jakarta");
  const sentul = await br("STL", "Cabang Sentul", "Asia/Makassar"); // another clock than Bintaro's
  await asOwner((db) => setHours(db, bintaro, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "09:00", closes: "21:00" }))));
  const names = ["Rina", "Dewi", "Sari", "Bayu", "Tia", "Wulan", "Andi", "Maya", "Nadia", "Putri", "Lestari", "Intan", "Citra", "Gita", "Fajar", "Hana", "Ika", "Joko", "Kirana", "Laras"];
  const now = mondayOf(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date()));
  const shifts: { staff: string; date: string; starts: string; ends: string; kind: string }[] = [];
  let k = 0;
  for (const [role, title, n] of [["manager", "Manajer", 1], ["doctor", "dr.", 14], ["nurse", "Ners", 18], ["therapist", "Terapis", 20], ["bc", "BC", 9], ["fo_cashier", "FO", 6], ["pharmacist", "Apt.", 2]] as const) for (let i = 0; i < n; i++) {
    const name = `${title} ${names[i]} ${"ABCDEFG"[k++ % 7]}.`;
    const signs = i === 0 && (role === "manager" || role === "nurse"); // only these two open the app
    const email = `${role}${i}.bintaro@klinik-sintetis.test`;
    const acc = signs ? (await auth.createStaffAccount({ email, name, password })).id : (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [email])).rows[0].id as string;
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: acc, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: bintaro });
    if (role === "doctor" && i === 0) await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: sentul });
    if (i === 0) people[`b_${role}`] = { email, staffId, acc };
    if (role !== "manager") for (const w of [-7, 0]) for (const d of [0, 1, 2, 3, 4].map((x) => (x + i) % 7)) { // five days each, early or late in turn
      const late = (i + (w === 0 ? 1 : 0)) % 2 === 1;
      shifts.push({ staff: staffId, date: addDays(now, w + d), starts: late ? "13:00" : "09:00", ends: late ? "21:00" : "17:00", kind: "work" });
      if (!late) shifts.push({ staff: staffId, date: addDays(now, w + d), starts: "12:00", ends: "13:00", kind: "break" });
    }
  }
  shifts.push({ staff: people.b_doctor.staffId, date: addDays(now, 21), starts: "09:00", ends: "15:00", kind: "away" });
  // behind the guard: roster_set_week takes no day gone by
  await h.admin.query(`alter table staff_shifts disable trigger staff_shifts_guard`);
  await h.admin.query(`insert into staff_shifts (tenant_id, branch_id, staff_id, shift_date, starts, ends, kind, created_by)
    select $1, case when x.kind = 'away' then $3::uuid else $2::uuid end, x.staff, x.date, x.starts, x.ends, case when x.kind = 'away' then 'work' else x.kind end, $4
      from jsonb_to_recordset($5::jsonb) x(staff uuid, date date, starts time, ends time, kind text)`, [t, bintaro, sentul, people.owner.staffId, JSON.stringify(shifts)]);
  await h.admin.query(`alter table staff_shifts enable always trigger staff_shifts_guard`);
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, kemang, makassar, bintaro, authUrl, appUrl, db: h.dbName }));
  await pool.end();
  await appPool.end();
});
