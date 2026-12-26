// Perpanjang Paket (P18; RULEBOOK nos. 34 and 36; SET-49): the last day of one package, who may still extend it and why, Pulihkan Sesi once it
// has ended, and every earlier change. Owner and the manager of the selling branch act; the other Kasir readers see the dates and history.
import type { Metadata } from "next";
import { Suspense } from "react";
import { activeZone } from "../../../../../active-zone";
import type { Role } from "../../../../../../../auth/policy";
import { DetailPage } from "../../../../../../../components/templates/templates";
import { LoadingList } from "../../../../../../../components/ui/states";
import type { ExtensionKind } from "../../../../../../../modules/packages/extension";
import { Main, muted, NotOkState } from "../../../../frame";
import { day, rp, when } from "../../../../labels";
import { READERS, loadExtension } from "../../../data";
import { ExtendForm, RestoreForm } from "../../../extension-forms";

export const metadata: Metadata = { title: "Perpanjang Paket" };
const KIND: Record<ExtensionKind, string> = { patient: "Permintaan pasien", clinic: "Klinik tidak dapat melayani", medical: "Alasan dokter", restore: "Sesi dipulihkan" };

type Props = { params: Promise<{ patientId: string; packageId: string }> };
async function Body({ params }: Props) {
  const { patientId, packageId } = await params;
  const d = await loadExtension(patientId, packageId);
  const tz = await activeZone();
  if (d.kind !== "ok") return <NotOkState d={d} title="Perpanjang Paket" page="/kasir/paket-saldo" roles={[...READERS] as Role[]} missing="Paket tidak ditemukan." />;
  const x = d.x;
  const can = x.patient.available || x.clinic.available || x.medical.available;
  const back = `/kasir/paket-saldo/${x.patient_ref?.id ?? patientId}`;
  // why no form shows
  const note = x.state === "cancelled" ? "Paket ini sudah dibatalkan."
    : x.restore.package_id ? "Sesi paket ini sudah dipulihkan ke paket baru."
    : x.restored_from_id ? "Paket hasil pemulihan tidak dapat diperpanjang lagi."
    : !x.own_branch ? (d.role === "manager" ? `Paket ini dijual di ${x.sold_branch.name}. Manajer cabang itu atau Owner yang dapat memperpanjang.` : "Perpanjangan dilakukan oleh manajer cabang penjual atau Owner.")
    : x.state === "expired" && x.restore.taxed ? "Paket ini kena PPN, jadi belum dapat dipulihkan di sini. Hubungi bagian keuangan."
    : x.state === "expired" && x.restore.closed_sessions === 0 ? "Semua sesi paket ini sudah terpakai, jadi tidak ada yang dipulihkan."
    : x.state === "expired" ? "Tidak ada sesi yang dapat dipulihkan: saldo yang masih ada dari paket ini tidak cukup untuk satu sesi."
    : "Masa berlaku paket sudah berakhir. Sesi yang tersisa akan masuk saldo pasien malam ini.";
  return (
    <DetailPage as="section" title={x.name} back={{ label: "Paket pasien", href: back }} subtitle={["Perpanjang paket", x.patient_ref?.name, x.patient_ref?.mrn].filter(Boolean).join(" · ")}
      facts={[["Dibeli", day(x.sold_on)], ["Hari terakhir", day(x.last_day)], ["Cabang penjual", x.sold_branch.name]]}
      sections={[
        { id: "ubah", label: "Perpanjang", bare: can || x.restore.available, content: (
          <div className="grid min-w-0 gap-4">
            <ExtendForm ctx={d.ctx} d={x} />
            <RestoreForm ctx={d.ctx} d={x} />
            {!can && !x.restore.available && <p role="status" className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{note}</p>}
            {can && x.patient.used && <p className={muted}>Perpanjangan atas permintaan pasien sudah dipakai (satu kali per paket).</p>}
          </div>
        ) },
        { id: "riwayat", label: "Riwayat masa berlaku", side: true, content: x.history.length === 0 ? <p className={muted}>Masa berlaku belum pernah diubah.</p> : (
          <ul aria-label="Riwayat masa berlaku" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
            {x.history.map((h) => (
              <li key={h.id} className="grid min-w-0 gap-0.5 py-3 text-sm first:pt-0 last:pb-0">
                <span className="font-medium [overflow-wrap:anywhere]">{`${KIND[h.kind]} · ${h.days} hari`}</span>
                <span className="tabular-nums">{h.kind === "restore" ? `Berlaku sampai ${day(h.new_last_day)} · dari saldo ${rp(h.amount)}` : `${day(h.old_last_day)} menjadi ${day(h.new_last_day)}`}</span>
                {h.lost_from && h.lost_until && <span className={muted}>{`Tidak dapat dilayani ${day(h.lost_from)} sampai ${day(h.lost_until)}`}</span>}
                {h.doctor && <span className={muted}>{`Dokter: ${h.doctor}`}</span>}
                {h.reason && <span className="[overflow-wrap:anywhere]">{`Alasan: ${h.reason}`}</span>}
                <span className={muted}>{`${h.by ?? "Staf"} · ${when(h.at, tz)}`}</span>
              </li>
            ))}
          </ul>
        ) },
      ]} />
  );
}

export default function PerpanjangPaketPage({ params }: Props) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body params={params} /></Suspense></Main>;
}
