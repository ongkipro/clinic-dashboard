// HYG-AUDIT-61 round 2: seed for tests/ui/tenant-provisioning.spec.ts (T-023 tenant provisioning, PR-1, TEN-12; synthetic, pnpm ui:run,
// not in pnpm test). A complete vendor profile; a bootstrapped platform owner, a second platform owner and an onboarding member (no
// TOTP: the browser enrols every one; the first owner's factor is set only while it adds staff). No clinic: the spec creates it and
// invites ownerEmail. specEnv APP_URL = the app base the runner serves (the invitation link names it). Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { VENDOR_GROUP_ROLE } from "../../../src/db/rls/context";
import { bootstrapVendor, createVendorStaff } from "../../../src/modules/vendor/staff/staff";
import { completeVendorProfile } from "../../vendor/go-live-ready";
import { PASSWORD, startSeed } from "./_clinic";

it("seeds the tenant-provisioning browser check", { timeout: 300_000 }, async () => {
  const s = await startSeed();
  const vendorUrl = s.h.urlAs(await s.h.createLoginRole("", [VENDOR_GROUP_ROLE]));
  const op = await s.ownerPool.connect();
  try {
    await completeVendorProfile(s.h.admin);
    const mk = async (email: string, name: string) => (await s.auth.createStaffAccount({ email, name, password: PASSWORD })).id;
    const po = await mk("po.t023@vendor-sintetis.test", "Pemilik Platform");
    await bootstrapVendor(op, po, "Pemilik Platform", "203.0.113.0/24", "Kantor vendor");
    await s.h.admin.query(`update auth_user set two_factor_enabled = true where id = $1`, [po]);
    const caller = { accountId: po, ip: "203.0.113.10", mfaAt: new Date() };
    await createVendorStaff(op, caller, await mk("po2.t023@vendor-sintetis.test", "Pemilik Platform Kedua"), "Pemilik Platform Kedua", ["platform_owner"]);
    await createVendorStaff(op, caller, await mk("onb.t023@vendor-sintetis.test", "Sari Onboarding"), "Sari Onboarding", ["onboarding"]);
    await s.h.admin.query(`update auth_user set two_factor_enabled = false where id = $1`, [po]);
  } finally {
    op.release();
  }
  writeFileSync(`${process.env.UI_OUT}/seed.json`, JSON.stringify({
    po: "po.t023@vendor-sintetis.test", po2: "po2.t023@vendor-sintetis.test", onb: "onb.t023@vendor-sintetis.test", ownerEmail: "owner.t023@klinik-sintetis.test",
    authUrl: s.authUrl, appUrl: s.appUrl, vendorUrl, db: s.h.dbName, specEnv: { APP_URL: process.env.UI_BASE },
  }));
  await s.close();
});
