// After a control appointment is saved (0280): its request has left Permintaan Kontrol, and with it the button Kontrol Gratis of that row. A free control is planned
// apart from the appointment, and without it the consultation fee is charged (rulebook 25), so the appointment's page leads there. Only for who may plan one.
import Link from "next/link";
import { outline } from "../daftar/view";
import { CONTROL_ROLES } from "./labels";

export function AfterControl({ done, role, patient }: { done?: string; role: string; patient: string }) {
  if (done !== "dibuat-kontrol" || !CONTROL_ROLES.includes(role)) return null;
  return (
    <div role="note" className="flex min-w-0 flex-wrap items-center gap-3 rounded-lg border border-border bg-muted/40 p-3 text-sm">
      <span className="min-w-0">Bila kontrol ini gratis dari layanan yang sudah dibeli, jadwalkan juga di Kontrol Gratis. Tanpa itu biaya konsultasi tetap ditagih.</span>
      <Link href={`/jadwal/kontrol/gratis?pasien=${patient}`} prefetch={false} className={outline}>Kontrol Gratis</Link>
    </div>
  );
}
