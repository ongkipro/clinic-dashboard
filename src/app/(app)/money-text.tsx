// The text of a bill or a receipt to copy into the clinic's WhatsApp (VW-9), without the name of any item (W-10). One line in Tagihan and Struk; it reads the
// clinic's facts and how this role may reach the patient by itself, and shows nothing when that is refused.
import "server-only";
import { type Db, withTenantContext } from "../../db/rls/context";
import { Disclosure } from "../../components/ui/disclosure";
import { ReadyText } from "../../components/ui/ready-text";
import { CommandError } from "../../lib/command";
import { billText, receiptText } from "../../lib/ready-messages";
import { kasirInvoice } from "../../modules/cashier/kasir/kasir";
import { readyFacts } from "../../modules/privacy/contacts/contacts";
import { appPool, requestContext } from "../../modules/org/context/store";
import { contacts } from "./jadwal/janji";

type Money = { bill: { number: string; owed: number } } | { receipt: { number: string; paid: number; owed: number; at: string } };
/** kasir_invoice_get answers who takes the money at that branch; the bill's own rows are closed to them. */
export async function moneyFacts(db: Db, role: string, invoice: string) {
  const { patient, branch } = await kasirInvoice(db, invoice);
  return patient && { p: { id: patient.id, full_name: patient.name ?? "", branch: branch.name }, facts: await readyFacts(db, branch.id), reach: (await contacts(db, role, [patient.id]))[patient.id] };
}
export async function MoneyText({ invoice, ...m }: Money & { invoice: string }) {
  const rc = await requestContext();
  if (rc.kind !== "ok") return null;
  const c = rc.active.context;
  if (!["owner", "manager", "fo_cashier", "central_cs"].includes(c.actingRole)) return null;
  const d = await withTenantContext(await appPool(), c, (db) => moneyFacts(db, c.actingRole, invoice))
    .catch((e: unknown) => { if (e instanceof CommandError || (e as { code?: string }).code === "42501") return null; throw e; });
  if (!d) return null;
  const who = { name: d.p.full_name, branch: d.p.branch, booking: null };
  return (
    <Disclosure summary="Salin teks untuk WhatsApp">
      <div className="pt-2"><ReadyText name={"bill" in m ? "Teks tagihan" : "Teks struk"} text={"bill" in m ? billText(d.facts, who, m.bill) : receiptText(d.facts, who, m.receipt)} phone={d.reach?.phone} /></div>
    </Disclosure>
  );
}
