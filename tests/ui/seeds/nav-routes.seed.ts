// HYG-AUDIT-61 round 2: seed for tests/ui/nav-routes.spec.ts (hyg-nav-3 routes; synthetic, pnpm ui:run, not in pnpm test).
// A live clinic, one branch: Owner, Finance, Auditor and Marketing (tenant-wide), and one patient whose name is the sentinel that
// none of the five report routes may show. Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { startSeed } from "./_clinic";

it("seeds the nav-routes browser check", { timeout: 300_000 }, async () => {
  const s = await startSeed();
  const t = await s.clinic("PT Klinik Rute Sintetis");
  const b1 = await s.branch(t, "KMG", "Cabang Kemang");
  const people: Record<string, { email: string }> = {};
  for (const [key, role, name] of [["owner", "owner", "Ibu Ratna"], ["finance", "finance", "Dewi Keuangan"], ["auditor", "auditor", "Tari Auditor"], ["marketing", "marketing", "Mila Marketing"]] as const) {
    const p = await s.person(t, `${key}.nav3@klinik-sintetis.test`, name, [role]);
    people[key] = { email: p.email };
    if (key === "owner") {
      const id = crypto.randomUUID().replace(/-/g, "");
      await s.h.admin.query(
        `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
         values ($1, 'RM-0000000000301', 'Pasien Sentinel UI Nav3', '1990-01-01', 'female', 'nik', $2, $3, 'islam', 'Karyawan', 's1', 'kawin', $4, $5, 'owner')`,
        [t, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), b1, p.staffId]);
    }
  }
  writeFileSync(`${process.env.UI_OUT}/seed.json`, JSON.stringify({ password: "kuda-laut berenang 2026", sentinel: "Pasien Sentinel UI Nav3", people, authUrl: s.authUrl, appUrl: s.appUrl, db: s.h.dbName }));
  await s.close();
});
