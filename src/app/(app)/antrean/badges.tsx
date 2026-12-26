// What the front desk should know beside a name (GAPS N02): "Data belum lengkap" opens the patient's record (what is missing
// stands there, not on a screen that guests can see), "Paket aktif" opens Paket & Saldo,
// where Pesan Sesi is, for the roles that may open it. No amount. Used by Hari Ini, Antrean and the answer of a walk-in, on the server and in a form.
import Link from "next/link";
import { ComplaintBadge } from "../keluhan/complaint-badge";
import { StatusBadge } from "../../../components/ui/status-badge";

const link = "inline-flex min-h-[var(--target)] min-w-0 items-center no-underline underline-offset-2 hover:underline focus-visible:underline";
export const PACK = { active: "Paket aktif", reserved: "Sesi paket dipesan" } as const;

export function ArrivalBadges({ patientId, name, missing = [], pack = null, openPack, complaint }: {
  patientId: string; name: string; missing?: readonly string[]; pack?: keyof typeof PACK | null; openPack: boolean;
  complaint?: string | null; // undefined: no open complaint; null: there is one this person may not open (VF-2)
}) {
  if (missing.length === 0 && !pack && complaint === undefined) return null;
  return (
    <div data-slot="arrival-badges" className="flex min-w-0 flex-wrap items-center gap-x-3">
      {complaint !== undefined && <ComplaintBadge id={complaint} name={name} />}
      {missing.length > 0 && (
        // not prefetched: opening a record is written to the audit log
        <Link href={`/pasien/${patientId}?bagian=data-diri`} prefetch={false} className={link}>
          <StatusBadge tone="neutral">Data belum lengkap</StatusBadge><span className="sr-only">{` ${name}: ${missing.join(", ")}`}</span>
        </Link>
      )}
      {pack && (openPack
        ? <Link href={`/kasir/paket-saldo/${patientId}`} prefetch={false} className={link}><StatusBadge tone="success">{PACK[pack]}</StatusBadge><span className="sr-only">{` ${name}, buka Paket & Saldo untuk Pesan Sesi`}</span></Link>
        : <StatusBadge tone="success">{PACK[pack]}</StatusBadge>)}
    </div>
  );
}
