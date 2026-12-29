// Seed for tests/ui/vendor-pages.spec.ts (what the pages of the console do since wave 32; synthetic, pnpm ui:run, not in pnpm test).
// Vendor: platform owner and support (accounts without TOTP: the browser enrols). Two clinics: one live, one in Penyiapan with nothing ready.
// The notes, requests, notices and support sessions are made in the browser. Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { VENDOR_GROUP_ROLE } from "../../../src/db/rls/context";
import { bootstrapVendor, createVendorStaff } from "../../../src/modules/vendor/staff/staff";
import { completeVendorProfile } from "../../vendor/go-live-ready";
import { PASSWORD, startSeed } from "./_clinic";

it("seeds the browser check of the console's pages", { timeout: 300_000 }, async () => {
  const s = await startSeed();
  await completeVendorProfile(s.h.admin);
  const vendorUrl = s.h.urlAs(await s.h.createLoginRole("", [VENDOR_GROUP_ROLE]));
  const vendor = { po: "po.pages@vendor-sintetis.test", sup: "sup.pages@vendor-sintetis.test" };
  const mk = async (email: string, name: string) => (await s.auth.createStaffAccount({ email, name, password: PASSWORD })).id;
  const po = await mk(vendor.po, "Rani Pemilik Platform");
  const op = await s.ownerPool.connect();
  try {
    await bootstrapVendor(op, po, "Rani Pemilik Platform", "203.0.113.0/24", "Kantor vendor");
    // vendor_staff_create needs the caller's second factor: set it only around the call, so the browser still enrols.
    await s.h.admin.query(`update auth_user set two_factor_enabled = true where id = $1`, [po]);
    await createVendorStaff(op, { accountId: po, ip: "203.0.113.10", mfaAt: new Date() }, await mk(vendor.sup, "Sari Dukungan"), "Sari Dukungan", ["support"]);
    await s.h.admin.query(`update auth_user set two_factor_enabled = false where id = $1`, [po]);
  } finally {
    op.release();
  }
  const live = { id: await s.clinic("PT Klinik Sesi Sintetis"), name: "PT Klinik Sesi Sintetis" };
  await s.branch(live.id, "SES", "Cabang Sesi");
  const starting = { id: (await s.h.admin.query(`insert into tenants_registry (lifecycle_state) values ('onboarding') returning id`)).rows[0].id as string, name: "PT Klinik Penyiapan Sintetis" };
  await s.h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [starting.id, starting.name]);
  await s.branch(starting.id, "PNY", "Cabang Penyiapan");
  await s.h.admin.query(`select public.onboarding_checklist_seed($1)`, [starting.id]); // what Mulai Penyiapan does
  writeFileSync(`${process.env.UI_OUT}/seed.json`, JSON.stringify({ password: PASSWORD, vendor, live, starting, authUrl: s.authUrl, appUrl: s.appUrl, vendorUrl, db: s.h.dbName }));
  await s.close();
});
