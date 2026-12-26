// VW-9: "Salin teks untuk WhatsApp" of a bill and a receipt is there for who takes the money at that branch, and for nobody else.
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { moneyFacts } from "../../src/app/(app)/money-text";
import { type P, packageWorld, why } from "../packages/package-world";

vi.mock("server-only", () => ({}));
let w: Awaited<ReturnType<typeof packageWorld>>;
beforeAll(async () => { w = await packageWorld(); }, 300_000);
afterAll(() => w?.close());
it("the cashier, the manager and the owner get the patient, the branch and the clinic; another branch and the other clinic nothing", async () => {
  const pid = await w.patient(w.A, w.A.b1);
  const { invoiceId } = await w.sell(w.FO, pid, await w.packageItem("MT-PKT", 2_000_000, [{ serviceItemId: w.facial, count: 4 }]), 500_000);
  const facts = (p: P) => w.as(p, (db) => moneyFacts(db, p.role, invoiceId));
  for (const p of [w.FO, w.MGR, w.OWN]) expect(await facts(p), p.role).toMatchObject({ p: { id: pid, full_name: expect.stringMatching(/./), branch: "PK1" }, facts: { clinic: "PT Paket Sintetis" }, reach: { masked: false } });
  for (const p of [w.FO2, w.DOC, w.BOWN]) expect(await why(facts(p)), p.role).toMatch(/^ERR_(FORBIDDEN|NOT_FOUND)/);
});
