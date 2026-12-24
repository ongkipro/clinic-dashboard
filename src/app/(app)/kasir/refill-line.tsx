// A short line for the counter (0374): a cosmetic of this patient that is about to run out, so the front office can ask. From the open tasks of
// Tindak Lanjut, only with consent to promotion (product_refill_due); nothing is added to the bill from here.
import "server-only";
import { withTenantContext } from "../../../db/rls/context";
import { refillDue } from "../../../modules/crm/followups/followups";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { dayText } from "../lead/labels";

const READERS = new Set(["fo_cashier", "manager"]);
export async function RefillLine({ patient }: { patient: string }) {
  const rc = await requestContext();
  if (rc.kind !== "ok" || !READERS.has(rc.active.context.actingRole)) return null;
  // a hint, never a reason for the bill page to fail
  const due = await withTenantContext(await appPool(), rc.active.context, (db) => refillDue(db, patient)).catch((e: unknown) => {
    console.error("kasir: reader failed", { reader: "product_refill_due", error: e instanceof Error ? e.name : "unknown" });
    return [];
  });
  if (due.length === 0) return null;
  return <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{`Hampir habis: ${due.map((d) => `${d.product} (perkiraan ${dayText(d.ends_on)})`).join(", ")}. Tanyakan apakah pasien perlu lagi.`}</p>;
}
