// What the front desk should know beside a name (GAPS N02): "Data belum lengkap" opens the patient's record, "Paket aktif" opens Paket & Saldo,
// where Pesan Sesi is, for the roles that may open it. No amount. Used by Hari Ini, Antrean and the answer of a walk-in, on the server and in a form.
import Link from "next/link";
import { StatusBadge } from "../../../components/ui/status-badge";

const link = "inline-flex min-h-[var(--target)] min-w-0 items-center no-underline underline-offset-2 hover:underline focus-visible:underline";
const PACK = { active: "Paket aktif", reserved: "Sesi paket dipesan" } as const;

export function ArrivalBadges({ patientId, name, missing = [], pack = null, openPack, named = false }: {
  patientId: string; name: string; missing?: readonly string[]; pack?: keyof typeof PACK | null; openPack: boolean;
  named?: boolean; // the missing parts are written beside the badge: the patient stands at the desk now, or soon
}) {
  if (missing.length === 0 && !pack) return null;
  return (
    <div data-slot="arrival-badges" className="flex min-w-0 flex-wrap items-center gap-x-3">
      {missing.length > 0 && (
        // not prefetched: opening a record is written to the audit log
        <Link href={`/pasien/${patientId}`} prefetch={false} className={link}>
          <StatusBadge tone="warning">Data belum lengkap</StatusBadge><span className="sr-only">{` ${name}: `}</span><span className={named ? "min-w-0 pl-2 text-xs text-muted-foreground [overflow-wrap:anywhere]" : "sr-only"}>{missing.join(", ")}</span>
        </Link>
      )}
      {pack && (openPack
        ? <Link href={`/kasir/paket-saldo/${patientId}`} prefetch={false} className={link}><StatusBadge tone="success">{PACK[pack]}</StatusBadge><span className="sr-only">{` ${name}, buka Paket & Saldo untuk Pesan Sesi`}</span></Link>
        : <StatusBadge tone="success">{PACK[pack]}</StatusBadge>)}
    </div>
  );
}
