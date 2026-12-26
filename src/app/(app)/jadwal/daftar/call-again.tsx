// Hubungi Lagi (FF-6): who asked to be called again, today or before, and was not spoken to since. Above the calls of Besok; nothing when nobody waits.
import Link from "next/link";
import { WorkRow } from "../../../../components/templates/rows";
import { RowList } from "../../../../components/templates/templates";
import { StatusBadge } from "../../../../components/ui/status-badge";
import type { RenderedContext } from "../../../../modules/org/context/context";
import type { Callback } from "../../../../modules/patients/contact/contact";
import { ContactForm } from "../../pasien/[id]/hubungan-forms";
import { dateText } from "../labels";
import { outline } from "./view";

export function CallAgain({ ctx, branch, today, rows }: { ctx: RenderedContext; branch: { id: string }; today: string; rows: Callback[] }) {
  if (rows.length === 0) return null;
  return (
    <section aria-label="Hubungi lagi" className="grid min-w-0 gap-2">
      <h2 className="m-0 text-base font-semibold">{`Hubungi lagi (${rows.length})`}</h2>
      <RowList label="Pasien yang minta dihubungi lagi">
        {rows.map((r) => (
          <WorkRow key={r.id} person name={r.patient_name} href={`/pasien/${r.patient_id}?bagian=komunikasi`}
            badge={<StatusBadge tone="warning">{r.next_on < today ? `Sejak ${dateText(r.next_on)}` : "Hari ini"}</StatusBadge>}
            detail={[r.patient_mrn, `diminta lewat ${r.by}`, r.note].filter(Boolean).join(" · ")}
            next={<div className="flex min-w-0 flex-wrap items-center justify-end gap-2"><Link href={`/jadwal/baru?${new URLSearchParams({ cabang: branch.id, pasien: r.patient_id })}`} prefetch={false} className={outline}>Buat Janji<span className="sr-only">{` ${r.patient_name}`}</span></Link>
              <ContactForm ctx={ctx} patient={r.patient_id} branch={branch.id} name={r.patient_name} today={today} /></div>} />
        ))}
      </RowList>
    </section>
  );
}
