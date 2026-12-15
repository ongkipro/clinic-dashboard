// HYG-AUDIT-94: seed for tests/ui/pengajuan-demo.spec.ts (Ajukan Demo on SITE_HOST and Konsol Vendor › Pengajuan Demo; synthetic,
// pnpm ui:run, not in pnpm test). No application yet: the spec submits them through the site and works them in the console.
// Vendor: platform owner, onboarding and support (accounts without TOTP: the browser enrols). Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { VENDOR_GROUP_ROLE } from "../../../src/db/rls/context";
import { bootstrapVendor, createVendorStaff } from "../../../src/modules/vendor/staff/staff";
import { PASSWORD, startSeed } from "./_clinic";

it("seeds the Pengajuan Demo browser check", { timeout: 300_000 }, async () => {
  const s = await startSeed();
  const vendorUrl = s.h.urlAs(await s.h.createLoginRole("", [VENDOR_GROUP_ROLE]));
  const vendor = { po: "po.demo@vendor-sintetis.test", onb: "onb.demo@vendor-sintetis.test", sup: "sup.demo@vendor-sintetis.test" };
  const mk = async (email: string, name: string) => (await s.auth.createStaffAccount({ email, name, password: PASSWORD })).id;
  const po = await mk(vendor.po, "Rani Pemilik Platform");
  const op = await s.ownerPool.connect();
  try {
    await bootstrapVendor(op, po, "Rani Pemilik Platform", "203.0.113.0/24", "Kantor vendor");
    // vendor_staff_create needs the caller's second factor: set it only around the calls, so the browser still enrols.
    await s.h.admin.query(`update auth_user set two_factor_enabled = true where id = $1`, [po]);
    const caller = { accountId: po, ip: "203.0.113.10", mfaAt: new Date() };
    await createVendorStaff(op, caller, await mk(vendor.onb, "Oki Onboarding"), "Oki Onboarding", ["onboarding"]);
    await createVendorStaff(op, caller, await mk(vendor.sup, "Sari Dukungan"), "Sari Dukungan", ["support"]);
    await s.h.admin.query(`update auth_user set two_factor_enabled = false where id = $1`, [po]);
  } finally {
    op.release();
  }
  writeFileSync(`${process.env.UI_OUT}/seed.json`, JSON.stringify({ password: PASSWORD, vendor, authUrl: s.authUrl, appUrl: s.appUrl, vendorUrl, db: s.h.dbName }));
  await s.close();
});
