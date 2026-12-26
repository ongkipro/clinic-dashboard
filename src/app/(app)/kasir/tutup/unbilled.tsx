// Kunjungan belum ditagih at shift close (PLAN rank 2): the open visits of the shift's branch with something finished and no tagihan, each a
// link to where it is billed. A warning only: the shift closes with or without them.
import Link from "next/link";
import { WorkRow } from "../../../../components/templates/rows";
import { RowList } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import type { UnbilledVisit } from "../../../../modules/cashier/shifts/shifts";
import { when } from "../labels";

const WHY: Record<UnbilledVisit["why"], string> = {
  treatment: "Tindakan selesai", unselected: "Tindakan selesai, pilihan pasien belum dikonfirmasi", addition: "Tindakan tambahan selesai", selection: "Pilihan pasien sudah dikonfirmasi", consultation: "Biaya konsultasi belum ditagih",
  product: "Produk atau obat belum ditagih",
};
// The consultation fee is billed on the Kasir page itself; a draft opens the draft; everything else opens Buat Tagihan of the visit.
export const billHref = (v: Pick<UnbilledVisit, "why" | "draft_id" | "visit_id">, branch: string | null) =>
  v.why === "consultation" ? `/kasir${branch ? `?cabang=${branch}` : ""}` : v.draft_id && v.why !== "addition" ? `/kasir/${v.draft_id}` : `/kasir/kunjungan/${v.visit_id}`;

export function UnbilledVisits({ visits, branch, tz }: { tz: string; visits: UnbilledVisit[]; branch: string | null }) {
  return (
    <div className="grid min-w-0 gap-4 print:hidden">
      <p role="status" className="m-0 rounded-lg border border-warning/30 bg-warning-soft/55 px-3 py-2 text-sm [overflow-wrap:anywhere]">
        {`${visits.length} kunjungan belum punya tagihan. Tagih dulu jika pasien masih di klinik. Kasir tetap bisa ditutup.`}
      </p>
      <RowList label="Kunjungan belum ditagih">
        {visits.map((v) => {
          const name = v.patient ? v.patient.name ?? "Pasien" : "Tanpa pasien";
          const href = billHref(v, branch);
          return (
            <WorkRow key={v.visit_id} name={name} person={v.patient !== null} href={href} detail={[v.patient?.mrn, WHY[v.why], `datang ${when(v.checked_in_at, tz)}`].filter(Boolean).join(" · ")}
              next={<Link href={href} aria-label={`Tagih ${name}`} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`}>Tagih</Link>} />
          );
        })}
      </RowList>
    </div>
  );
}
