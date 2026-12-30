// One medicine of a prescription that still runs (P17): what the doctor allowed, what was handed over, and the request for the next pick-up.
import { UserRound } from "lucide-react";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { DetailPage, ListPage, PageTitle } from "../../../../../components/templates/templates";
import { BlockedState, LoadingList } from "../../../../../components/ui/states";
import { activeZone } from "../../../active-zone";
import { dayAt } from "../../../branch-time";
import { NoBranch } from "../../../ruang/no-branch";
import { amount, when } from "../../../ruang/sisa/labels";
import { AllergyPanel } from "../../allergy";
import { date } from "../../labels";
import { loadPickup } from "../../rx-data";
import { CancelPickupForm, PickupForm } from "../../rx-forms";
import { PICKUP_BLOCKER, roundText } from "../../rx-model";

const TITLE = "Resep Berlanjut";
export const metadata: Metadata = { title: "Resep Berlanjut" };
const BACK = { label: TITLE, href: "/apotek/resep" };

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const r = await loadPickup((await params).id);
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "resep berlanjut", page: "/apotek/resep", role: r.role }} />;
  if (r.kind === "no-branch") return <NoBranch title={TITLE} />;
  if (r.kind === "not-found") notFound();
  const x = r.x;
  const tz = await activeZone();
  const qty = (n: number) => amount(Number(n), x.item.unit);
  const waiting = x.pickup?.state === "waiting" ? x.pickup : null;
  const stop = x.blocker && !waiting ? PICKUP_BLOCKER[x.blocker] : null;
  return (
    <DetailPage as="section" avatar title={x.patient.name} subtitle={`${x.item.name}${x.patient.mrn ? ` · ${x.patient.mrn}` : ""}`} back={BACK}
      secondary={x.patient.patient_id ? [{ label: "Profil Pasien", href: `/pasien/${x.patient.patient_id}`, icon: <UserRound aria-hidden="true" /> }] : []}
      status={stop ? { tone: x.blocker === "ask_doctor" || x.blocker === "refund_first" ? "warning" : "locked", label: stop.label } : waiting ? { tone: "warning", label: "Menunggu kasir" } : x.held ? { tone: "warning", label: "Pernah dihentikan apoteker" } : { tone: "success", label: "Boleh diambil" }}
      facts={[["Aturan pakai", x.signa], ["Dokter", x.prescriber ?? "Tidak tercatat"], ["Ditandatangani", dayAt(x.signed_at, tz)], ["Berlaku sampai", dayAt(x.valid_until, tz)],
        ["Sekali ambil", `${qty(x.quantity)}${x.supply_days ? `, cukup ${x.supply_days} hari` : ""}`], ["Boleh ditebus ulang", x.repeats > 0 ? `${x.repeats} kali` : "Tidak"]]}
      sections={[
        { id: "ambil", label: stop ? (x.blocker === "ask_doctor" ? "Obat ditahan" : "Belum boleh diambil") : roundText(x), content: (
          <div className="grid min-w-0 gap-4">
            {/* one banner at a time: a prescription back at the doctor says that, and the stop stands in the history */}
            {x.held && !stop && <BlockedState reason={`Dihentikan apoteker ${when(x.held.at, tz)}: ${x.held.reason}`} unblock="Pastikan sebabnya sudah selesai sebelum memberikan obat ini" />}
            {stop ? (x.blocker === "ask_doctor" && x.held
              // the reason the pharmacist wrote, not the examples
              ? <BlockedState reason={`Dihentikan apoteker: ${x.held.reason}`} unblock="Dokter sudah diberi tahu dan menulis resep baru bila perlu" />
              : <BlockedState reason={stop.label} unblock={stop.next} />)
              : waiting ? <>
                <p className="m-0 text-sm [overflow-wrap:anywhere]">{`${qty(waiting.quantity)} diminta ${when(waiting.requested_at, tz)}. Kasir membuat tagihannya di Jual Cepat. Setelah dibayar, siapkan seperti obat lain.`}</p>
                <CancelPickupForm ctx={r.ctx} pickup={waiting.id} name={x.item.name} />
              </>
              : <PickupForm ctx={r.ctx} item={x.item_id} left={Number(x.left)} unit={x.item.unit} early={x.early ? date(x.normal_from!) : null} />}
          </div>
        ) },
      ]}
      timeZone={tz}
      timeline={[...x.history.map((h) => ({ at: h.handed_at, label: `Diserahkan ${qty(h.quantity)}`, detail: [h.supply_days && `Cukup ${h.supply_days} hari`, h.by].filter(Boolean).join(" · ") || undefined })),
        ...(x.held ? [{ at: x.held.at, label: "Dihentikan apoteker", detail: x.held.reason }] : [])].sort((a, b) => b.at.localeCompare(a.at))}>
      <AllergyPanel item={x.item.name} cautions={x.cautions} open={x.blocker !== "ask_doctor"} history={x.allergy_history} />
    </DetailPage>
  );
}

export default function ResepBerlanjutDetail(props: { params: Promise<{ id: string }> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} back={BACK} /><LoadingList rows={4} /></>}><Body {...props} /></Suspense>
    </main>
  );
}
