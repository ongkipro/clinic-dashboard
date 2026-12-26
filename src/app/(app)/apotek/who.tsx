// Who a row of Siapkan and Serahkan is for. A counter sale without a patient is no person: the mark of the cashier in place of initials, and the
// number of its bill under the name.
import { ReceiptText } from "lucide-react";
import { ItemCell, PersonCell } from "../../../components/templates/person";
import type { PatientRef } from "../../../modules/pharmacy/pharmacy";

export function WhoCell({ patient, detail, href }: { patient: Pick<PatientRef, "patient_id" | "name">; detail?: string; href?: string }) {
  if (patient.patient_id) return <PersonCell name={patient.name} detail={detail} href={href} />;
  const [, name, bill] = /^(Penjualan langsung) (.+)$/.exec(patient.name) ?? [undefined, patient.name, undefined];
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <span aria-hidden="true" className="grid size-[min(2rem,44px)] shrink-0 place-items-center rounded-full bg-muted text-muted-foreground"><ReceiptText className="size-4" /></span>
      <ItemCell name={name} code={bill ? <span className="whitespace-nowrap">{bill}</span> : detail} href={href} />
    </span>
  );
}
