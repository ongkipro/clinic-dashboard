// The next step of the visit under a paid bill, its receipt, or a visit that has nothing to pay (N01): bill the addition, the treatment, or Tutup
// Kunjungan here, without going back to Hari Ini. One card, three pages.
import Link from "next/link";
import { FormSection } from "../../../components/templates/form-page";
import { buttonVariants } from "../../../components/ui/button";
import { StatusBadge } from "../../../components/ui/status-badge";
import type { RenderedContext } from "../../../modules/org/context/context";
import { BLOCKER_COPY } from "../../../modules/visits/visits";
import { CloseVisit } from "../hari-ini/forms";
import type { UsableToday } from "../../../modules/packages/packages";
import { UseTodayForm } from "./paket-saldo/forms";
import type { VisitNextState } from "./visit-next";

const SAY: Record<VisitNextState["step"], string> = {
  closed: "Kunjungan ini sudah ditutup.",
  choice: "Masih ada pilihan pasien yang belum ditagih.",
  package: "Pasien memilih paket yang belum dijual.",
  bill: "Masih ada tindakan tambahan yang belum ditagih.",
  product: "Masih ada produk atau obat yang belum ditagih.",
  treatment: "Berikutnya: tindakan. Pasien bisa diantar ke ruang tindakan. Kunjungan ditutup setelah tindakan selesai.",
  blocked: "Kunjungan belum bisa ditutup.",
  close: "Semua sudah selesai. Tutup kunjungan bila pasien pulang.",
};

// `refund`: the pharmacist stopped something that was paid, so not everything is done.
// `reserve`: this is the bill of a package and no session is held for the visit yet; a bill that is still to make offers that itself.
export function VisitNextCard({ ctx, next, refund = false, reserve = false, use = null }: { ctx: RenderedContext; next: VisitNextState; refund?: boolean; reserve?: boolean; /** MF-8: the sessions of this bill's package that can be used now */ use?: UsableToday | null }) {
  const hold = reserve && !["choice", "bill"].includes(next.step);
  const way = "inline-flex min-h-[var(--target)] items-center justify-self-start text-sm font-medium text-primary underline-offset-2 hover:underline focus-visible:underline";
  const link = `${buttonVariants({ variant: "outline" })} no-underline`;
  return (
    <FormSection title="Kunjungan" stacked action={next.step === "closed" ? <StatusBadge tone="success">Selesai</StatusBadge> : undefined}>
      <p role="status" className="m-0 text-sm [overflow-wrap:anywhere]">{next.step === "blocked" && next.blocker ? `Kunjungan belum bisa ditutup: ${BLOCKER_COPY[next.blocker].toLowerCase()}.` : refund && next.step === "close" ? "Kembalikan dulu uang barang yang dibatalkan apoteker, lalu tutup kunjungan." : hold && use && next.step === "close" ? "Paket siap dipakai. Pakai hari ini bila tindakannya langsung dilakukan, atau tutup kunjungan bila pasien pulang." : SAY[next.step]}</p>
      {hold && (use ? <UseTodayForm ctx={ctx} use={use} /> : <p className="m-0 text-sm">Bila sesi paketnya dipakai hari ini, pesan dulu untuk kunjungan ini.</p>)}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {hold && !use && <Link href={`/kasir/paket-saldo/${next.patientId}#paket`} className={link}>Pesan Sesi</Link>}
        {next.step === "choice" && <Link href={`/kasir/kunjungan/${next.id}`} className={link}>Buat Tagihan</Link>}
        {next.step === "package" && next.sale && <Link href={next.sale} className={link}>Jual Paket</Link>}
        {next.step === "bill" && <Link href={`/kasir/kunjungan/${next.id}`} className={link}>Tagih Tindakan Tambahan</Link>}
        {next.step === "product" && <Link href={`/kasir/kunjungan/${next.id}`} className={link}>Tagih Produk dan Obat</Link>}
        {next.step === "close" && <CloseVisit ctx={ctx} id={next.id} label={next.label} />}
        <Link href={`/jadwal/baru?${new URLSearchParams({ pasien: next.patientId })}`} className={link}>Buat Janji Berikutnya</Link>
      </div>
      <Link href="/hari-ini" className={way}>Buka Hari Ini</Link>
    </FormSection>
  );
}
