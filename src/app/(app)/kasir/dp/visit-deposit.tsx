// The booking DP of a visit on its bill pages (P07): what still has to be decided, or that it went to the balance and the patient should hear it.
import "server-only";
import { FormSection } from "../../../../components/templates/form-page";
import { rp } from "../labels";
import { loadVisitDeposit } from "./data";
import { GROUPS } from "./model";
import { DepositRow } from "./rows";

const TOLD = new Set(["arrived_not_billed", "visit_stopped"]);
export async function VisitDeposit({ visit }: { visit: string }) {
  const d = await loadVisitDeposit(visit).catch((e: unknown) => {
    console.error("kasir: reader failed", { reader: "visit_deposit", error: e instanceof Error ? e.name : "unknown" });
    return null;
  });
  if (!d) return null;
  const moved = d.state === "moved_to_balance" && TOLD.has(d.code ?? "");
  if (!d.open && !moved) return null;
  return (
    <FormSection title="DP Booking" description={d.open ? GROUPS.find((g) => g.id === d.open!.group)?.note : undefined} stacked>
      {moved && <p role="status" className="m-0 text-sm font-medium">{`DP ${rp(d.amount)} masuk saldo pasien. Beri tahu pasien.`}</p>}
      {d.open && <ul aria-label="DP booking" className="m-0 grid min-w-0 list-none p-0"><DepositRow d={d.open} ctx={d.ctx} role={d.role} inVisit /></ul>}
    </FormSection>
  );
}
